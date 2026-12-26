import { useAtomValue } from "@effect/atom-react";
import { minuteTick } from "@t3tools/client-runtime/clock";
import { formatCompactRelativeTime } from "@t3tools/client-runtime/relative-time";
import {
  AGENT_STATE_LABELS,
  agentNeedsUser,
  deriveAgentStatusOverview,
  type ActiveAgent,
  type AgentModelCount,
  type AgentState,
} from "@t3tools/client-runtime/state/agent-status";
import { msg } from "gt-i18n";
import { type StackNavigationProp, useNavigation } from "nitro-ui-navigation";
import { Text, View } from "nitro-ui-renderer";

import { useMessages } from "../../i18n/messages.ts";
import { useIsFocused } from "../../lib/screenState.ts";
import {
  useAtomValueWhileVisible,
  useSyncExternalStoreWhileVisible,
} from "../../lib/useAtomValueWhileVisible.ts";
import { useSelectedSplitDetail } from "../../navigation/rootNavigation.ts";
import { selectSplitDetail, useSplitRole } from "../../navigation/splitView.ts";
import type { DetailRoutes } from "../../routes.ts";
import { environmentPresentations } from "../../state/environments.ts";
import { environmentProjects, environmentThreadShells, warmThread } from "../../state/threads.ts";
import { useListBottomPadding } from "../../ui/bottomInsets.ts";
import { GroupedSection } from "../../ui/Grouped.tsx";
import { Icon } from "../../ui/Icon.tsx";
import { NavigationBar } from "../../ui/NavigationBar.tsx";
import { Pressable } from "../../ui/Pressable.tsx";
import { ScrollPage } from "../../ui/ScrollPage.tsx";
import { type Theme, useTheme } from "../../ui/theme.ts";
import { useTextRoles } from "../../ui/typography.ts";
import { ListMessage } from "../forge/ForgeUI.tsx";
import { ProviderIcon } from "../modelPicker/ProviderIcon.tsx";

const stateColor = (theme: Theme, state: AgentState) =>
  state === "running" || state === "starting"
    ? theme.working
    : agentNeedsUser(state)
      ? theme.warning
      : theme.muted;

/** The Status tab: every agent under way, split by whether it is working or waiting. */
export function StatusScreen() {
  const theme = useTheme();
  const size = useTextRoles();
  const m = useMessages();
  const focused = useIsFocused();
  // Beside its open thread the list stays on screen without holding focus.
  const visible = useSplitRole() === "sidebar" || focused;
  const threads = useAtomValueWhileVisible(environmentThreadShells.quietThreadShellsAtom, visible);
  const hiddenKeys = useAtomValue(environmentThreadShells.hiddenThreadKeysAtom);
  const providers = useAtomValue(environmentPresentations.providersByEnvironmentAtom);
  const projects = useAtomValue(environmentProjects.projectsAtom);
  const presentations = useAtomValue(environmentPresentations.presentationsAtom);
  const environments = [...presentations].map(([environmentId, presentation]) => ({
    environmentId,
    label: presentation.entry.target.label,
  }));
  const minute = useSyncExternalStoreWhileVisible(
    minuteTick.subscribe,
    minuteTick.getSnapshot,
    visible,
  );
  const nowMs = Date.parse(`${minute}:00Z`);
  const { running, waiting, needsUserCount, subagentCount, models } = deriveAgentStatusOverview(
    { threads, hiddenKeys, providers, projects, environments },
    m,
  );
  const bottomPadding = useListBottomPadding(28);

  return (
    <View layout={{ flex: 1 }} style={{ background: theme.screen }}>
      <NavigationBar
        title={{ text: m(msg({ context: "page of running and waiting agents" })`Status`) }}
        railCompose
      />
      {running.length + waiting.length === 0 ? (
        <ListMessage
          icon="waveform.path.ecg"
          title={m(msg("No active agents"))}
          detail={
            environments.length > 0
              ? m(msg("Agents show here while they run or wait."))
              : m(msg("Connect an environment to see its agents."))
          }
        />
      ) : (
        <ScrollPage gap={24} paddingTop={16} paddingBottom={bottomPadding} paddingHorizontal={20}>
          <View key="stats" layout={{ flexDirection: "row", gap: 12, paddingLeft: 8 }}>
            <Stat
              label={m(msg({ context: "number of agents working now" })`Running`)}
              value={running.length}
            />
            <Stat
              label={m(msg({ context: "number of agents not working now" })`Waiting`)}
              value={waiting.length}
            />
            <Stat
              label={m(msg({ context: "number of agents blocked on the user" })`Need you`)}
              value={needsUserCount}
            />
            <Stat label={m(msg("Subagents"))} value={subagentCount} />
          </View>
          <GroupedSection key="models" separated title={m(msg("Models and effort"))}>
            {models.map((model) => (
              <ModelRow key={model.key} model={model} />
            ))}
          </GroupedSection>
          {[
            {
              key: "running",
              title: m(msg({ context: "section of agents working now" })`Running`),
              empty: m(msg("No agent is running.")),
              agents: running,
            },
            {
              key: "waiting",
              title: m(msg({ context: "section of agents not working now" })`Waiting`),
              empty: m(msg("No agent is waiting.")),
              agents: waiting,
            },
          ].map((section) => (
            <GroupedSection key={section.key} separated title={section.title}>
              {section.agents.length === 0 ? (
                <Text
                  fontSize={size("footnote")}
                  color={theme.muted}
                  numberOfLines={0}
                  layout={{ padding: 16 }}
                >
                  {section.empty}
                </Text>
              ) : (
                section.agents.map((agent) => (
                  <AgentRow key={agent.key} agent={agent} nowMs={nowMs} />
                ))
              )}
            </GroupedSection>
          ))}
        </ScrollPage>
      )}
    </View>
  );
}

