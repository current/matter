import { useIsFocused } from "@react-navigation/native";
import { newBotCatalogProject } from "@t3tools/client-runtime/matter/new-bot-models";
import type { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import type {
  MatterBotCreateRequest,
  MatterNewBotModel,
} from "@t3tools/contracts/matterNativeBots";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import type { ServerConfig } from "@t3tools/contracts/server";
import * as Option from "effect/Option";
import { useGT } from "gt-react-native";
import { useLayoutEffect, useMemo, useRef, useState } from "react";

import * as Dialog from "../../../../components/ui/Dialog";
import { isAppActive, useAppActive } from "../../../../lib/appState";
import { useStableCallback } from "../../../../lib/useStableCallback";
import { useProjects } from "../../../../state/entities";
import { appAtomRegistry } from "../../../../state/atom-registry";
import { environmentProjects } from "../../../../state/projects";
import { serverEnvironment } from "../../../../state/server";
import { usePreparedConnection } from "../../../../state/session";
import { currentNewBotHost, matterBotsActions } from "../api/matterBots";
import { useMatterNavigation } from "../navigation/matterRoutes";
import { errorHaptic, successHaptic } from "../ui/haptics";
import { hasMoveConnection, useMoveConnection } from "./botMoveHost";
import { newBotCatalog, newBotOption, resolveNewBotModel } from "./newBotModel.logic";

type View = {
  request: { signal: AbortSignal; allowed: () => boolean };
  review?: MatterNewBotModel | null;
  failed?: boolean;
  writing?: boolean;
};

export function useNewBotModel(
  machine: EnvironmentId,
  label: string | null,
  projectId: ProjectId | null,
  workspace: string | null,
  config: ServerConfig | null,
  locked: boolean,
) {
  const gt = useGT();
  const navigation = useMatterNavigation();
  const connection = useMoveConnection(machine);
  const session = connection?.session;
  const sessionCurrent = useStableCallback(
    (expected: string) =>
      !!connection && connection.session === expected && hasMoveConnection(connection),
  );
  const prepared = Option.getOrNull(usePreparedConnection(machine));
  const focused = useIsFocused();
  const active = useAppActive();
  const online = !!(connection && prepared && label && focused && active);
  const [manual, pick] = useState<ModelSelection | null>(null);
  const [view, setView] = useState<View | null>(null);
  const live = useRef<View | null>(null);
  const [generation, reload] = useState(0);
  const projects = useProjects();
  const catalogProject = newBotCatalogProject(projects, machine, projectId, workspace);
  const catalog = useMemo(
    () => newBotCatalog(config, catalogProject, workspace),
    [config, catalogProject, workspace],
  );
  const model = resolveNewBotModel(catalog, manual, view?.review);

  const publish = useStableCallback((next: View | null) => {
    live.current = next;
    setView(next);
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- retire the machine's HTTP review and its native confirmation on placement or session changes
  useLayoutEffect(() => {
    if (!online || !session || !prepared || !label) {
      publish(null);
      return;
    }
    const controller = new AbortController();
    const { signal } = controller;
    const allowed = () =>
      !signal.aborted &&
      navigation.isFocused() &&
      isAppActive() &&
      sessionCurrent(session) &&
      currentNewBotHost(prepared, label);
    const request = { signal, allowed };
    publish({ request });
    void matterBotsActions.reviewNewBotModel({ environmentId: machine, projectId }, request).then(
      (review) => {
        if (!signal.aborted) publish(allowed() ? { request, review } : { request, failed: true });
      },
      () => {
        if (!signal.aborted) publish({ request, failed: true });
      },
    );
    return () => controller.abort();
  }, [
    machine,
    label,
    projectId,
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- a workspace change or explicit reload invalidates the previous review even with the same project ID
    workspace,
    navigation,
    session,
    sessionCurrent,
    prepared,
    online,
    generation,
    publish,
  ]);

  const current = useStableCallback(
    (expected: View | null, choice: ModelSelection | null) =>
      !!expected &&
      live.current === expected &&
      !expected.writing &&
      choice === manual &&
      !locked &&
      expected.request.allowed(),
  );
  const validPlacement = (created = false) => {
    if (appAtomRegistry.get(serverEnvironment.configValueAtom(machine)) !== config) return false;
    const latest = appAtomRegistry.get(environmentProjects.projectsAtom);
    if (projectId === null) {
      // Creating the first Main can publish a scratch project before its HTTP reply arrives.
      if (created && catalogProject === null) return true;
      return newBotCatalogProject(latest, machine, null, workspace) === catalogProject;
    }
    return latest.some(
      (p) =>
        p.environmentId === machine &&
        p.id === projectId &&
        !p.archivedAt &&
        p.workspaceRoot === workspace,
    );
  };
  function retry() {
    publish(null);
    reload((previous) => previous + 1);
  }
  const select = (selection: ModelSelection | null) => {
    if (!current(view, manual) || !validPlacement()) return;
    if (selection && !newBotOption(catalog, selection)) return;
    pick(selection);
    if (view) publish({ ...view });
  };
  const changePlacement = (next: ProjectId | null, root: string | null, changeHost = false) => {
    if (locked || live.current !== view || live.current?.writing) return false;
    if (
      changeHost ||
      (manual &&
        !newBotOption(
          newBotCatalog(config, newBotCatalogProject(projects, machine, next, root), root),
          manual,
        ))
    )
      pick(null);
    publish(null);
    return true;
  };
  async function save(selection: ModelSelection | null) {
    if (!view?.review || !current(view, manual) || !validPlacement()) return;
    const { request, review } = view;
    const pending = { ...view, writing: true };
    publish(pending);
    const allowed = () => live.current === pending && request.allowed() && validPlacement();
    const updated = await matterBotsActions
      .setNewBotModel(
        { environmentId: machine, projectId, expectedRevision: review.revision, selection },
        { signal: request.signal, allowed },
      )
      .catch(() => null);
    if (live.current !== pending || request.signal.aborted) return;
    if (!updated || !allowed()) {
      retry();
      errorHaptic();
      Dialog.alert(
        gt`Couldn’t Confirm Default`,
        gt`Check the refreshed default before trying again.`,
      );
      return;
    }
    if (selection) pick(null);
    publish({ request, review: updated });
    successHaptic();
  }
  function confirm(selection: ModelSelection | null, description: string) {
    if (!view?.review || !label || !current(view, manual)) return;
    Dialog.confirm({
      title: selection ? gt`Set Default for New Bots?` : gt`Clear Default for New Bots?`,
      message: selection
        ? gt`Use ${{ description }} for new bots on ${{ machine: label }}? Existing bots and chats stay unchanged.`
        : gt`Stop using ${{ description }} as the default for new bots on ${{ machine: label }}? Existing bots and chats stay unchanged.`,
      confirmText: selection ? gt`Set Default` : gt`Clear Default`,
      onConfirm: () => void save(selection),
    });
  }
  return {
    ...catalog,
    ...model,
    manual,
    // Each placement/session read and each explicit pick owns its own native Add callback.
    binding: view,
    review: view?.review,
    failed: view?.failed,
    online,
    writing: !!view?.writing,
    ready: online && view?.review !== undefined && model.available && !view.writing,
    select,
    changePlacement,
    confirm,
    retry: () => {
      if (live.current === view) retry();
    },
    current: () => !!view && live.current === view && view.request.allowed(),
    create: async (input: MatterBotCreateRequest) => {
      if (!view || view.review === undefined || !current(view, manual) || !validPlacement())
        throw new Error("New bot placement changed");
      return matterBotsActions.create(
        machine,
        input,
        {
          signal: view.request.signal,
          allowed: (phase) =>
            live.current === view && view.request.allowed() && validPlacement(phase === "receipt"),
        },
        model.expectedRevision,
      );
    },
  };
}
