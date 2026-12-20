import { create } from "zustand";

type OpenLibrary = () => Promise<void>;
type ArtifactCommand = {
  kind: "action";
  value: "open-chat-artifacts";
  searchTerms: string[];
  run: OpenLibrary;
};

export const useChatArtifactCommands = create<ReadonlyMap<string, ArtifactCommand>>(
  () => new Map(),
);

// Only mounted workspaces whose host supports artifacts register the palette action.
export function registerChatArtifactCommand(threadKey: string, open: OpenLibrary) {
  const command: ArtifactCommand = {
    kind: "action",
    value: "open-chat-artifacts",
    searchTerms: ["artifacts", "documents", "versions", "trash"],
    run: open,
  };
  useChatArtifactCommands.setState((commands) => new Map(commands).set(threadKey, command), true);
  return () => {
    useChatArtifactCommands.setState((commands) => {
      if (commands.get(threadKey) !== command) return commands;
      const next = new Map(commands);
      next.delete(threadKey);
      return next;
    }, true);
  };
}
