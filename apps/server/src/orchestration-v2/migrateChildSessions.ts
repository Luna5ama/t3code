import { CommandId, EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { ThreadGroup } from "@t3tools/contracts/orchestrationV2";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Schema from "effect/Schema";

import { ServerSettingsService } from "../serverSettings.ts";
import { OrchestratorV2 } from "./Orchestrator.ts";

const Migration = Schema.fromJsonString(
  Schema.Struct({
    environmentId: EnvironmentId,
    rows: Schema.Array(
      Schema.Struct({
        threadId: ThreadId,
        group: Schema.NullOr(ThreadGroup),
        order: Schema.NullOr(
          Schema.Struct({
            type: Schema.Literals(["thread.pin.reorder", "thread.active.reorder"]),
            orderKey: Schema.String.check(Schema.isPattern(/^0?[a-z]+$/)),
          }),
        ),
        // Older MCP-launched parent IDs can exceed the current 64-character tag limit.
        tags: Schema.Array(Schema.String.check(Schema.isPattern(/^t3:[po]=.+$/))),
      }),
    ),
  }),
);

const decodeMigration = Schema.decodeEffect(Migration);

class MigrationError extends Schema.TaggedError<MigrationError>()("MigrationError", {
  message: Schema.String,
}) {}

/** Apply an explicitly supplied, backed-up plan once. Never infer ownership from a subagent tag. */
export const migrateChildSessions = Effect.fn("migrateChildSessions")(function* (
  environmentId: EnvironmentId,
) {
  const path = yield* Config.String("T3CODE_CHILD_SESSION_MIGRATION").pipe(Config.withDefault(""));
  if (!path) return;
  const fs = yield* FileSystem.FileSystem;
  const done = path + ".done";
  if (yield* fs.exists(done)) return;
  const plan = yield* decodeMigration(yield* fs.readFileString(path));
  if (plan.environmentId !== environmentId) return;
  const threads = yield* OrchestratorV2;
  const settings = yield* ServerSettingsService;
  const read = Effect.fn("migrateChildSessions.read")(function* () {
    const snapshot = yield* threads.getShellSnapshot({
      threadIds: plan.rows.map((row) => row.threadId),
    });
    return new Map(snapshot.threads.map((thread) => [thread.id, thread]));
  });
  const before = yield* read();
  for (const row of plan.rows) {
    const thread = before.get(row.threadId);
    if (
      !thread ||
      (thread.group && thread.group.id !== row.group?.id) ||
      thread.tags?.some((tag) => /^t3:[po]=/.test(tag) && !row.tags.includes(tag))
    ) {
      return yield* new MigrationError({
        message: "Review changed thread membership before migrating",
      });
    }
  }
  yield* settings.updateSettings({ threadGroupsEnabled: true });
  for (const { threadId, group, order } of plan.rows) {
    if (!group) continue;
    const id = (action: string) => CommandId.make(`migrate:${group.id}:${threadId}:${action}`);
    if (!before.get(threadId)?.group) {
      yield* threads.dispatch({
        type: "thread.group.set",
        threadId,
        group,
        expectedGroup: null,
        commandId: id("group"),
      });
    }
    if (order) yield* threads.dispatch({ ...order, threadId, commandId: id("order") });
  }
  // Keep every legacy tag until the entire set of memberships and order keys reads back.
  const after = yield* read();
  for (const { threadId, group, order } of plan.rows) {
    const thread = after.get(threadId);
    if (
      !thread ||
      thread.group?.id !== group?.id ||
      (order &&
        (order.type === "thread.pin.reorder" ? thread.pinOrderKey : thread.activeOrderKey) !==
          order.orderKey)
    ) {
      return yield* new MigrationError({ message: "Group verification failed" });
    }
  }
  for (const { threadId, tags } of plan.rows) {
    for (const tag of tags) {
      if (after.get(threadId)?.tags?.includes(tag)) {
        yield* threads.dispatch({
          type: "thread.tag.set",
          threadId,
          tag,
          tagged: false,
          commandId: CommandId.make(`migrate:${threadId}:${tag}`),
        });
      }
    }
  }
  const verified = yield* read();
  if (
    plan.rows.some(
      (row) =>
        !verified.has(row.threadId) ||
        row.tags.some((tag) => verified.get(row.threadId)?.tags?.includes(tag)),
    )
  ) {
    return yield* new MigrationError({ message: "Tag cleanup failed" });
  }
  yield* fs.writeFileString(done, String(plan.rows.length));
});
