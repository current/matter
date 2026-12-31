import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import type { ServerConfig } from "@t3tools/contracts/server";
import { useEffect } from "react";

import { incomingShareImports, useIncomingShare } from "../../../sharing/IncomingShareProvider";
import {
  idleShareImportPhaseAtom,
  type ShareImportPhase,
} from "../../../threads/incomingShareImport";
import { draftShareImportTarget, shareIsReservedFor } from "./draftComposerLogic";

const HOLDS_DRAFT: ReadonlySet<ShareImportPhase> = new Set([
  "reserving",
  "attaching",
  "consuming",
  "failed",
  "cancelling",
]);

/** Moves what was shared to Matter into New Chat's draft; true while the draft must hold still. */
export function useDraftShareImport(input: {
  readonly flowKey: string;
  readonly draftKey: string | null;
  readonly project: EnvironmentProject | null;
  readonly serverConfig: ServerConfig | null;
  readonly submitting: boolean;
}): boolean {
  const { flowKey, draftKey, project, serverConfig, submitting } = input;
  const { pendingShare, releaseShareReservation } = useIncomingShare();
  const target = submitting
    ? null
    : draftShareImportTarget({ share: pendingShare, flowKey, draftKey, project, serverConfig });
  const phase = useAtomValue(
    target === null ? idleShareImportPhaseAtom : incomingShareImports.phaseAtom(target),
  );
  const running = useAtomValue(incomingShareImports.inFlightAtom(flowKey));

  const strayed =
    pendingShare?.destination &&
    project !== null &&
    !running &&
    !shareIsReservedFor(pendingShare, project)
      ? pendingShare
      : null;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the stored inbox outlives the app: an import cut off by a quit stays reserved for the project it was going to, which may not be this draft's
  useEffect(() => {
    if (strayed?.destination) {
      releaseShareReservation(strayed.id, strayed.destination).catch((error: unknown) => {
        console.warn("[incoming-share] could not release a stray reservation", error);
      });
    }
  }, [strayed, releaseShareReservation]);

  return running || HOLDS_DRAFT.has(phase);
}
