import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type { ProviderDriverKind } from "@t3tools/contracts/providerInstance";
import type { ServerProvider } from "@t3tools/contracts/server";
import { isProviderNativeSubagentThread } from "@t3tools/contracts/orchestrationV2";
import { backgroundWorkHoldsCompletion } from "@t3tools/shared/orchestrationV2PendingBackgroundWork";
import { mSource, msg, type M, type Msg } from "gt-i18n";

import { threadKey } from "./entities.ts";
import {
  resolveThreadConnectionStatus,
  resolveThreadWorkingStartedAt,
  threadRuntimeIsActive,
  type EnvironmentProject,
  type EnvironmentThreadShell,
} from "./models.ts";
import { resolveSubagentMetadata } from "./subagentDisplay.ts";
import {
  formatSelectedEffort,
  formatSubagentEffort,
  REASONING_EFFORT_OPTION_IDS,
} from "./threadExecution.ts";
import { waitsOnlyOnUserAction } from "./threadStatus.ts";

export type AgentRunningState = "starting" | "running";
export type AgentWaitingState =
  | "approval"
  | "input"
  | "action"
  | "agents"
  | "background"
  | "queued"
  | "reconnecting"
  | "offline";
export type AgentState = AgentRunningState | AgentWaitingState;

export const AGENT_STATE_LABELS: Readonly<Record<AgentState, string | Msg>> = {
  starting: msg({ context: "agent status" })`Starting`,
  running: msg({ context: "agent status" })`Running`,
  approval: msg({ context: "agent status, waits for the user to approve" })`Needs approval`,
  input: msg({ context: "agent status, waits for the user's answer" })`Needs input`,
  action: msg({ context: "agent status, waits for the user to do something" })`Needs you`,
  agents: msg({ context: "agent status" })`Waiting on agents`,
  background: msg({ context: "agent status" })`Waiting on background work`,
  queued: msg({ context: "agent status" })`Queued`,
  reconnecting: msg({ context: "agent status" })`Reconnecting`,
  offline: msg({ context: "agent status" })`Offline`,
};

const RUNNING_STATES: ReadonlySet<AgentState> = new Set(["starting", "running"]);
const USER_STATES: ReadonlySet<AgentState> = new Set(["approval", "input", "action"]);

/** Whether the agent stays stopped until the user does something. */
export const agentNeedsUser = (state: AgentState) => USER_STATES.has(state);

/**
 * What a thread's own agent is doing, or null when it has nothing under way. Unlike the thread
 * list's status, requests from its subagents and guests are left out (each agent has its own row),
 * and an open question the agent keeps working past does not stop it from counting as running.
 */
function resolveAgentState(thread: EnvironmentThreadShell): AgentState | null {
  if (thread.archivedAt !== null) return null;
  const status = thread.runtime?.status;
  const executing = threadRuntimeIsActive(thread.runtime) && status !== "queued";
  const connection = resolveThreadConnectionStatus(thread);
  const request = thread.source.pendingRuntimeRequest;
  if (!(executing && request?.blocking === false)) {
    if (thread.hasPendingApprovals) return "approval";
    if (thread.hasPendingUserInput) return waitsOnlyOnUserAction(thread) ? "action" : "input";
  }
  if (connection !== null) return connection === "offline" ? "offline" : "reconnecting";
  if (executing) {
    if (thread.blockedOnThreadWait === true) return "agents";
    return status === "preparing" || status === "starting" ? "starting" : "running";
  }
  if (status === "queued") return "queued";
  if (status === "idle" && backgroundWorkHoldsCompletion(thread.pendingBackgroundTasks)) {
    return thread.pendingBackgroundTasks.some((task) => task.kind === "subagent")
      ? "agents"
      : "background";
  }
  return thread.remoteWorking === true ? "agents" : null;
}

export interface ActiveAgent {
  readonly key: string;
  readonly ref: ScopedThreadRef;
  readonly thread: EnvironmentThreadShell;
  readonly state: AgentState;
  /** Where the agent works: its project, its environment among several, and its parent thread. */
  readonly details: ReadonlyArray<string>;
  readonly driver: ProviderDriverKind | null;
  readonly modelLabel: string;
  /** Null when the model has no effort setting, or the provider has not reported it. */
  readonly effortLabel: string | null;
  /** When the current run, or the open request it waits on, began. */
  readonly since: string | null;
}

export interface AgentModelCount {
  readonly key: string;
  readonly driver: ProviderDriverKind | null;
  readonly modelLabel: string;
  readonly effortLabel: string | null;
  readonly running: number;
  readonly waiting: number;
}

export interface AgentStatusOverview {
  readonly running: ReadonlyArray<ActiveAgent>;
  readonly waiting: ReadonlyArray<ActiveAgent>;
  readonly needsUserCount: number;
  readonly subagentCount: number;
  readonly models: ReadonlyArray<AgentModelCount>;
}

function effortOf(
  thread: EnvironmentThreadShell,
  provider: ServerProvider | undefined,
  modelSlug: string | null,
  resolve: M,
): string | null {
  const selection = thread.modelSelection;
  const stated =
    formatSubagentEffort({ modelSlug, modelSelection: selection, provider }) ??
    formatSelectedEffort(selection);
  // A provider's own subagent leaves its effort out when it is unknown, not when it is the default.
  if (stated !== null || isProviderNativeSubagentThread(thread.source)) return stated;
  const descriptors = provider?.models.find((model) => model.slug === modelSlug)?.capabilities
    ?.optionDescriptors;
  return descriptors?.some(
    (descriptor) =>
      descriptor.type === "select" &&
      (descriptor.role === "reasoning" || REASONING_EFFORT_OPTION_IDS.includes(descriptor.id)),
  )
    ? resolve(msg("Default effort"))
    : null;
}

