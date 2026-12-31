import type { MenuAction } from "@react-native-menu/menu";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import { describe, expect, it } from "vite-plus/test";

import { mSource as english } from "gt-react-native";
import type { ComposerDraft } from "../../../../state/use-composer-drafts";
import type { HomeProjectScope } from "../../../home/homeThreadList";
import {
  buildDraftProjectMenuActions,
  chooseHomeDraftProject,
  draftFollowsMachine,
  draftProjectLabel,
  parseDraftProjectAction,
  draftShareImportTarget,
  pickedHomeProject,
} from "./draftComposerLogic";

const MAC = EnvironmentId.make("mac");
const PC = EnvironmentId.make("pc");

function project(input: {
  readonly environmentId: EnvironmentId;
  readonly id: string;
  readonly title?: string;
  readonly workspaceRoot?: string;
  readonly archived?: boolean;
}): EnvironmentProject {
  return {
    environmentId: input.environmentId,
    id: ProjectId.make(input.id),
    title: input.title ?? input.id,
    workspaceRoot: input.workspaceRoot ?? `/code/${input.id}`,
    archivedAt: input.archived ? "2026-01-01T00:00:00.000Z" : null,
  } as unknown as EnvironmentProject;
}

function scope(
  key: string,
  projects: ReadonlyArray<EnvironmentProject>,
  options: { readonly title?: string; readonly archived?: boolean } = {},
): HomeProjectScope {
  return {
    key,
    title: options.title ?? key,
    representative: projects[0]!,
    projects,
    projectRefs: projects.map((entry) => ({
      environmentId: entry.environmentId,
      projectId: entry.id,
    })),
    pinned: false,
    archived: options.archived ?? false,
  };
}

const noScratch = () => false;

describe("chooseHomeDraftProject", () => {
  const app = project({ environmentId: MAC, id: "app" });
  const site = project({ environmentId: MAC, id: "site" });
  const sitePc = project({ environmentId: PC, id: "site-pc" });
  const scopes = [scope("site", [site, sitePc]), scope("app", [app])];
  const base = {
    projects: [app, site, sitePc],
    scopes,
    environmentId: null,
    connectedEnvironmentIds: new Set([MAC, PC]),
    preferences: undefined,
    isScratch: noScratch,
  };

  it("starts in the last project used for a new thread", () => {
    expect(
      chooseHomeDraftProject({
        ...base,
        preferences: { lastThreadProject: { environmentId: MAC, projectId: "app" } },
      }),
    ).toBe(app);
  });

  it("falls back to the most recently active group when told not to reuse the last project", () => {
    expect(
      chooseHomeDraftProject({
        ...base,
        preferences: {
          useLastProjectForNewThreads: false,
          lastThreadProject: { environmentId: MAC, projectId: "app" },
        },
      }),
    ).toBe(site);
  });

  it("keeps to Home's machine", () => {
    expect(
      chooseHomeDraftProject({
        ...base,
        environmentId: PC,
        preferences: { lastThreadProject: { environmentId: MAC, projectId: "app" } },
      }),
    ).toBe(sitePc);
  });

  it("brings a picked project back on its own machine, whichever connected first", () => {
    const preferences = {
      lastThreadProject: { environmentId: MAC, projectId: "app", picked: true as const },
    };
    const start = (projects: ReadonlyArray<EnvironmentProject>) =>
      chooseHomeDraftProject({
        ...base,
        projects,
        scopes: [scope("site", [sitePc])],
        environmentId: PC,
        connectedEnvironmentIds: new Set([PC]),
        preferences,
      });
    expect(start([sitePc])).toBe(sitePc);
    expect(start([sitePc, app])).toBe(app);
    expect(pickedHomeProject([sitePc], preferences)).toBeNull();
  });

  it("prefers a connected machine's copy", () => {
    expect(chooseHomeDraftProject({ ...base, connectedEnvironmentIds: new Set([PC]) })).toBe(
      sitePc,
    );
  });

  it("skips archived projects and picks scratch only when nothing else is open", () => {
    const scratch = project({ environmentId: MAC, id: "scratch" });
    const archived = project({ environmentId: MAC, id: "old", archived: true });
    expect(
      chooseHomeDraftProject({
        ...base,
        projects: [scratch, archived],
        scopes: [scope("scratch", [scratch]), scope("old", [archived])],
        preferences: { lastThreadProject: { environmentId: MAC, projectId: "old" } },
        isScratch: (entry) => entry === scratch,
      }),
    ).toBe(scratch);
    expect(
      chooseHomeDraftProject({
        ...base,
        scopes: [scope("scratch", [scratch]), ...scopes],
        isScratch: (entry) => entry === scratch,
      }),
    ).toBe(site);
  });

  it("waits while there are no projects", () => {
    expect(chooseHomeDraftProject({ ...base, projects: [], scopes: [] })).toBeNull();
  });
});

