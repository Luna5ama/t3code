import { useAtomValue } from "@effect/atom-react";
import { useIsFocused } from "@react-navigation/native";
import {
  AGENT_STATE_LABELS,
  agentNeedsUser,
  deriveAgentStatusOverview,
  type ActiveAgent,
  type AgentModelCount,
  type AgentState,
} from "@t3tools/client-runtime/state/agent-status";
import { msg, useGT, useMessages } from "gt-react-native";
import { use, type ReactNode } from "react";
import { View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { ProviderIcon } from "../../components/ProviderIcon";
import { RelativeTime } from "../../components/RelativeTime";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { EmptyState } from "../../components/ui/EmptyState";
import { ListSection } from "../../components/ui/ListSection";
import { RowPressable } from "../../components/ui/RowPressable";
import { ScreenScrollView } from "../../components/ui/ScreenScrollView";
import { cn } from "../../lib/cn";
import { NativeWorkspaceTabActivityContext } from "../../native/v5-workspace-context";
import { useProjects } from "../../state/entities";
import { useEnvironments } from "../../state/environments";
import { environmentPresentations } from "../../state/presentation";
import { environmentThreadShells } from "../../state/threads";
import { useAtomValueWhileVisible } from "../home/home-route-visibility";
import { useAdaptiveWorkspaceLayout } from "../layout/adaptive-workspace-context";
import {
  startOpeningDetail,
  useSelectWorkspaceDetail,
} from "../layout/workspace/useSelectWorkspaceDetail";
import { SettingsScreen } from "../settings/components/SettingsScreen";
import { useOpenThread } from "../threads/thread-inspector-navigation";

const stateClassName = (state: AgentState) =>
  state === "running" || state === "starting"
    ? "text-primary"
    : agentNeedsUser(state)
      ? "text-warning-foreground"
      : "text-foreground-muted";

/** The Status tab: every agent under way, split by whether it is working or waiting. */
export function StatusScreen(props: { readonly headerTrailing?: ReactNode }) {
  const gt = useGT();
  const activity = use(NativeWorkspaceTabActivityContext);
  return (
    <SettingsScreen
      title={gt({ context: "page of running and waiting agents" })`Status`}
      trailing={props.headerTrailing}
      workspaceRoot
    >
      {activity?.headerOnly === true ? null : <AgentStatus tabActive={activity?.active ?? true} />}
    </SettingsScreen>
  );
}

function AgentStatus(props: { readonly tabActive: boolean }) {
  const gt = useGT();
  const m = useMessages();
  const insets = useSafeAreaInsets();
  // The tab stays mounted under other tabs and opened threads.
  const visible = useIsFocused() && props.tabActive;
  const threads = useAtomValueWhileVisible(environmentThreadShells.quietThreadShellsAtom, visible);
  const hiddenKeys = useAtomValue(environmentThreadShells.hiddenThreadKeysAtom);
  const providers = useAtomValue(environmentPresentations.providersByEnvironmentAtom);
  const projects = useProjects();
  const { environments } = useEnvironments();
  const { running, waiting, needsUserCount, subagentCount, models } = deriveAgentStatusOverview(
    { threads, hiddenKeys, providers, projects, environments },
    m,
  );

  return (
    <ScreenScrollView
      contentInsetAdjustmentBehavior="automatic"
      showsVerticalScrollIndicator={false}
      className="flex-1"
      contentContainerClassName="px-5 pt-4"
      contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 18) + 18 }}
    >
      {running.length + waiting.length === 0 ? (
        <EmptyState
          variant="plain"
          title={gt`No active agents`}
          detail={
            environments.length > 0
              ? gt`Agents show here while they run or wait.`
              : gt`Connect an environment to see its agents.`
          }
        />
      ) : (
        <View className="w-full gap-6 self-center" style={{ maxWidth: 720 }}>
          <View className="flex-row gap-3 px-2">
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
              value={needsUserCount}
            />
            <Stat label={gt`Subagents`} value={subagentCount} />
          </View>
          <ListSection separated title={gt`Models and effort`}>
            {models.map((model) => (
              <ModelRow key={model.key} model={model} />
            ))}
          </ListSection>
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
        </View>
      )}
    </ScreenScrollView>
  );
}

