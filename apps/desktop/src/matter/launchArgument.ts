// Apart from launchId.ts, which needs Node's crypto and so can't load in the sandboxed preload.
export const MATTER_LAUNCH_ARGUMENT = "--matter-launch=";

export const matterLaunchIdOf = (argv: ReadonlyArray<string>) =>
  argv
    .find((argument) => argument.startsWith(MATTER_LAUNCH_ARGUMENT))
    ?.slice(MATTER_LAUNCH_ARGUMENT.length);
