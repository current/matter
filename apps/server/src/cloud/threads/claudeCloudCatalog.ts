import type { ServerProvider, ServerProviderSkill } from "@t3tools/contracts";

/**
 * A session has the repository's own skills and what claude.ai syncs to the account. Skills that
 * live only in this computer's Claude folder never reach it.
 */
const reachesSession = (skill: ServerProviderSkill): boolean =>
  skill.scope === "project" || /[\\/]synced[\\/]/.test(skill.path);

/** A workspace's skills and commands without the ones a cloud session can't run. */
export const claudeCloudCatalog = (
  snapshot: Pick<ServerProvider, "skills" | "slashCommands">,
): Pick<ServerProvider, "skills" | "slashCommands"> => {
  const skills = snapshot.skills.filter(reachesSession);
  const kept = new Set(skills.map((skill) => skill.name));
  const localOnly = new Set(
    snapshot.skills.filter((skill) => !kept.has(skill.name)).map((skill) => skill.name),
  );
  return {
    skills,
    slashCommands: snapshot.slashCommands.filter((command) => !localOnly.has(command.name)),
  };
};
