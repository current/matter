import { RegistryContext, useAtomValue } from "@effect/atom-react";
import {
  AuthOrchestrationOperateScope,
  type MatterBotArtifact,
  type MatterBotArtifactDetail,
} from "@t3tools/contracts";
import type { ArtifactReview } from "@t3tools/shared/matterArtifactComparison";
import { useLocation, useMatch, useRouter } from "@tanstack/react-router";
import { Atom } from "effect/reactivity";
import { T, useGT } from "gt-react";
import { useContext, useLayoutEffect, useRef, useState, type RefObject } from "react";

import { matterApiConfigFor, type MatterApiConfig } from "../../../addons/matterApi";
import { useDeadlinePassed } from "../../../hooks/useDeadline";
import { useClientSettings } from "../../../hooks/useSettings";
import { useStableCallback } from "../../../hooks/useStableCallback";
import { getDocumentActivity, subscribeDocumentActivity } from "../../../lib/documentActivity";
import { useOwnerWindow } from "../../../lib/ownerWindow";
import { readPrimaryEnvironmentId, usePrimaryEnvironmentId } from "../../../state/environments";
import { environmentSession, sessionHasScope } from "../../../state/session";
import { formatDateTimeTimestamp } from "../../../timestampFormat";
import { Button } from "../../ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../../ui/dialog";
import { Spinner } from "../../ui/spinner";
import { ArtifactChanges } from "./MatterArtifactComparison";
import type { ArtifactEdit } from "./matterArtifactDraft";
import {
  artifactErrorCode,
  isArtifactDetail,
  matterBotArtifactsApi,
  readArtifactRecovery,
  saveReviewedArtifact,
} from "./matterBotArtifactsApi";
import { isMatterBotConflict } from "./matterBotsApi";
import { botDayHost, currentBotDayHost } from "./useBotDayHosts";

const noHost = Atom.make(null);

interface RecoveryProps {
  config: MatterApiConfig;
  botId: string;
  id: string | null;
  version: number | null;
  visible: boolean;
  editor: RefObject<HTMLElement | null>;
  canEdit: boolean;
  canReview: boolean;
  draft: ArtifactEdit | null;
  current: MatterBotArtifactDetail | null;
  listed: MatterBotArtifact | undefined;
  discard: () => Promise<boolean>;
  onAdopt: (artifact: MatterBotArtifactDetail) => void;
  onError: (error: unknown, protectedCopy?: boolean) => void;
}

type Stage =
  | "load"
  | "compare"
  | { review: ArtifactReview; controller: AbortController; saving: boolean };

