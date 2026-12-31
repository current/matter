import { type T3ImportOffer, t3ImportOffer } from "@t3tools/client-runtime/matter/t3-import";
import { AuthOrchestrationOperateScope, AuthSettingsWriteScope } from "@t3tools/contracts/auth";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import {
  MATTER_T3_IMPORT_PATH,
  MatterT3ImportResult,
  MatterT3ImportStatus,
  T3_CODE_NAME,
} from "@t3tools/contracts/matterT3Import";
import * as Schema from "effect/Schema";
import { part, plural, T, useGT } from "gt-react";
import { ArrowRightLeftIcon } from "lucide-react";
import { useEffect, useState } from "react";

import { type MatterApiConfig, matterApiRequest, useMatterApiConfig } from "../../addons/matterApi";
import { useEnvironmentScope } from "../../state/session";
import { SettingsRow, SettingsSection } from "../settings/settingsLayout";
import { Button } from "../ui/button";
import { RowIcon } from "./WelcomeAgentSetup";
import { WelcomeSection } from "./WelcomePage";

const decodeStatus = Schema.decodeUnknownSync(MatterT3ImportStatus);
const decodeResult = Schema.decodeUnknownSync(MatterT3ImportResult);

type Phase =
  | { readonly kind: "offer"; readonly offer: T3ImportOffer; readonly failed: boolean }
  | { readonly kind: "importing" }
  | { readonly kind: "done"; readonly result: MatterT3ImportResult };

/** Null when the computer has nothing to offer, or has no such route. */
const readOffer = (config: MatterApiConfig, signal?: AbortSignal) =>
  matterApiRequest<unknown>(config, MATTER_T3_IMPORT_PATH, signal ? { signal } : {})
    .then((body) => t3ImportOffer(decodeStatus(body)))
    .catch(() => null);

const showOffer =
  (offer: T3ImportOffer | null) =>
  (phase: Phase | null): Phase | null => {
    if (phase !== null && phase.kind !== "offer") return phase;
    return offer && { kind: "offer", offer, failed: phase?.failed ?? false };
  };

const doneKey = (environmentId: EnvironmentId) => `mattr:t3-import-done:${environmentId}`;

/** The import this tab reloaded after, so the page can still say how it went. */
function readDone(environmentId: EnvironmentId): Phase | null {
  try {
    const saved = window.sessionStorage.getItem(doneKey(environmentId));
    return saved === null ? null : { kind: "done", result: decodeResult(JSON.parse(saved)) };
  } catch {
    return null;
  }
}

/** What the computer says about T3 Code's data on it, and the one copy it can make. */
export function useT3Import(environmentId: EnvironmentId) {
  const canOperate = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const canWriteSettings = useEnvironmentScope(environmentId, AuthSettingsWriteScope);
  const environmentConfig = useMatterApiConfig(environmentId);
  const config = canOperate && canWriteSettings ? environmentConfig : null;
  const [phase, setPhase] = useState<Phase | null>(() => readDone(environmentId));

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- asks the server what it found on its disk
  useEffect(() => {
    if (config === null) return;
    const controller = new AbortController();
    void readOffer(config, controller.signal).then((offer) => {
      if (!controller.signal.aborted) setPhase(showOffer(offer));
    });
    return () => controller.abort();
  }, [config]);

  return {
    phase,
    checkAgain: async () => {
      if (config !== null) setPhase(showOffer(await readOffer(config)));
    },
    start: async () => {
      if (config === null || phase?.kind !== "offer") return;
      setPhase({ kind: "importing" });
      try {
        const body = await matterApiRequest<unknown>(config, MATTER_T3_IMPORT_PATH, {
          method: "POST",
        });
        const result = decodeResult(body);
        window.sessionStorage.setItem(doneKey(environmentId), JSON.stringify(result));
        // The copy goes past the live update stream, so the page reads the chats again.
        window.location.reload();
      } catch {
        // It may have been refused for something that changed since, such as a chat now running.
        const offer = (await readOffer(config)) ?? phase.offer;
        setPhase({ kind: "offer", offer, failed: true });
      }
    },
  };
}

export type T3Import = ReturnType<typeof useT3Import>;

