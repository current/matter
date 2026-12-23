import type { NavigationState } from "@react-navigation/native";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import { EnvironmentId, ProjectId, type ServerConfig } from "@t3tools/contracts";
import { describe, expect, it, vi } from "vite-plus/test";

import type { IncomingShareDraft } from "../../../sharing/incoming-share-model";
import {
  createMatterIncomingSharePresenter,
  findReservedShareProject,
  hasMatterShellRoute,
  isMatterNewChatFocused,
  resolveMatterShareImportTarget,
} from "./matterIncomingShare.logic";

const ENV_A = EnvironmentId.make("env-a");
const ENV_B = EnvironmentId.make("env-b");

function makeProject(environmentId: EnvironmentId, id: string): EnvironmentProject {
  return {
    environmentId,
    id: ProjectId.make(id),
    title: id,
    workspaceRoot: `/code/${id}`,
  } as unknown as EnvironmentProject;
}

function makeShare(overrides: Partial<IncomingShareDraft> = {}): IncomingShareDraft {
  return {
    schemaVersion: 1,
    id: "share-1",
    createdAt: "2026-12-23T00:00:00.000Z",
    text: "Check this photo",
    attachments: [
      {
        id: "img-1",
        type: "image",
        name: "photo.jpg",
        mimeType: "image/jpeg",
        sizeBytes: 1024,
        previewUri: "file:///photo.jpg",
        fileUri: "file:///photo.jpg",
      },
    ],
    warnings: [],
    ...overrides,
  };
}

describe("isMatterNewChatFocused", () => {
  it("returns true only when Main -> HomeTab has no selected chat", () => {
    expect(
      isMatterNewChatFocused({
        index: 0,
        routes: [
          {
            key: "main",
            name: "Main",
            state: {
              index: 0,
              routes: [{ key: "home", name: "HomeTab", params: { selected: undefined } }],
            },
          },
        ],
      } as unknown as NavigationState),
    ).toBe(true);

    expect(
      isMatterNewChatFocused({
        index: 0,
        routes: [
          {
            key: "main",
            name: "Main",
            state: {
              index: 0,
              routes: [
                {
                  key: "home",
                  name: "HomeTab",
                  params: { selected: { environmentId: "env-a", threadId: "thread-1" } },
                },
              ],
            },
          },
        ],
      } as unknown as NavigationState),
    ).toBe(false);

    expect(
      isMatterNewChatFocused({
        index: 1,
        routes: [
          { key: "main", name: "Main" },
          { key: "chat", name: "Chat" },
        ],
      } as unknown as NavigationState),
    ).toBe(false);

    expect(
      isMatterNewChatFocused({
        index: 0,
        routes: [
          {
            key: "main",
            name: "Main",
            state: {
              index: 1,
              routes: [
                { key: "home", name: "HomeTab" },
                { key: "settings", name: "SettingsTab" },
              ],
            },
          },
        ],
      } as unknown as NavigationState),
    ).toBe(false);
  });
});

describe("hasMatterShellRoute", () => {
  it("distinguishes paired shell from onboarding", () => {
    expect(
      hasMatterShellRoute({
        index: 0,
        routes: [{ key: "w", name: "Welcome" }],
      } as unknown as NavigationState),
    ).toBe(false);
    expect(
      hasMatterShellRoute({
        index: 0,
        routes: [{ key: "m", name: "Main" }],
      } as unknown as NavigationState),
    ).toBe(true);
  });
});

