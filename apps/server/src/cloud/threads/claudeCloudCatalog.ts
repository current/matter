import type {
  ServerProvider,
  ServerProviderSkill,
  ServerProviderSlashCommand,
} from "@t3tools/contracts/server";

/**
 * A session has the repository's own skills and what claude.ai syncs to the account. Skills that
 * live only in this computer's Claude folder never reach it.
 */
const reachesSession = (skill: ServerProviderSkill): boolean =>
  skill.scope === "project" || /[\\/]synced[\\/]/.test(skill.path);

const pluginOf = (name: string): string | null =>
  name.includes(":") ? name.slice(0, name.indexOf(":")) : null;

/** The CLI ends a command's description with where it comes from, and names a plugin's `plugin:command`. */
const isLocalCommand = (
  command: ServerProviderSlashCommand,
  sessionPlugins: ReadonlySet<string | null>,
): boolean => {
  const description = command.description ?? "";
  if (/\(user(:[^)]*)?\)$/.test(description)) return true;
  if (/\((project(:[^)]*)?|claude\.ai sync)\)$/.test(description)) return false;
  const plugin = pluginOf(command.name);
  return plugin !== null && !sessionPlugins.has(plugin);
};

/** A workspace's skills and commands without the ones a cloud session can't run. */
export const claudeCloudCatalog = (
  snapshot: Pick<ServerProvider, "skills" | "slashCommands">,
): Pick<ServerProvider, "skills" | "slashCommands"> => {
  const skills = snapshot.skills.filter(reachesSession);
  const kept = new Set(skills.map((skill) => skill.name));
  const localOnly = new Set(
    snapshot.skills.filter((skill) => !kept.has(skill.name)).map((skill) => skill.name),
  );
  const sessionPlugins = new Set(skills.map((skill) => pluginOf(skill.name)));
  return {
    skills,
    slashCommands: snapshot.slashCommands.filter(
      (command) => !localOnly.has(command.name) && !isLocalCommand(command, sessionPlugins),
    ),
  };
};