describe("draftFollowsMachine", () => {
  const stamp = { environmentId: PC, projectId: ProjectId.make("site"), createdAt: "" };
  const empty = { text: "", attachments: [], project: stamp };
  const follows = (draft: ComposerDraft, connected = [MAC], targetPicked = false) =>
    draftFollowsMachine({
      draft,
      targetPicked,
      target: project({ environmentId: MAC, id: "app" }),
      connectedEnvironmentIds: new Set(connected),
    });

  it("moves an untouched draft off a machine that isn't connected, to one that is", () => {
    expect(follows(empty)).toBe(true);
    expect(follows(empty, [PC, MAC])).toBe(false);
    expect(follows(empty, [])).toBe(false);
  });

  it("moves an untouched draft to the picked project between connected machines, once", () => {
    expect(follows(empty, [PC, MAC], true)).toBe(true);
    const there = { ...stamp, environmentId: MAC, projectId: ProjectId.make("app") };
    expect(follows({ ...empty, project: there }, [PC, MAC], true)).toBe(false);
    expect(follows({ ...empty, text: "Fix the build" }, [PC, MAC], true)).toBe(false);
    expect(follows({ ...empty, project: { ...stamp, picked: true } }, [PC, MAC], true)).toBe(false);
  });

  it("never moves words or anything the person chose", () => {
    expect(follows({ ...empty, text: "Fix the build" })).toBe(false);
    expect(follows({ ...empty, project: { ...stamp, picked: true } })).toBe(false);
    expect(
      follows({
        ...empty,
        workspaceSelection: { mode: "worktree", branch: "release", worktreePath: null },
      }),
    ).toBe(false);
  });
});

describe("draftProjectLabel", () => {
  it("names a project by its group", () => {
    const site = project({ environmentId: MAC, id: "site", title: "site-folder" });
    expect(draftProjectLabel([scope("site", [site], { title: "Site" })], site)).toBe("Site");
    expect(draftProjectLabel([], site)).toBe("site-folder");
  });
});

