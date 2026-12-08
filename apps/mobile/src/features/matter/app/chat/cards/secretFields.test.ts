import { ThreadId, TurnItemId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  secretCardCanSave,
  secretCardFields,
  secretCardFilled,
  secretCardKeysToClear,
  secretCardSaveInput,
} from "./secretFields";

const threadId = ThreadId.make("thread");
const turnItemId = TurnItemId.make("secret-1");
const single = { id: turnItemId, threadId, label: "OpenAI API key", placeholder: undefined };
const login = {
  ...single,
  label: "Staging login",
  fields: [
    { name: "email", label: "Email", secret: false },
    { name: "password", label: "Password", placeholder: "••••" },
  ],
};

describe("secret card", () => {
  it("gives a plain request one masked field labelled by the card", () => {
    expect(secretCardFields(single)).toEqual([
      {
        key: "",
        label: "OpenAI API key",
        placeholder: "Paste the secret",
        secret: true,
        accessibilityLabel: "OpenAI API key",
        showsLabel: false,
        returnKeyType: "done",
      },
    ]);
  });

  it("maps each field, plain only where the request says secret: false", () => {
    expect(secretCardFields(login)).toEqual([
      {
        key: "email",
        label: "Email",
        placeholder: "",
        secret: false,
        accessibilityLabel: "Email",
        showsLabel: true,
        returnKeyType: "next",
      },
      {
        key: "password",
        label: "Password",
        placeholder: "••••",
        secret: true,
        accessibilityLabel: "Password",
        showsLabel: true,
        returnKeyType: "done",
      },
    ]);
  });

  it("allows Save only once every field holds more than spaces", () => {
    const fields = secretCardFields(login);
    let filled: ReadonlySet<string> = new Set();
    filled = secretCardFilled(filled, "email", "a@b.dev");
    expect(secretCardCanSave(fields, filled)).toBe(false);
    filled = secretCardFilled(filled, "password", "   ");
    expect(secretCardCanSave(fields, filled)).toBe(false);
    filled = secretCardFilled(filled, "password", "hunter2");
    expect(secretCardCanSave(fields, filled)).toBe(true);
    expect(secretCardFilled(filled, "password", "hunter22")).toBe(filled);
    expect(secretCardCanSave(fields, secretCardFilled(filled, "email", ""))).toBe(false);
  });

  it("sends a plain request's value as the secret, trimmed", () => {
    expect(secretCardSaveInput(single, new Map([["", "  sk-123 \n"]]))).toEqual({
      threadId,
      turnItemId,
      answer: { type: "save", secret: "sk-123" },
    });
  });

  it("sends every field by name, and nothing while one is empty", () => {
    const values = new Map([["email", " a@b.dev "]]);
    expect(secretCardSaveInput(login, values)).toBeNull();
    values.set("password", "hunter2");
    expect(secretCardSaveInput(login, values)).toEqual({
      threadId,
      turnItemId,
      answer: { type: "save", values: { email: "a@b.dev", password: "hunter2" } },
    });
  });

  it("keeps a field named like an object property its own", () => {
    const item = { ...single, fields: [{ name: "constructor", label: "Token" }] };
    expect(secretCardSaveInput(item, new Map())).toBeNull();
    expect(secretCardSaveInput(item, new Map([["constructor", "t"]]))?.answer).toEqual({
      type: "save",
      values: { constructor: "t" },
    });
  });

  it("empties only the masked fields as the answer goes out", () => {
    expect([...secretCardKeysToClear(secretCardFields(login))]).toEqual(["password"]);
    expect([...secretCardKeysToClear(secretCardFields(single))]).toEqual([""]);
  });
});