const isSubagent = (thread: EnvironmentThreadShell) =>
  thread.lineage.relationshipToParent === "subagent" || thread.delegatedFrom != null;

function sinceOf(thread: EnvironmentThreadShell, state: AgentState): string | null {
  if (RUNNING_STATES.has(state)) return resolveThreadWorkingStartedAt(thread);
  if (agentNeedsUser(state) && thread.pendingUserInputAt) return thread.pendingUserInputAt;
  return (
    resolveThreadWorkingStartedAt(thread) ??
    thread.latestRun?.completedAt ??
    thread.latestRun?.requestedAt ??
    null
  );
}

function originLabel(
  thread: EnvironmentThreadShell,
  titleOf: (ref: ScopedThreadRef) => string | undefined,
  resolve: M,
): string | null {
  const { lineage, delegatedFrom, environmentId } = thread;
  const title =
    delegatedFrom != null
      ? (titleOf(delegatedFrom) ?? delegatedFrom.title)
      : lineage.parentThreadId === null
        ? undefined
        : titleOf({ environmentId, threadId: lineage.parentThreadId });
  if (lineage.sideChat === true) {
    return title === undefined
      ? resolve(msg("Side chat"))
      : resolve(msg`Side chat of ${{ title }}`);
  }
  if (!isSubagent(thread)) return null;
  return title === undefined ? resolve(msg("Subagent")) : resolve(msg`Subagent of ${{ title }}`);
}

const startOrder = (left: ActiveAgent, right: ActiveAgent) =>
  (left.since ?? "").localeCompare(right.since ?? "") || left.key.localeCompare(right.key);

/** Every agent at work or waiting, across the environments `threads` come from. */
export function deriveAgentStatusOverview(
  input: {
    readonly threads: ReadonlyArray<EnvironmentThreadShell>;
    /** Threads the tag filter hides, by `threadKey`. */
    readonly hiddenKeys: ReadonlySet<string>;
    readonly providers: ReadonlyMap<EnvironmentId, ReadonlyArray<ServerProvider>>;
    readonly projects: ReadonlyArray<Pick<EnvironmentProject, "environmentId" | "id" | "title">>;
    readonly environments: ReadonlyArray<{
      readonly environmentId: EnvironmentId;
      readonly label: string;
    }>;
  },
  resolve: M = mSource,
): AgentStatusOverview {
  const running: ActiveAgent[] = [];
  const waiting: ActiveAgent[] = [];
  const models = new Map<string, { -readonly [K in keyof AgentModelCount]: AgentModelCount[K] }>();
  let titles: ReadonlyMap<string, string> | undefined;
  const titleOf = (ref: ScopedThreadRef) =>
    (titles ??= new Map(
      input.threads.map((thread) => [
        threadKey({ environmentId: thread.environmentId, threadId: thread.id }),
        thread.title,
      ]),
    )).get(threadKey(ref));

  for (const thread of input.threads) {
    const state = resolveAgentState(thread);
    if (state === null) continue;
    const ref = { environmentId: thread.environmentId, threadId: thread.id };
    const key = threadKey(ref);
    if (input.hiddenKeys.has(key)) continue;
    const selection = thread.modelSelection;
    const provider = input.providers
      .get(thread.environmentId)
      ?.find((candidate) => candidate.instanceId === selection.instanceId);
    const { modelLabel, modelSlug } = resolveSubagentMetadata(
      { model: null, modelSelection: selection, provider },
      resolve,
    );
    const effortLabel = effortOf(thread, provider, modelSlug, resolve);
    const driver = provider?.driver ?? null;
    const project = input.projects.find(
      (candidate) =>
        candidate.environmentId === thread.environmentId && candidate.id === thread.projectId,
    );
    const environment =
      input.environments.length > 1
        ? input.environments.find((candidate) => candidate.environmentId === thread.environmentId)
        : undefined;
    const agent: ActiveAgent = {
      key,
      ref,
      thread,
      state,
      details: [project?.title, environment?.label, originLabel(thread, titleOf, resolve)].filter(
        (detail) => detail != null,
      ),
      driver,
      modelLabel,
      effortLabel,
      since: sinceOf(thread, state),
    };
    const isRunning = RUNNING_STATES.has(state);
    (isRunning ? running : waiting).push(agent);

    const modelKey = JSON.stringify([driver ?? selection.instanceId, modelSlug, effortLabel]);
    let count = models.get(modelKey);
    if (count === undefined) {
      count = { key: modelKey, driver, modelLabel, effortLabel, running: 0, waiting: 0 };
      models.set(modelKey, count);
    }
    if (isRunning) count.running += 1;
    else count.waiting += 1;
  }

  running.sort(startOrder);
  // What only the user can unblock comes first.
  waiting.sort(
    (left, right) =>
      Number(agentNeedsUser(right.state)) - Number(agentNeedsUser(left.state)) ||
      startOrder(left, right),
  );
  const agents = [...running, ...waiting];
  return {
    running,
    waiting,
    needsUserCount: waiting.filter((agent) => agentNeedsUser(agent.state)).length,
    subagentCount: agents.filter((agent) => isSubagent(agent.thread)).length,
    models: [...models.values()].sort(
      (left, right) =>
        right.running - left.running ||
        right.waiting - left.waiting ||
        left.modelLabel.localeCompare(right.modelLabel) ||
        (left.effortLabel ?? "").localeCompare(right.effortLabel ?? ""),
    ),
  };
}