export function T3ImportDescription({ phase }: { readonly phase: Phase }) {
  const gt = useGT();
  const app = T3_CODE_NAME;
  if (phase.kind === "importing") {
    return gt`Copying. A long history can take a few minutes.`;
  }
  if (phase.kind === "done") {
    return (
      <span role="status">
        {phase.result.settingsCopied
          ? gt`Your projects, chats, settings and shortcuts are here. Saved keys, MCP servers and schedules stay in ${{ app }}, so add those again in Settings.`
          : gt`Your projects and chats are here. Your ${{ app }} settings could not be read, so set those up again in Settings.`}
      </span>
    );
  }
  const { offer } = phase;
  if (phase.failed && offer.kind === "ready") {
    return (
      <span role="alert" className="text-destructive-foreground">
        {gt`Nothing was copied. Try again.`}
      </span>
    );
  }
  if (offer.kind === "ready") {
    return gt`Copies your projects, chats, settings and shortcuts to Matter. ${{ app }} keeps everything it has.`;
  }
  if (offer.kind === "too-late") {
    return gt`This works only before your first project or chat in Matter.`;
  }
  switch (offer.reason) {
    case "running":
      return gt`A chat is still running in ${{ app }}. Let it finish or stop it there, then check again.`;
    case "open-t3":
      return gt`Update ${{ app }} and open it once so it can finish updating its chats, then check again.`;
    case "update-matter":
      return gt`Your ${{ app }} is newer than this version of Matter. Update Matter, then check again.`;
    case "unreadable":
      return gt`Matter can't read the ${{ app }} data on this machine.`;
  }
}

export function useT3ImportTitle(phase: Phase | null) {
  const gt = useGT();
  const app = T3_CODE_NAME;
  if (phase?.kind === "done") return gt`Imported from ${{ app }}`;
  if (phase?.kind !== "offer" || phase.offer.kind !== "ready") return gt`Import from ${{ app }}`;
  const { chatCount, projectCount } = phase.offer;
  return chatCount > 0
    ? gt`${plural({ count: chatCount }, { one: part`${{ count: chatCount }} chat`, other: part`${{ count: chatCount }} chats` })} in ${{ app }}`
    : gt`${plural({ count: projectCount }, { one: part`${{ count: projectCount }} project`, other: part`${{ count: projectCount }} projects` })} in ${{ app }}`;
}

export function T3ImportButton({ phase, start, checkAgain }: T3Import) {
  if (phase === null || phase.kind === "done") return null;
  if (phase.kind === "offer" && phase.offer.kind === "too-late") return null;
  if (phase.kind === "offer" && phase.offer.kind === "wait") {
    return (
      <Button size="sm" variant="outline" onClick={() => void checkAgain()}>
        <T>Check again</T>
      </Button>
    );
  }
  return (
    <Button
      size="sm"
      variant="outline"
      disabled={phase.kind === "importing"}
      onClick={() => void start()}
    >
      {phase.kind === "importing" ? (
        <T>Importing…</T>
      ) : (
        <T context="verb, copies data from another app">Import</T>
      )}
    </Button>
  );
}

/** The welcome page's row, shown only on a computer that has T3 Code's data. */
export function MatterT3ImportWelcome({
  environmentId,
}: {
  readonly environmentId: EnvironmentId;
}) {
  const gt = useGT();
  const t3Import = useT3Import(environmentId);
  const title = useT3ImportTitle(t3Import.phase);
  const { phase } = t3Import;
  if (phase === null || (phase.kind === "offer" && phase.offer.kind === "too-late")) return null;
  return (
    <WelcomeSection title={gt`Switching`}>
      <div className="flex min-h-10 items-center gap-3 py-1" data-matter-t3-import="">
        <RowIcon>
          <ArrowRightLeftIcon className="size-4" />
        </RowIcon>
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-medium text-foreground">{title}</span>
          <span className="block text-xs leading-relaxed text-muted-foreground">
            <T3ImportDescription phase={phase} />
          </span>
        </span>
        <T3ImportButton {...t3Import} />
      </div>
    </WelcomeSection>
  );
}

/** Settings → Projects, for whoever skipped the welcome page or wonders where the import went. */
export function MatterT3ImportSettings({
  environmentId,
}: {
  readonly environmentId: EnvironmentId;
}) {
  const t3Import = useT3Import(environmentId);
  const title = useT3ImportTitle(t3Import.phase);
  if (t3Import.phase === null) return null;
  return (
    <SettingsSection title={title} hideTitle>
      <SettingsRow
        title={title}
        description={<T3ImportDescription phase={t3Import.phase} />}
        control={<T3ImportButton {...t3Import} />}
      />
    </SettingsSection>
  );
}
