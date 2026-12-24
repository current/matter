/** The nearest folder of a project's path that sets it apart from same-titled projects. */
export function distinguishingFolder(path: string, others: readonly string[]): string | undefined {
  if (others.length === 0) return undefined;
  const parts = path.split("/").filter(Boolean);
  const otherParts = others.map((other) => other.split("/").filter(Boolean));
  for (let count = 1; count <= parts.length; count += 1) {
    const suffix = parts.slice(-count).join("/");
    if (otherParts.every((other) => other.slice(-count).join("/") !== suffix))
      return parts[parts.length - count];
  }
  return path;
}

type NamedProject = {
  readonly id: string;
  readonly title: string;
  readonly workspaceRoot: string;
};

/** The folder a project in a list needs beside its name: none while no other shares the name. */
export function projectFolderHint(
  project: NamedProject,
  projects: ReadonlyArray<NamedProject>,
): string | undefined {
  return distinguishingFolder(
    project.workspaceRoot,
    projects
      .filter((other) => other.id !== project.id && other.title === project.title)
      .map((other) => other.workspaceRoot),
  );
}
