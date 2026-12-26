import { EnvironmentId, RuntimeRequestId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { OrchestrationV2ThreadShell } from "@t3tools/contracts/orchestrationV2";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { describe, expect, it } from "vite-plus/test";

import { deriveAgentStatusOverview } from "./agentStatus.ts";
import { threadKey } from "./entities.ts";
import { presentThreadShell } from "./models.ts";
import { v2Now, v2Project, v2ThreadId, v2ThreadShell } from "./orchestrationV2TestFixtures.ts";

const environmentId = EnvironmentId.make("environment");
const codex = ProviderInstanceId.make("codex");

const shell = (id: string, overrides: Partial<OrchestrationV2ThreadShell>) =>
  presentThreadShell(environmentId, {
    ...v2ThreadShell,
    id: ThreadId.make(id),
    title: id,
    activityRunStatus: "running",
    ...overrides,
  });
const request = (blocking: boolean) => ({
  id: RuntimeRequestId.make("request"),
  kind: "user_input" as const,
  createdAt: v2Now,
  blocking,
});
const effort = (value: string) => ({
  instanceId: codex,
  model: "gpt-5.4",
  options: [{ id: "reasoningEffort", value }],
});

const overview = (
  threads: ReadonlyArray<ReturnType<typeof shell>>,
  hiddenKeys: ReadonlySet<string> = new Set(),
) =>
  deriveAgentStatusOverview({
    threads,
    hiddenKeys,
    providers: new Map(),
    projects: [{ ...v2Project, environmentId }],
    environments: [{ environmentId, label: "Laptop" }],
  });

describe("deriveAgentStatusOverview", () => {
  it("separates agents that execute from agents that wait", () => {
    const { running, waiting, needsUserCount } = overview([
      shell("running", {}),
      shell("asks-and-continues", { pendingRuntimeRequest: request(false) }),
      shell("asks-and-stops", { pendingRuntimeRequest: request(true) }),
      shell("waits-on-thread", { blockedOnThreadWait: true }),
      shell("idle", { activityRunStatus: null }),
      shell("archived", { archivedAt: v2Now }),
    ]);
    expect(running.map(({ thread, state }) => [thread.title, state])).toEqual([
      ["asks-and-continues", "running"],
      ["running", "running"],
    ]);
    expect(waiting.map(({ thread, state }) => [thread.title, state])).toEqual([
      ["asks-and-stops", "input"],
      ["waits-on-thread", "agents"],
    ]);
    expect(needsUserCount).toBe(1);
  });

  it("counts each model and effort, subagents included, and leaves hidden threads out", () => {
    const parent = shell(v2ThreadId, { title: "Parent", modelSelection: effort("high") });
    const child = shell("child", {
      modelSelection: effort("low"),
      blockedOnThreadWait: true,
      lineage: {
        rootThreadId: v2ThreadId,
        parentThreadId: v2ThreadId,
        relationshipToParent: "subagent",
      },
    });
    const sibling = shell("sibling", { modelSelection: effort("high") });
    const hidden = shell("hidden", { modelSelection: effort("high") });
    const result = overview(
      [parent, child, sibling, hidden],
      new Set([threadKey({ environmentId, threadId: hidden.id })]),
    );
    expect(
      result.models.map(({ effortLabel, running, waiting }) => [effortLabel, running, waiting]),
    ).toEqual([
      ["high", 2, 0],
      ["low", 0, 1],
    ]);
    expect(result.subagentCount).toBe(1);
    expect(result.waiting[0]?.details).toEqual(["Project", "Subagent of Parent"]);
  });
});
