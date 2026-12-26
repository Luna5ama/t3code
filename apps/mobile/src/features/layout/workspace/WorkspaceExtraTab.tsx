import type { ReactNode } from "react";
import type { WorkspacePageTab } from "./workspace-tabs-state";
import { NativeStackScreenOptions } from "../../../native/StackHeader";
import { StatusScreen } from "../../status/StatusScreen";
import { UsageRouteScreen } from "../../usage/UsageRouteScreen";
import { WorkflowsScreen } from "../../workflows/WorkflowsScreen";

export function WorkspaceExtraTab(props: {
  readonly tab: WorkspacePageTab;
  readonly headerTrailing?: ReactNode;
}) {
  return (
    <>
      <NativeStackScreenOptions options={{ headerSearchBarOptions: undefined }} />
      {props.tab === "workflows" ? (
        <WorkflowsScreen />
      ) : props.tab === "status" ? (
        <StatusScreen headerTrailing={props.headerTrailing} />
      ) : (
        <UsageRouteScreen workspace headerTrailing={props.headerTrailing} />
      )}
    </>
  );
}
