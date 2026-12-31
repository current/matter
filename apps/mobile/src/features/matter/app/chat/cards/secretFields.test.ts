import { ThreadId, TurnItemId } from "@t3tools/contracts/baseSchemas";
import { SecretProviderId } from "@t3tools/contracts/secretReference";
import { SecretProviderKind } from "@t3tools/contracts/settings";
import { describe, expect, it } from "vite-plus/test";

import {
  secretCardCanSave,
  secretCardFields,
  secretCardFilled,
  secretCardKeysToClear,
  secretCardPickedSource,
  secretCardReferenceSave,
  secretCardSaveInput,
  secretCardSourceActions,
  secretCardSources,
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
        labelDirection: "ltr",
        placeholder: "Paste the secret",
        secret: true,
        optional: false,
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
        labelDirection: "ltr",
        placeholder: "",
        secret: false,
        optional: false,
        accessibilityLabel: "Email",
        showsLabel: true,
        returnKeyType: "next",
      },
      {
        key: "password",
        label: "Password",
        labelDirection: "ltr",
        placeholder: "••••",
        secret: true,
        optional: false,
        accessibilityLabel: "Password",
        showsLabel: true,
        returnKeyType: "done",
      },
    ]);
  });

  it("allows Save only once every required field holds more than spaces", () => {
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

    const optionalEmail = secretCardFields({
      ...login,
      fields: [{ ...login.fields[0]!, optional: true }, login.fields[1]!],
    });
    expect(secretCardCanSave(optionalEmail, new Set(["password"]))).toBe(true);
    expect(secretCardCanSave(optionalEmail, new Set(["email"]))).toBe(false);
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

describe("secret card sources", () => {
  const onePassword = SecretProviderId.make("1password");
  const vault = SecretProviderId.make("vault");
  const config = {
    secretRequestReferences: true,
    settings: {
      secretProviders: {
        [onePassword]: {
          kind: SecretProviderKind.make("one_password"),
          label: "1Password",
          config: { account: "my" },
        },
        [vault]: {
          kind: SecretProviderKind.make("one_password"),
          label: "Work 1Password",
          config: { account: "work" },
        },
      },
    },
  };
  const sources = secretCardSources(single, true, config);

  it("offers the configured sources for a single value only", () => {
    expect(sources.map((source) => source.label)).toEqual(["1Password", "Work 1Password"]);
    expect(secretCardSources(login, true, config)).toEqual([]);
  });

  it("offers none without the scope, before the config loads, or when the server can't read them", () => {
    expect(secretCardSources(single, false, config)).toEqual([]);
    expect(secretCardSources(single, true, null)).toEqual([]);
    expect(secretCardSources(single, true, { ...config, secretRequestReferences: false })).toEqual(
      [],
    );
  });

  it("lists Enter Value first and checks the current choice", () => {
    expect(secretCardSourceActions(sources, null, "Enter Value")).toEqual([
      { id: "value", title: "Enter Value", state: "on" },
      { id: "source:1password", title: "1Password", state: "off" },
      { id: "source:vault", title: "Work 1Password", state: "off" },
    ]);
    expect(
      secretCardSourceActions(sources, vault, "Enter Value").map((action) => action.state),
    ).toEqual(["off", "off", "on"]);
  });

  it("maps a picked action back to its choice, ignoring ones it doesn't know", () => {
    expect(secretCardPickedSource(sources, "value")).toBeNull();
    expect(secretCardPickedSource(sources, "source:vault")).toBe(vault);
    expect(secretCardPickedSource(sources, "source:gone")).toBeUndefined();
    expect(secretCardPickedSource(sources, "vault")).toBeUndefined();
  });

  it("answers with the trimmed reference, and the source's hint while it isn't its syntax", () => {
    const [source] = sources;
    if (source === undefined) throw new Error("expected a source");
    expect(secretCardReferenceSave(single, source, "   ")).toBeNull();
    expect(secretCardReferenceSave(single, source, "vault/item")).toEqual({
      type: "invalid",
      message: "Use a 1Password reference like op://vault/item/field.",
    });
    expect(secretCardReferenceSave(single, source, " op://vault/item/field\n")).toEqual({
      type: "answer",
      input: {
        threadId,
        turnItemId,
        answer: {
          type: "reference",
          reference: { provider: onePassword, reference: "op://vault/item/field" },
        },
      },
    });
  });
});