describe("buildDraftProjectMenuActions", () => {
  const app = project({ environmentId: MAC, id: "app", title: "App" });
  const site = project({ environmentId: MAC, id: "site", title: "Site" });
  const sitePc = project({ environmentId: PC, id: "site-pc", title: "Site" });
  const input = {
    selectedProject: app,
    projectLabel: "App",
    machineLabels: new Map([
      [MAC, "Mac"],
      [PC, "PC"],
    ]),
    workspaceMode: "local" as const,
    canChooseWorkspace: true,
    disabled: false,
  };
  const rows = (actions: MenuAction[]) => actions[0]!.subactions!;

  it("lists one machine's projects flat, the current one checked", () => {
    const [projectRow, workspaceRow] = rows(
      buildDraftProjectMenuActions(
        { ...input, scopes: [scope("Site", [site]), scope("App", [app])] },
        english,
      ),
    );
    expect(projectRow).toMatchObject({ title: "Project", subtitle: "App", image: "folder" });
    expect(projectRow!.subactions!.map((action) => [action.id, action.state])).toEqual([
      ["project:mac:site", "off"],
      ["project:mac:app", "on"],
    ]);
    expect(workspaceRow).toMatchObject({
      title: "Workspace",
      subtitle: "Local",
      image: "arrow.triangle.branch",
    });
    expect(workspaceRow!.subactions!.map((action) => [action.id, action.state])).toEqual([
      ["workspace:local", "on"],
      ["workspace:worktree", "off"],
    ]);
  });

  it("groups projects by machine when there are several", () => {
    const [projectRow] = rows(
      buildDraftProjectMenuActions(
        { ...input, scopes: [scope("Site", [site, sitePc]), scope("App", [app])] },
        english,
      ),
    );
    expect(projectRow!.subactions!.map((action) => [action.title, action.state])).toEqual([
      ["Mac", "on"],
      ["PC", "off"],
    ]);
    expect(projectRow!.subactions![1]!.subactions!.map((action) => action.id)).toEqual([
      "project:pc:site-pc",
    ]);
  });

  it("names each project once per machine, by its group, opening its root", () => {
    const repository = { canonicalKey: "github.com/acme/app", name: "app" };
    const root = {
      ...project({ environmentId: MAC, id: "root", title: "App", workspaceRoot: "/code/app" }),
      repositoryIdentity: { ...repository, rootPath: "/code/app" },
    } as unknown as EnvironmentProject;
    const server = {
      ...project({ environmentId: MAC, id: "server", workspaceRoot: "/wt/app/apps/server" }),
      repositoryIdentity: { ...repository, rootPath: "/wt/app" },
    } as unknown as EnvironmentProject;
    const menu = (selectedProject: EnvironmentProject) =>
      rows(
        buildDraftProjectMenuActions(
          {
            ...input,
            selectedProject,
            scopes: [scope("Site", [site]), scope("App", [server, root])],
          },
          english,
        ),
      )[0]!.subactions!.map((action) => [action.title, action.id, action.state]);

    expect(menu(site)).toEqual([
      ["Site", "project:mac:site", "on"],
      ["App", "project:mac:root", "off"],
    ]);
    expect(menu(server)).toEqual([
      ["Site", "project:mac:site", "off"],
      ["App", "project:mac:server", "on"],
    ]);
  });

  it("disables the workspace choice where a project can't have one", () => {
    const [, workspaceRow] = rows(
      buildDraftProjectMenuActions(
        { ...input, scopes: [scope("App", [app])], canChooseWorkspace: false },
        english,
      ),
    );
    expect(workspaceRow!.attributes).toEqual({ disabled: true });
  });
});

describe("parseDraftProjectAction", () => {
  it("reads the draft rows' actions and nothing else", () => {
    expect(parseDraftProjectAction("project:mac:app")).toEqual({
      kind: "project",
      projectKey: "mac:app",
    });
    expect(parseDraftProjectAction("workspace:worktree")).toEqual({
      kind: "workspace",
      mode: "worktree",
    });
    expect(parseDraftProjectAction("machine:mac")).toBeNull();
    expect(parseDraftProjectAction("model:x")).toBeNull();
    expect(parseDraftProjectAction("project")).toBeNull();
  });
});

describe("draftShareImportTarget", () => {
  const project = { environmentId: EnvironmentId.make("mac"), id: ProjectId.make("app") };
  const share = {
    schemaVersion: 1,
    id: "share-photo",
    createdAt: "2026-12-23T10:00:00.000Z",
    text: "",
    attachments: [],
    warnings: [],
  } as const;
  const target = (next: Parameters<typeof draftShareImportTarget>[0]["share"]) =>
    draftShareImportTarget({
      share: next,
      flowKey: "home",
      draftKey: "draft",
      project,
      serverConfig: null,
    });

  it("imports the same photo again when it is shared again", () => {
    const again = target({ ...share, createdAt: "2026-12-23T11:00:00.000Z" });
    expect(again?.shareId).toBe(share.id);
    expect(again).not.toEqual(target(share));
  });

  it("waits while the share is reserved for another project", () => {
    const destination = { environmentId: "mac", projectId: "app" };
    expect(target({ ...share, destination })).toEqual(target(share));
    expect(target({ ...share, destination: { ...destination, projectId: "site" } })).toBeNull();
  });
});
