import { createFileRoute } from "@tanstack/react-router";

import { AgentStatusPage } from "../components/status/AgentStatusPage";

export const Route = createFileRoute("/_chat/status")({
  component: AgentStatusPage,
});