function Stat(props: { readonly label: string; readonly value: number }) {
  const theme = useTheme();
  const size = useTextRoles();
  return (
    <View layout={{ flex: 1, gap: 2 }}>
      <Text fontSize={size("title")} fontWeight="bold" color={theme.foreground}>
        {String(props.value)}
      </Text>
      <Text fontSize={size("caption")} color={theme.muted} numberOfLines={2}>
        {props.label}
      </Text>
    </View>
  );
}

function DriverIcon(props: { readonly driver: ActiveAgent["driver"] }) {
  const theme = useTheme();
  return (
    <View layout={{ width: 24, height: 24, alignItems: "center", justifyContent: "center" }}>
      {props.driver === null ? (
        <Icon name="robot" size={18} color={theme.iconMuted} />
      ) : (
        <ProviderIcon driver={props.driver} size={18} />
      )}
    </View>
  );
}

function ModelRow({ model }: { readonly model: AgentModelCount }) {
  const theme = useTheme();
  const size = useTextRoles();
  const m = useMessages();
  return (
    <View
      layout={{
        flexDirection: "row",
        alignItems: "center",
        gap: 12,
        paddingLeft: 16,
        paddingRight: 16,
        paddingTop: 12,
        paddingBottom: 12,
      }}
    >
      <DriverIcon driver={model.driver} />
      <View layout={{ flex: 1, gap: 2 }}>
        <Text fontSize={size("body")} color={theme.foreground} numberOfLines={1}>
          {model.modelLabel}
        </Text>
        {model.effortLabel === null ? null : (
          <Text fontSize={size("footnote")} color={theme.muted} numberOfLines={1}>
            {model.effortLabel}
          </Text>
        )}
      </View>
      <View layout={{ alignItems: "flex-end", gap: 2 }}>
        {model.running === 0 ? null : (
          <Text fontSize={size("footnote")} fontWeight="medium" color={theme.foreground}>
            {m(msg`${{ count: model.running }} running`)}
          </Text>
        )}
        {model.waiting === 0 ? null : (
          <Text fontSize={size("footnote")} color={theme.muted}>
            {m(msg`${{ count: model.waiting }} waiting`)}
          </Text>
        )}
      </View>
    </View>
  );
}

function AgentRow({ agent, nowMs }: { readonly agent: ActiveAgent; readonly nowMs: number }) {
  const theme = useTheme();
  const size = useTextRoles();
  const m = useMessages();
  const navigation = useNavigation<StackNavigationProp<DetailRoutes>>();
  const splitRole = useSplitRole();
  const selected = useSelectedSplitDetail("StatusTab");
  const { environmentId, threadId } = agent.ref;
  const isSelected =
    splitRole === "sidebar" &&
    selected?.name === "Thread" &&
    selected.params.environmentId === environmentId &&
    selected.params.threadId === threadId;
  const open = () => {
    const release = warmThread(agent.ref);
    selectSplitDetail<DetailRoutes, "Thread">(navigation, splitRole, "Thread", {
      environmentId,
      threadId,
      title: agent.thread.title,
      subtitle: agent.details[0] ?? "",
    });
    // The thread screen's readers hold the subscription by then.
    setTimeout(release, 1000);
  };
  return (
    <Pressable
      onPress={open}
      layout={{
        flexDirection: "row",
        alignItems: "flex-start",
        gap: 12,
        paddingLeft: 16,
        paddingRight: 16,
        paddingTop: 12,
        paddingBottom: 12,
      }}
      style={isSelected ? { background: theme.splitSelection } : undefined}
    >
      <DriverIcon driver={agent.driver} />
      <View layout={{ flex: 1, gap: 4 }}>
        <View layout={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
          <Text
            fontSize={size("body")}
            color={theme.foreground}
            numberOfLines={1}
            layout={{ flex: 1 }}
          >
            {agent.thread.title}
          </Text>
          {agent.since === null ? null : (
            <Text fontSize={size("footnote")} color={theme.muted}>
              {formatCompactRelativeTime(agent.since, m, nowMs)}
            </Text>
          )}
        </View>
        <View layout={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
          <Text
            fontSize={size("footnote")}
            fontWeight="medium"
            color={stateColor(theme, agent.state)}
            numberOfLines={1}
          >
            {m(AGENT_STATE_LABELS[agent.state])}
          </Text>
          <Text
            fontSize={size("footnote")}
            color={theme.muted}
            numberOfLines={1}
            layout={{ flex: 1 }}
          >
            {agent.effortLabel === null
              ? agent.modelLabel
              : `${agent.modelLabel} · ${agent.effortLabel}`}
          </Text>
        </View>
        {agent.details.length === 0 ? null : (
          <Text fontSize={size("footnote")} color={theme.muted} numberOfLines={1}>
            {agent.details.join(" · ")}
          </Text>
        )}
      </View>
    </Pressable>
  );
}
