import { describe, expect, it } from "vite-plus/test";

import {
  lastChatRestoreStep,
  MATTER_LAST_CHAT_STORAGE_KEY,
  parseStoredLastChat,
} from "./lastChatStore";

const CHAT = { environmentId: "env", threadId: "thread" };

describe("parseStoredLastChat", () => {
  it("reads a stored chat", () => {
    expect(parseStoredLastChat(JSON.stringify({ [MATTER_LAST_CHAT_STORAGE_KEY]: CHAT }))).toEqual(
      CHAT,
    );
  });

  it("reads a cleared or malformed file as no chat", () => {
    expect(parseStoredLastChat(null)).toBeNull();
    expect(parseStoredLastChat("not json")).toBeNull();
    expect(
      parseStoredLastChat(JSON.stringify({ [MATTER_LAST_CHAT_STORAGE_KEY]: null })),
    ).toBeNull();
    expect(
      parseStoredLastChat(
        JSON.stringify({ [MATTER_LAST_CHAT_STORAGE_KEY]: { environmentId: "env", threadId: 4 } }),
      ),
    ).toBeNull();
    expect(
      parseStoredLastChat(
        JSON.stringify({ [MATTER_LAST_CHAT_STORAGE_KEY]: { environmentId: "", threadId: "t" } }),
      ),
    ).toBeNull();
  });
});

describe("lastChatRestoreStep", () => {
  const launch = {
    inPage: true,
    onHome: true,
    open: null,
    loaded: true,
    stored: CHAT,
    threadKnown: false,
    machineLive: false,
    expired: false,
  };

  it("reopens the stored chat once the shell knows its thread", () => {
    expect(lastChatRestoreStep({ ...launch, threadKnown: true })).toBe("restore");
  });

  it("restores an Aside chat without waiting for a thread projection it never creates", () => {
    const stored = { ...CHAT, threadId: "aside:chat" };
    expect(lastChatRestoreStep({ ...launch, stored, machineLive: true })).toBe("restore");
    expect(lastChatRestoreStep({ ...launch, stored, onHome: false })).toBe("give-up");
  });

  it("waits for the file and for the thread", () => {
    expect(lastChatRestoreStep({ ...launch, loaded: false, stored: null })).toBe("wait");
    expect(lastChatRestoreStep(launch)).toBe("wait");
  });

  it("gives up on a thread its live machine no longer has, or past the launch window", () => {
    expect(lastChatRestoreStep({ ...launch, machineLive: true })).toBe("give-up");
    expect(lastChatRestoreStep({ ...launch, expired: true })).toBe("give-up");
    expect(lastChatRestoreStep({ ...launch, loaded: false, stored: null, expired: true })).toBe(
      "give-up",
    );
  });

  it("never replaces what the launch already opened", () => {
    const opened = { environmentId: "env", threadId: "linked" };
    expect(lastChatRestoreStep({ ...launch, threadKnown: true, open: opened })).toBe("give-up");
    expect(lastChatRestoreStep({ ...launch, threadKnown: true, onHome: false })).toBe("give-up");
  });

  it("has nothing to reopen without a stored chat or under the Tab Bar", () => {
    expect(lastChatRestoreStep({ ...launch, stored: null })).toBe("give-up");
    expect(lastChatRestoreStep({ ...launch, threadKnown: true, inPage: false })).toBe("give-up");
  });
});
