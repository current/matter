import { createFileRoute } from "@tanstack/react-router";

import { MatterBotsHome } from "../components/bots/matter/MatterBotsHome";

export const Route = createFileRoute("/_chat/bots/")({ component: MatterBotsHome });
