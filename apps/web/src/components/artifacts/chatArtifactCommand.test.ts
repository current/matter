import { expect, it, vi } from "vite-plus/test";
import { registerChatArtifactCommand, useChatArtifactCommands } from "./chatArtifactCommand";

it("targets only the active host's mounted chat and drops commands when access is lost", async () => {
  const key = "host-a:thread";
  const first = registerChatArtifactCommand(key, vi.fn());
  const open = vi.fn(async () => {});
  const close = registerChatArtifactCommand(key, open);
  first();
  expect(useChatArtifactCommands.getState().get("host-b:thread")).toBeUndefined();
  const command = useChatArtifactCommands.getState().get(key);
  expect(command).toMatchObject({ kind: "action", value: "open-chat-artifacts" });
  await command?.run();
  expect(open).toHaveBeenCalledOnce();
  close();
  expect(useChatArtifactCommands.getState().get(key)).toBeUndefined();
});
