import { ThreadId } from "@t3tools/contracts/baseSchemas";
import type { UsageSummary } from "@t3tools/contracts/usage";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

const encodeIds = Schema.encodeSync(Schema.fromJsonString(Schema.Array(Schema.String)));

/** Names the T3 thread behind each provider session in a usage summary. */
export class UsageSessionThreads extends Context.Service<
  UsageSessionThreads,
  { readonly attach: (summary: UsageSummary) => Effect.Effect<UsageSummary> }
>()("t3/usage/UsageSessionThreads") {}

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const attach = Effect.fn("UsageSessionThreads.attach")(function* (summary: UsageSummary) {
    const sessions = summary.sessions;
    if (sessions === undefined || sessions.length === 0) return summary;
    const rows = yield* sql<{
      readonly native_id: string;
      readonly thread_id: string;
      readonly title: string;
    }>`
      SELECT json_extract(provider_thread.payload_json, '$.nativeThreadRef.nativeId') AS native_id,
        thread.thread_id AS thread_id,
        thread.title AS title
      FROM orchestration_v2_projection_provider_threads AS provider_thread
      JOIN orchestration_v2_projection_threads AS thread
        ON thread.thread_id = provider_thread.thread_id
      WHERE thread.deleted_at IS NULL
        AND json_extract(provider_thread.payload_json, '$.nativeThreadRef.nativeId') IN (
          SELECT value FROM json_each(${encodeIds(sessions.map((session) => session.sessionId))})
        )
      ORDER BY provider_thread.updated_at
    `.pipe(
      NodeSqliteClient.readOnly,
      Effect.catchCause((cause) =>
        Effect.logWarning("could not match usage sessions to threads", { cause }).pipe(
          Effect.as([]),
        ),
      ),
    );
    if (rows.length === 0) return summary;
    // Later provider threads win: a session resumed in a newer thread belongs to it.
    const threads = new Map(rows.map((row) => [row.native_id, row]));
    return {
      ...summary,
      sessions: sessions.map((session) => {
        const thread = threads.get(session.sessionId);
        return thread === undefined
          ? session
          : { ...session, threadId: ThreadId.make(thread.thread_id), threadTitle: thread.title };
      }),
    };
  });
  return UsageSessionThreads.of({ attach });
});

export const layer = Layer.effect(UsageSessionThreads, make);