function Stat(props: { readonly label: string; readonly value: number }) {
  return (
    <View
      accessible
      accessibilityLabel={`${props.label}, ${props.value}`}
      className="min-w-0 flex-1 gap-0.5"
    >
      <Text textRole="title" className="font-t3-bold text-foreground">
        {props.value}
      </Text>
      <Text textRole="caption" className="text-foreground-muted" numberOfLines={2}>
        {props.label}
      </Text>
    </View>
  );
}

function DriverIcon(props: { readonly driver: ActiveAgent["driver"] }) {
  return (
    <View className="size-6 items-center justify-center">
      {props.driver === null ? (
        <SymbolView name="robot" size={18} tintColorClassName="accent-icon-muted" />
      ) : (
        <ProviderIcon provider={props.driver} size={18} />
      )}
    </View>
  );
}

function ModelRow({ model }: { readonly model: AgentModelCount }) {
  const m = useMessages();
  return (
    <View className="min-h-14 flex-row items-center gap-3 px-4 py-3">
      <DriverIcon driver={model.driver} />
      <View className="min-w-0 flex-1 gap-0.5">
        <Text textRole="body" className="text-foreground" numberOfLines={1}>
          {model.modelLabel}
        </Text>
        {model.effortLabel === null ? null : (
          <Text textRole="footnote" className="text-foreground-muted" numberOfLines={1}>
            {model.effortLabel}
          </Text>
        )}
      </View>
      <View className="items-end gap-0.5">
        {model.running === 0 ? null : (
          <Text textRole="footnote" className="font-t3-medium text-foreground">
            {m(msg`${{ count: model.running }} running`)}
          </Text>
        )}
        {model.waiting === 0 ? null : (
          <Text textRole="footnote" className="text-foreground-muted">
            {m(msg`${{ count: model.waiting }} waiting`)}
          </Text>
        )}
      </View>
    </View>
  );
}

function AgentSection(props: {
  readonly title: string;
  readonly empty: string;
  readonly agents: ReadonlyArray<ActiveAgent>;
}) {
  return (
    <ListSection separated title={props.title}>
      {props.agents.length === 0 ? (
        <Text textRole="footnote" className="px-4 py-4 text-foreground-muted">
          {props.empty}
        </Text>
      ) : (
        props.agents.map((agent) => <AgentRow key={agent.key} agent={agent} />)
      )}
    </ListSection>
  );
}

function AgentRow({ agent }: { readonly agent: ActiveAgent }) {
  const m = useMessages();
  const { layout } = useAdaptiveWorkspaceLayout();
  const selectDetail = useSelectWorkspaceDetail();
  const openThread = useOpenThread();
  const params = {
    environmentId: String(agent.ref.environmentId),
    threadId: String(agent.ref.threadId),
  };
  const open = () => {
    const detail = { name: "Thread", params } as const;
    // Beside a sidebar the thread takes this page's place; on a phone Back returns to it.
    if (layout.usesSplitView) return selectDetail(detail);
    startOpeningDetail(detail);
    openThread(params);
  };
  return (
    <RowPressable
      accessibilityRole="button"
      onPress={open}
      className="flex-row items-start gap-3 bg-grouped-card px-4 py-3 active:bg-subtle"
    >
      <DriverIcon driver={agent.driver} />
      <View className="min-w-0 flex-1 gap-1">
        <View className="flex-row items-baseline gap-2">
          <Text textRole="body" className="min-w-0 flex-1 text-foreground" numberOfLines={1}>
            {agent.thread.title}
          </Text>
          {agent.since === null ? null : (
            <Text textRole="footnote" className="text-foreground-muted">
              <RelativeTime timestamp={agent.since} />
            </Text>
          )}
        </View>
        <Text textRole="footnote" className="text-foreground-muted" numberOfLines={1}>
          <Text textRole="footnote" className={cn("font-t3-medium", stateClassName(agent.state))}>
            {m(AGENT_STATE_LABELS[agent.state])}
          </Text>
          {` · ${agent.modelLabel}`}
          {agent.effortLabel === null ? "" : ` · ${agent.effortLabel}`}
        </Text>
        {agent.details.length === 0 ? null : (
          <Text textRole="footnote" className="text-foreground-muted" numberOfLines={1}>
            {agent.details.join(" · ")}
          </Text>
        )}
      </View>
    </RowPressable>
  );
}
