import { setAddonRuntimeInstructions } from "@t3tools/provider-core/server/runtimeInstructions";

// Many harnesses defer MCP tools, so agents never read matter_task_create's description unprompted.
const MATTER_TASKS_INSTRUCTIONS = `<matter_tasks>
Last check before you end a turn: does your reply leave the user something to do or decide later themselves (revoke a key, set a production secret, choose an option, ask someone)? Then its last line is: "Want me to add <the follow-up> to your Tasks board?" If they asked you to track follow-ups, call matter_task_create instead. Never for your own next step or on ordinary turns; at most one task per turn, with any steps in its note.
</matter_tasks>`;

/** Adds the Tasks note to sessions that start later, or with false removes it. */
export const setMatterTasksInstructions = (on: boolean) =>
  setAddonRuntimeInstructions("matter-tasks", on ? () => MATTER_TASKS_INSTRUCTIONS : null);
