import { useNavigate } from "@tanstack/react-router";
import {
  AGENT_STATE_LABELS,
  agentNeedsUser,
  deriveAgentStatusOverview,
  type ActiveAgent,
  type AgentModelCount,
  type AgentState,
} from "@t3tools/client-runtime/state/agent-status";
import { formatCompactRelativeTime } from "@t3tools/client-runtime/relative-time";
import type { ProviderDriverKind } from "@t3tools/contracts/providerInstance";
import { T, useGT, useMessages } from "gt-react";
import { ActivityIcon, BotIcon } from "lucide-react";

import { useNowMinute } from "../../hooks/useNowMinute";
import { resolveThreadOpenRoute } from "../../lib/sideChatPane";
import { useHiddenThreadKeys, useProjects, useQuietThreadShells } from "../../state/entities";
import { useEnvironmentProviders, useEnvironments } from "../../state/environments";
import { textDirection } from "../../textDirection";
import { buildThreadRouteParams } from "../../threadRoutes";
import { AppRouteModal, AppRouteModalClose } from "../AppRouteModal";
import { ProviderInstanceIcon } from "../chat/ProviderInstanceIcon";
import { Badge } from "../ui/badge";
import { DiscoveryList, DiscoveryListRow } from "../ui/discovery-list";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "../ui/empty";
import { ScrollArea } from "../ui/scroll-area";
import { WorkspacePageContainer } from "../WorkspacePageContainer";

const stateBadgeVariant = (state: AgentState) =>
  state === "running" || state === "starting"
    ? "info"
    : agentNeedsUser(state)
      ? "warning"
      : "secondary";

/** The Status modal: every agent under way, split by whether it is working or waiting. */
export function AgentStatusPage() {
  const gt = useGT();
  const m = useMessages();
  const threads = useQuietThreadShells();
  const hiddenKeys = useHiddenThreadKeys();
  const providers = useEnvironmentProviders();
  const projects = useProjects();
  const { environments } = useEnvironments();
  const overview = deriveAgentStatusOverview(
    { threads, hiddenKeys, providers, projects, environments },
    m,
  );
  const { running, waiting } = overview;
  const isEmpty = running.length + waiting.length === 0;

  return (
    <AppRouteModal label={gt({ context: "page of running and waiting agents" })`Status`}>
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <header className="flex min-h-12 shrink-0 items-center justify-between gap-2 border-b ps-5 pe-2">
          <h1 className="text-sm font-medium">
            <T context="page of running and waiting agents">Status</T>
          </h1>
          <AppRouteModalClose />
        </header>
        <ScrollArea className="min-h-0 flex-1" observeContent>
          <WorkspacePageContainer width="wide">
            {isEmpty ? (
              <Empty size="compact">
                <EmptyMedia variant="icon">
                  <ActivityIcon />
                </EmptyMedia>
                <EmptyHeader>
                  <EmptyTitle>
                    <T>No active agents</T>
                  </EmptyTitle>
                  <EmptyDescription>
                    {environments.length > 0
                      ? gt`Agents show here while they run or wait.`
                      : gt`Connect an environment to see its agents.`}
                  </EmptyDescription>
                </EmptyHeader>
              </Empty>
            ) : (
              <div className="grid gap-6 lg:grid-cols-[minmax(0,18rem)_minmax(0,1fr)]">
                <aside className="flex min-w-0 flex-col gap-6">
                  <dl className="grid grid-cols-2 gap-x-4 gap-y-5">
                    <Stat
                      label={gt({ context: "number of agents working now" })`Running`}
                      value={running.length}
                    />
                    <Stat
                      label={gt({ context: "number of agents not working now" })`Waiting`}
                      value={waiting.length}
                    />
                    <Stat
                      label={gt({ context: "number of agents blocked on the user" })`Need you`}
                      value={overview.needsUserCount}
                    />
                    <Stat label={gt`Subagents`} value={overview.subagentCount} />
                  </dl>
                  <ModelTable models={overview.models} />
                </aside>
                <div className="flex min-w-0 flex-col gap-6">
                  <AgentSection
                    title={gt({ context: "section of agents working now" })`Running`}
                    empty={gt`No agent is running.`}
                    agents={running}
                  />
                  <AgentSection
                    title={gt({ context: "section of agents not working now" })`Waiting`}
                    empty={gt`No agent is waiting.`}
                    agents={waiting}
                  />
                </div>
              </div>
            )}
          </WorkspacePageContainer>
        </ScrollArea>
      </div>
    </AppRouteModal>
  );
}

