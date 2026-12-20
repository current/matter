import { describe, expect, it } from "vite-plus/test";

import {
  botConnectionKind,
  connectCardTarget,
  describeBotConnection,
  isValidBotConnectionServer,
  parseGoogleCallbackInput,
  validateApiConnectorDraft,
} from "./matterBotConnections.ts";

describe("matterBotConnections shared helpers", () => {
  it("validates and describes MCP, Google OAuth, and HTTP API connections", () => {
    expect(isValidBotConnectionServer("github")).toBe(true);
    expect(isValidBotConnectionServer("Google/gmail/ada@example.com/123")).toBe(true);
    expect(isValidBotConnectionServer("Google/calendar/ada@example.com/sub-1")).toBe(true);
    expect(isValidBotConnectionServer("API/api.example.com/0123456789abcdef")).toBe(true);
    expect(isValidBotConnectionServer("Google/drive/ada@example.com/123")).toBe(false);
    expect(isValidBotConnectionServer("API/only-host")).toBe(false);

    expect(botConnectionKind("Google/gmail/ada@example.com/123")).toBe("google");
    expect(botConnectionKind("API/api.example.com/0123456789abcdef")).toBe("api");
    expect(botConnectionKind("github")).toBe("mcp");

    expect(describeBotConnection("Google/gmail/ada@example.com/123")).toMatchObject({
      kind: "google",
      label: "Gmail (ada@example.com)",
      googleService: "gmail",
    });
    expect(describeBotConnection("API/api.example.com/0123456789abcdef")).toMatchObject({
      kind: "api",
      label: "api.example.com",
    });
  });

  it("parses Google OAuth callback URLs and query strings", () => {
    expect(
      parseGoogleCallbackInput(
        "https://host.example/api/mattr/native-bots/google/callback?state=st1&code=cd2",
      ),
    ).toEqual({ state: "st1", code: "cd2" });
    expect(parseGoogleCallbackInput("state=st1&code=cd2")).toEqual({ state: "st1", code: "cd2" });
    expect(parseGoogleCallbackInput("https://host.example/callback?state=st1")).toBeNull();
    expect(parseGoogleCallbackInput("")).toBeNull();
  });

  it("validates HTTP/OpenAPI/GraphQL connector drafts matching server constraints", () => {
    expect(
      validateApiConnectorDraft({
        url: "http://api.example.com",
        format: "rest",
        document: "",
        auth: "none",
        name: "",
        credential: "",
      }),
    ).toEqual({ ok: false, error: "url_https" });

    expect(
      validateApiConnectorDraft({
        url: "https://127.0.0.1/v1",
        format: "rest",
        document: "",
        auth: "none",
        name: "",
        credential: "",
      }),
    ).toEqual({ ok: false, error: "url_invalid" });

    expect(
      validateApiConnectorDraft({
        url: "https://api.example.com",
        format: "openapi",
        document: "",
        auth: "none",
        name: "",
        credential: "",
      }),
    ).toEqual({ ok: false, error: "document_required" });

    expect(
      validateApiConnectorDraft({
        url: "https://api.example.com",
        format: "graphql",
        document: "",
        auth: "header",
        name: "Host",
        credential: "secret",
      }),
    ).toEqual({ ok: false, error: "auth_name_invalid" });

    expect(
      validateApiConnectorDraft({
        url: "https://api.example.com/graphql",
        format: "graphql",
        document: "",
        auth: "header",
        name: "X-API-Key",
        credential: "tok_123",
      }),
    ).toEqual({
      ok: true,
      value: {
        url: "https://api.example.com/graphql",
        format: "graphql",
        auth: "header",
        name: "X-API-Key",
        credential: "tok_123",
      },
    });
  });

  it("classifies connect card targets for Google, API, calendar, and MCP servers", () => {
    expect(connectCardTarget("calendar")).toEqual({ kind: "calendar" });
    expect(connectCardTarget("Google/calendar/a@b.com/1")).toEqual({
      kind: "google",
      service: "calendar",
    });
    expect(connectCardTarget("gmail")).toEqual({ kind: "google", service: "gmail" });
    expect(connectCardTarget("API/api.example.com/abc")).toEqual({ kind: "api" });
    expect(connectCardTarget("openapi")).toEqual({ kind: "api" });
    expect(connectCardTarget("github")).toEqual({ kind: "mcp" });
  });
});