describe("resolveMatterShareImportTarget", () => {
  const projectA = makeProject(ENV_A, "app");
  const projectB = makeProject(ENV_B, "site");
  const base = {
    flowKey: "matter-home-composer",
    active: true,
    pendingShare: makeShare(),
    draftKey: "draft-1",
    selectedProject: projectA,
    serverConfig: null as ServerConfig | null,
    submitting: false,
    projects: [projectA, projectB],
  };

  it("returns an import target for image/text shares once active with a draft", () => {
    expect(resolveMatterShareImportTarget(base)).toEqual({
      flowKey: "matter-home-composer",
      routeKey: "matter-home-composer",
      draftKey: "draft-1",
      destination: { environmentId: "env-a", projectId: "app" },
      shareId: "share-1",
    });
  });

  it("waits until Home is active and not submitting", () => {
    expect(resolveMatterShareImportTarget({ ...base, active: false })).toBeNull();
    expect(resolveMatterShareImportTarget({ ...base, submitting: true })).toBeNull();
    expect(resolveMatterShareImportTarget({ ...base, draftKey: null })).toBeNull();
  });

  it("waits for server config before importing generic file attachments", () => {
    const fileShare = makeShare({
      attachments: [
        {
          id: "file-1",
          type: "file",
          name: "notes.pdf",
          mimeType: "application/pdf",
          sizeBytes: 2048,
          fileUri: "file:///notes.pdf",
        },
      ],
    });
    expect(resolveMatterShareImportTarget({ ...base, pendingShare: fileShare })).toBeNull();
    expect(
      resolveMatterShareImportTarget({
        ...base,
        pendingShare: fileShare,
        serverConfig: {} as ServerConfig,
      }),
    ).not.toBeNull();
  });

  it("waits for the reserved project to be selected when present", () => {
    const reservedShare = makeShare({
      destination: { environmentId: "env-b", projectId: "site" },
    });
    expect(findReservedShareProject(reservedShare, [projectA, projectB])).toBe(projectB);
    expect(resolveMatterShareImportTarget({ ...base, pendingShare: reservedShare })).toBeNull();
    expect(
      resolveMatterShareImportTarget({
        ...base,
        pendingShare: reservedShare,
        selectedProject: projectB,
      }),
    ).toMatchObject({
      destination: { environmentId: "env-b", projectId: "site" },
      shareId: "share-1",
    });
  });
});

describe("createMatterIncomingSharePresenter", () => {
  const onChat = {
    index: 1,
    routes: [
      { key: "main", name: "Main" },
      { key: "chat", name: "Chat" },
    ],
  } as unknown as NavigationState;
  const onNewChat = {
    index: 0,
    routes: [
      {
        key: "main",
        name: "Main",
        state: {
          index: 0,
          routes: [{ key: "home", name: "HomeTab", params: { selected: undefined } }],
        },
      },
    ],
  } as unknown as NavigationState;
  const onWelcome = {
    index: 0,
    routes: [{ key: "welcome", name: "Welcome" }],
  } as unknown as NavigationState;

  it("opens Home when a share arrives off New Chat", () => {
    const openNewChat = vi.fn();
    const presenter = createMatterIncomingSharePresenter({
      isReady: () => true,
      getRootState: () => onChat,
      openNewChat,
    });
    presenter.sync("share-1");
    expect(openNewChat).toHaveBeenCalledTimes(1);
  });

  it("waits during onboarding and presents once Main mounts", () => {
    let state = onWelcome;
    const openNewChat = vi.fn();
    const presenter = createMatterIncomingSharePresenter({
      isReady: () => true,
      getRootState: () => state,
      openNewChat,
    });
    presenter.sync("share-1");
    expect(openNewChat).not.toHaveBeenCalled();

    state = onChat;
    presenter.sync();
    expect(openNewChat).toHaveBeenCalledTimes(1);
  });

  it("does not re-navigate once the user leaves Home with an unconsumed share, until a new share arrives", () => {
    let state = onChat;
    const openNewChat = vi.fn();
    const presenter = createMatterIncomingSharePresenter({
      isReady: () => true,
      getRootState: () => state,
      openNewChat,
    });
    presenter.sync("share-1");
    expect(openNewChat).toHaveBeenCalledTimes(1);

    state = onNewChat;
    presenter.sync();
    state = onChat;
    presenter.sync();
    expect(openNewChat).toHaveBeenCalledTimes(1);

    presenter.sync("share-2");
    expect(openNewChat).toHaveBeenCalledTimes(2);
  });
});