function Stat({ label, value }: { readonly label: string; readonly value: number }) {
  return (
    <div className="flex flex-col-reverse gap-0.5">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="text-3xl font-semibold tabular-nums">{value}</dd>
    </div>
  );
}

function DriverIcon({
  driver,
  label,
}: {
  readonly driver: ProviderDriverKind | null;
  readonly label: string;
}) {
  return driver === null ? (
    <BotIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
  ) : (
    <ProviderInstanceIcon
      driverKind={driver}
      displayName={label}
      className="size-5"
      iconClassName="size-4"
    />
  );
}

function ModelTable({ models }: { readonly models: ReadonlyArray<AgentModelCount> }) {
  return (
    <section className="flex min-w-0 flex-col gap-1">
      <h2 className="text-sm font-medium">
        <T>Models and effort</T>
      </h2>
      <table className="w-full table-fixed text-sm">
        <thead>
          <tr className="border-b text-right text-xs text-muted-foreground">
            <th className="py-2 text-left font-normal">
              <T context="AI model">Model</T>
            </th>
            <th className="w-16 py-2 font-normal">
              <T context="number of agents working now">Running</T>
            </th>
            <th className="w-16 py-2 font-normal">
              <T context="number of agents not working now">Waiting</T>
            </th>
          </tr>
        </thead>
        <tbody>
          {models.map((model) => (
            <tr key={model.key} className="border-b border-border/50">
              <td className="py-2">
                <div className="flex min-w-0 items-center gap-2">
                  <DriverIcon driver={model.driver} label={model.modelLabel} />
                  <div className="min-w-0">
                    <div className="truncate">{model.modelLabel}</div>
                    {model.effortLabel === null ? null : (
                      <div className="truncate text-xs text-muted-foreground">
                        {model.effortLabel}
                      </div>
                    )}
                  </div>
                </div>
              </td>
              <CountCell value={model.running} />
              <CountCell value={model.waiting} />
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

function CountCell({ value }: { readonly value: number }) {
  return (
    <td
      className={
        value === 0
          ? "text-right text-muted-foreground tabular-nums"
          : "text-right font-medium tabular-nums"
      }
    >
      {value}
    </td>
  );
}

function AgentSection({
  title,
  empty,
  agents,
}: {
  readonly title: string;
  readonly empty: string;
  readonly agents: ReadonlyArray<ActiveAgent>;
}) {
  return (
    <section className="flex min-w-0 flex-col gap-2">
      <h2 className="flex items-baseline gap-2 text-sm font-medium">
        {title}
        <span className="text-xs font-normal text-muted-foreground tabular-nums">
          {agents.length}
        </span>
      </h2>
      {agents.length === 0 ? (
        <p className="text-sm text-muted-foreground">{empty}</p>
      ) : (
        <DiscoveryList>
          {agents.map((agent) => (
            <AgentRow key={agent.key} agent={agent} />
          ))}
        </DiscoveryList>
      )}
    </section>
  );
}

function AgentRow({ agent }: { readonly agent: ActiveAgent }) {
  const m = useMessages();
  const navigate = useNavigate();
  const nowMs = Date.parse(`${useNowMinute()}:00Z`);
  const { thread } = agent;
  return (
    <DiscoveryListRow
      icon={<DriverIcon driver={agent.driver} label={agent.modelLabel} />}
      title={<bdi dir={textDirection(thread.title)}>{thread.title}</bdi>}
      description={agent.details.map((detail, index) => (
        <span key={detail}>
          {index === 0 ? null : " · "}
          <bdi>{detail}</bdi>
        </span>
      ))}
      action={
        <div className="flex shrink-0 flex-col items-end gap-1 text-xs text-muted-foreground">
          <div className="flex items-center gap-2">
            {agent.since === null ? null : (
              <span className="tabular-nums">
                {formatCompactRelativeTime(agent.since, m, nowMs)}
              </span>
            )}
            <Badge variant={stateBadgeVariant(agent.state)}>
              {m(AGENT_STATE_LABELS[agent.state])}
            </Badge>
          </div>
          <span>
            {agent.effortLabel === null
              ? agent.modelLabel
              : `${agent.modelLabel} · ${agent.effortLabel}`}
          </span>
        </div>
      }
      onClick={() =>
        void navigate({
          to: "/$environmentId/$threadId",
          params: buildThreadRouteParams(resolveThreadOpenRoute(agent.ref, thread, false)),
        })
      }
    />
  );
}