export function useArtifactRecovery({
  config,
  botId,
  id,
  version,
  visible,
  editor,
  canEdit,
  canReview,
  draft,
  current,
  listed,
  discard,
  onAdopt,
  onError,
}: RecoveryProps) {
  const gt = useGT();
  const view = useOwnerWindow();
  const router = useRouter();
  const href = useLocation({ select: (location) => location.href });
  const registry = useContext(RegistryContext);
  const primary = usePrimaryEnvironmentId();
  const route = useMatch({
    from: "/_chat/bots/matter/$botId",
    shouldThrow: false,
    select: ({ params, search }) =>
      params.botId === botId &&
      !search.invalidHost &&
      (search.tab === undefined || search.tab === "files") &&
      (search.topic === undefined || search.topic.startsWith("matter-topic-"))
        ? search
        : null,
  });
  const environmentId = route ? (route.environmentId ?? primary) : null;
  const host = useAtomValue(environmentId ? botDayHost(environmentId) : noHost);
  const expired = useDeadlinePassed(host?.expiresAt ?? null);
  const [stage, setStage] = useState<Stage | null>(null);
  const active = useRef<AbortController | null>(null);
  const [reviewed, setReviewed] = useState<MatterBotArtifact | null>(null);
  const previous = reviewed?.id === id && reviewed.botId === botId ? reviewed : null;
  const minimum = Math.max(
    1,
    draft?.base?.version ?? 0,
    current?.version ?? 0,
    listed?.version ?? 0,
    previous?.version ?? 0,
  );
  const access =
    (previous?.botAccessVersion ?? -1) > (current?.botAccessVersion ?? -1) ? previous : current;
  const policy =
    (listed?.botAccessVersion ?? -1) > (access?.botAccessVersion ?? -1) ? listed : access;
  const canCompare = !!(
    canReview &&
    draft?.base?.id === id &&
    host &&
    !expired &&
    matterApiConfigFor(host.prepared) === config
  );
  const pending = stage !== null;
  const close = useStableCallback(() => {
    active.current?.abort();
    active.current = null;
    setStage(null);
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- retire pending reads and confirmations when the editor, route or connection changes
  useLayoutEffect(() => {
    if (!pending) return;
    const cancel = () => {
      if (active.current) close();
    };
    const unsubscribe = router.history.subscribe(cancel);
    const stop = subscribeDocumentActivity(cancel, view);
    return () => {
      unsubscribe();
      stop();
      cancel();
    };
  }, [
    pending,
    close,
    router,
    view,
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- changes to the target, access or draft invalidate an in-flight review
    href,
    host,
    expired,
    visible,
    config.baseUrl,
    config.headers,
    botId,
    id,
    version,
    draft,
    canEdit,
    canReview,
    current?.version,
    current?.botAccessVersion,
    current?.botReadOnly,
    listed?.version,
    listed?.botAccessVersion,
    listed?.botReadOnly,
  ]);

  const allowed = (controller: AbortController, compare: boolean) => {
    const activity = getDocumentActivity(view);
    if (
      active.current !== controller ||
      !visible ||
      !editor.current?.checkVisibility() ||
      !activity.focused ||
      !activity.visible ||
      router.state.location.href !== href
    )
      return false;
    if (!route) return !compare && route !== null;
    return (
      !!host &&
      (route.environmentId ?? readPrimaryEnvironmentId()) === host.environmentId &&
      currentBotDayHost(registry, host) &&
      matterApiConfigFor(host.prepared) === config &&
      (!compare ||
        (canCompare &&
          sessionHasScope(
            registry.get(environmentSession.sessionStateAtom(host.environmentId)),
            AuthOrchestrationOperateScope,
          )))
    );
  };
  const readLatest = async (action: "load" | "compare" | { copyTitle: string }) => {
    const writing = action !== "load";
    if (!id || active.current || stage || (writing && !canCompare)) return;
    const controller = new AbortController();
    active.current = controller;
    if (!allowed(controller, writing)) return close();
    setStage(action === "compare" ? "compare" : "load");
    const valid = () => {
      if (allowed(controller, writing)) return true;
      if (active.current === controller) close();
      return false;
    };
    try {
      if (action === "load" && !(await discard())) {
        if (valid()) close();
        return;
      }
      if (!valid()) return;
      const review = await readArtifactRecovery(
        config,
        {
          ...policy,
          id,
          botId,
          kind: draft?.kind ?? current?.kind ?? listed?.kind,
          version: minimum,
          createdAt: current?.createdAt ?? listed?.createdAt,
        },
        action === "compare" ? draft : null,
        controller.signal,
      );
      if (!valid()) return;
      if (review === "invalid") {
        onError(gt`Couldn’t verify the latest version. Try again.`);
      } else if (review === "unsupported") {
        onError(gt`Update Matter on the bot’s computer to save your draft as a new version.`);
      } else if ("loaded" in review) {
        if (typeof action === "object" && draft) {
          const source = review.loaded;
          setReviewed(source);
          const protect = !!(source.botReadOnly || policy?.botReadOnly || draft.base?.botReadOnly);
          try {
            const copy = await matterBotArtifactsApi.create(
              config,
              botId,
              {
                title: action.copyTitle,
                kind: draft.kind,
                content: draft.content,
                ...(protect ? { botReadOnly: true } : {}),
              },
              controller.signal,
            );
            if (!valid()) return;
            if (
              !isArtifactDetail(copy) ||
              copy.id === id ||
              copy.botId !== botId ||
              copy.version !== 1 ||
              copy.kind !== draft.kind ||
              copy.title !== action.copyTitle ||
              copy.content !== draft.content
            )
              throw new Error("Invalid artifact copy");
            onAdopt(copy);
          } catch (cause) {
            if (!valid()) return;
            onError(
              artifactErrorCode(cause) === "limit"
                ? cause
                : gt`Couldn’t confirm the copy. Check the library before trying again.`,
              protect,
            );
          }
        } else onAdopt(review.loaded);
      } else {
        setReviewed(review.latest);
        setStage({ review, controller, saving: false });
        return;
      }
    } catch (cause) {
      if (!valid()) return;
      onError(
        artifactErrorCode(cause) === "not_found"
          ? cause
          : gt`Couldn’t load the latest version. Try again.`,
      );
    }
    close();
  };
  const confirm = async (review: ArtifactReview) => {
    if (
      !stage ||
      typeof stage === "string" ||
      stage.review !== review ||
      stage.saving ||
      stage.controller !== active.current
    )
      return;
    const controller = new AbortController();
    active.current.abort();
    active.current = controller;
    const valid = () => allowed(controller, true);
    if (!valid()) return close();
    setStage({ review, controller, saving: true });
    try {
      const result = await saveReviewedArtifact(config, review, controller.signal, valid);
      if (active.current !== controller) return;
      if (!valid()) return close();
      if (result) onAdopt(result);
    } catch (cause) {
      if (active.current !== controller) return;
      if (!valid()) return close();
      onError(
        isMatterBotConflict(cause)
          ? gt`The file or bot access changed again. Compare before saving.`
          : artifactErrorCode(cause) === "limit" || artifactErrorCode(cause) === "not_found"
            ? cause
            : gt`Couldn’t confirm the save. Compare again to check the latest version.`,
      );
    }
    close();
  };
  return {
    pending,
    policy,
    reloadLatest: () => readLatest("load"),
    compare: canCompare ? () => readLatest("compare") : null,
    copy: canCompare ? (copyTitle: string) => readLatest({ copyTitle }) : null,
    dialog:
      stage && stage !== "load" && canCompare ? (
        <ConflictDialog stage={stage} close={close} confirm={confirm} />
      ) : null,
  };
}

function ConflictDialog({
  stage,
  close,
  confirm,
}: {
  stage: Exclude<Stage, "load">;
  close: () => void;
  confirm: (review: ArtifactReview) => Promise<void>;
}) {
  const gt = useGT();
  const timestampFormat = useClientSettings((settings) => settings.timestampFormat);
  const cancel = useRef<HTMLButtonElement>(null);
  const review = stage === "compare" ? null : stage.review;
  const saving = stage !== "compare" && stage.saving;
  const latest = review?.latest;
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !saving) close();
      }}
    >
      <DialogPopup className="max-w-2xl" initialFocus={cancel} showCloseButton={false}>
        <DialogHeader>
          <DialogTitle>
            {latest ? gt`Version ${{ version: latest.version }} → Your draft` : gt`Compare latest`}
          </DialogTitle>
          {latest ? (
            <DialogDescription>
              <bdi className="wrap-anywhere">{latest.title}</bdi> ·{" "}
              <time dateTime={latest.updatedAt}>
                {formatDateTimeTimestamp(latest.updatedAt, timestampFormat)}
              </time>
            </DialogDescription>
          ) : null}
        </DialogHeader>
        <DialogPanel>
          {review && latest ? (
            <div className="min-w-0 space-y-4 text-sm select-text">
              <p>
                {latest.botReadOnly ? gt`Protected from bot edits.` : gt`Bot edits are allowed.`}
              </p>
              {!review.identical ? (
                <p>
                  <T>
                    Saving keeps both versions in history. Links that follow edits will show your
                    entire draft.
                  </T>
                </p>
              ) : null}
              <ArtifactChanges before={latest} after={review.draft} draft />
            </div>
          ) : (
            <div role="status" className="flex items-center gap-2 text-sm">
              <Spinner />
              <T>Loading the latest version…</T>
            </div>
          )}
        </DialogPanel>
        <DialogFooter>
          <Button ref={cancel} variant="outline" disabled={saving} onClick={close}>
            <T>Keep editing</T>
          </Button>
          {review ? (
            <Button disabled={saving} onClick={() => void confirm(review)}>
              {saving ? <Spinner /> : null}
              {review.identical ? gt`Use saved version` : gt`Save as next version`}
            </Button>
          ) : null}
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
