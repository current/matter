import type { MatterThreadRecapResponse, ScopedThreadRef, ThreadId } from "@t3tools/contracts";
import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import {
  loadMatterThreadRecap,
  type MatterRecapProblem,
  type MatterRecapView,
  matterRecapMarkdown,
  matterRecapProblem,
  matterRecapProblemIsFinal,
} from "@t3tools/client-runtime/matter/thread-recap";
import * as Schema from "effect/Schema";
import { useGT } from "gt-react";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";

import {
  MatterApiError,
  type MatterApiConfig,
  matterApiRequest,
  useMatterApiConfig,
} from "../../addons/matterApi";
import { useCopyToClipboard } from "../../hooks/useCopyToClipboard";
import { useQuietThreadShell } from "../../state/entities";
import { formatRelativeTimeLabel } from "../../timestampFormat";
import { useEnvironments } from "../../state/environments";
import { useComputerReach } from "../matter/ComputerUnavailable";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { Skeleton } from "../ui/skeleton";

let openRef: ScopedThreadRef | null = null;
// Chats the shell doesn't hold (cloud chats) pass their title in.
let openTitle: string | null = null;
const listeners = new Set<() => void>();
const emit = () => {
  for (const listener of listeners) listener();
};

/** Opens the recap dialog for a thread; opening it is the request that makes a recap. */
export function openMatterThreadRecap(ref: ScopedThreadRef, title: string | null = null): void {
  openRef = ref;
  openTitle = title;
  emit();
}

function closeMatterThreadRecap(): void {
  openRef = null;
  emit();
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

/** Mounted once beside the chat routes, like the Claude Cloud dialog. */
export function MatterThreadRecapHost() {
  const ref = useSyncExternalStore(
    subscribe,
    () => openRef,
    () => null,
  );
  if (ref === null) return null;
  return <MatterThreadRecapDialog key={scopedThreadKey(ref)} threadRef={ref} title={openTitle} />;
}

type RecapView = MatterRecapView;

const isMatterApiError = Schema.is(MatterApiError);

/** Placeholder line widths (%) shaped like a typical recap, so the dialog keeps its size. */
const RECAP_SKELETON: ReadonlyArray<ReadonlyArray<number>> = [
  [100, 65],
  [96, 40, 92, 55, 98, 35, 90, 50],
  [100, 94, 40],
  [100, 60],
];

const toProblem = (error: unknown): MatterRecapProblem =>
  isMatterApiError(error)
    ? matterRecapProblem(error)
    : // A server without the route can answer with the app's HTML page.
      error instanceof SyntaxError
      ? "unsupported"
      : matterRecapProblem({});

/** Shows the cached recap if it is current, else asks the server to make one. */
function loadRecap(
  config: MatterApiConfig,
  threadId: ThreadId,
  signal: AbortSignal,
  setView: (view: RecapView) => void,
): Promise<void> {
  return loadMatterThreadRecap({
    read: () =>
      matterApiRequest<MatterThreadRecapResponse>(
        config,
        `/api/mattr/thread-recap?threadId=${encodeURIComponent(threadId)}`,
        { signal },
      ),
    make: () =>
      matterApiRequest<MatterThreadRecapResponse>(config, "/api/mattr/thread-recap", {
        method: "POST",
        body: { threadId },
        signal,
      }),
    toProblem,
    signal,
    onView: setView,
  });
}

function MatterThreadRecapDialog(props: {
  readonly threadRef: ScopedThreadRef;
  readonly title: string | null;
}) {
  const gt = useGT();
  const config = useMatterApiConfig(props.threadRef.environmentId);
  const shell = useQuietThreadShell(props.threadRef);
  const thread = shell ?? (props.title === null ? null : { title: props.title });
  const [loadedView, setView] = useState<RecapView>({ phase: "loading", stale: null });
  const { copyToClipboard, isCopied } = useCopyToClipboard();
  const threadId = props.threadRef.threadId;
  const { environments } = useEnvironments();
  const reach = useComputerReach(
    environments.find((entry) => entry.environmentId === props.threadRef.environmentId) ?? null,
  );
  // A recap already read stays up; one still loading can't arrive while the computer is away.
  const view: RecapView =
    config === null && reach !== "connecting" && loadedView.phase === "loading"
      ? { phase: "error", problem: "offline", stale: loadedView.stale }
      : loadedView;
  // The request in flight, so closing the dialog or retrying drops a late answer.
  const requestRef = useRef<AbortController | null>(null);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads the recap from the thread's server while the dialog is open
  useEffect(() => {
    if (config === null) return;
    const controller = new AbortController();
    requestRef.current = controller;
    void loadRecap(config, threadId, controller.signal, setView);
    return () => requestRef.current?.abort();
  }, [config, threadId]);

  const labels = {
    goal: gt`Goal`,
    done: gt`Done so far`,
    state: gt`Where it stands`,
    next: gt`Next`,
  };
  const shown =
    view.phase === "ready" ? view.recap : view.phase === "loading" ? view.stale : view.stale;
  const isEmptyState = view.phase === "error" && matterRecapProblemIsFinal(view.problem);
  const problemText: Record<MatterRecapProblem, string> = {
    not_found: gt`This thread no longer exists.`,
    nothing_to_recap: gt`Nothing to recap yet: the agent hasn't replied.`,
    no_account: gt`No account can make a recap right now. Recaps use a signed-in Claude or Codex account that isn't excluded.`,
    failed: gt`Couldn't make a recap. Try again.`,
    unsupported: gt`The server this thread runs on can't make recaps.`,
    offline: gt`Couldn't reach the server this thread runs on.`,
  };
  const status =
    view.phase === "loading"
      ? view.stale === null
        ? gt`Reading the thread…`
        : gt`Updating with the newest messages…`
      : view.phase === "ready"
        ? gt`Updated ${{ age: formatRelativeTimeLabel(view.recap.generatedAt) }}`
        : null;

  return (
    <Dialog open onOpenChange={(open) => !open && closeMatterThreadRecap()}>
      <DialogPopup className="max-w-lg" data-matter-thread-recap="">
        <DialogHeader>
          <DialogTitle>{thread?.title ?? gt`Recap`}</DialogTitle>
          {thread === null ? null : <DialogDescription>{gt`Recap`}</DialogDescription>}
        </DialogHeader>
        <DialogPanel>
          {view.phase === "error" ? (
            isEmptyState ? (
              <p className="text-muted-foreground text-sm">{problemText[view.problem]}</p>
            ) : (
              <p className="mb-3 text-destructive-foreground text-sm" role="alert">
                {problemText[view.problem]}
              </p>
            )
          ) : null}
          {shown !== null ? (
            <div
              className={view.phase === "ready" ? "space-y-4" : "space-y-4 opacity-60"}
              aria-busy={view.phase === "loading"}
            >
              <RecapSection label={labels.goal}>
                <p>{shown.goal}</p>
              </RecapSection>
              {shown.done.length > 0 ? (
                <RecapSection label={labels.done}>
                  <ul className="list-disc space-y-1 ps-4 marker:text-muted-foreground/60">
                    {shown.done.map((point) => (
                      <li key={point}>{point}</li>
                    ))}
                  </ul>
                </RecapSection>
              ) : null}
              <RecapSection label={labels.state}>
                <p>{shown.state}</p>
              </RecapSection>
              {shown.next !== null ? (
                <RecapSection label={labels.next}>
                  <p>{shown.next}</p>
                </RecapSection>
              ) : null}
            </div>
          ) : view.phase === "loading" ? (
            <div className="space-y-4" aria-busy>
              {RECAP_SKELETON.map((lines, section) => (
                // oxlint-disable-next-line react/no-array-index-key -- a fixed placeholder layout
                <div key={section} className="space-y-2">
                  <Skeleton className="h-3 w-20" />
                  {lines.map((width, line) => (
                    <Skeleton
                      // oxlint-disable-next-line react/no-array-index-key -- a fixed placeholder layout
                      key={line}
                      className={section === 1 ? "ms-4 h-4" : "h-4"}
                      style={{ width: section === 1 ? `calc(${width}% - 1rem)` : `${width}%` }}
                    />
                  ))}
                </div>
              ))}
            </div>
          ) : null}
        </DialogPanel>
        <DialogFooter className="sm:items-center">
          <span className="me-auto text-muted-foreground text-xs" aria-live="polite">
            {status}
          </span>
          {view.phase === "error" && !isEmptyState ? (
            <Button
              variant="outline"
              size="sm"
              disabled={config === null}
              onClick={() => {
                if (config === null) return;
                requestRef.current?.abort();
                const controller = new AbortController();
                requestRef.current = controller;
                setView({ phase: "loading", stale: view.stale });
                void loadRecap(config, threadId, controller.signal, setView);
              }}
            >
              {gt`Try again`}
            </Button>
          ) : null}
          {view.phase === "ready" ? (
            <Button
              variant="outline"
              size="sm"
              onClick={() =>
                copyToClipboard(
                  matterRecapMarkdown(thread?.title ?? null, view.recap, labels),
                  undefined,
                )
              }
            >
              {isCopied ? gt`Copied!` : gt`Copy as Markdown`}
            </Button>
          ) : null}
          {view.phase === "ready" ? (
            <Button size="sm" onClick={closeMatterThreadRecap}>
              {gt`Done`}
            </Button>
          ) : (
            <Button variant="ghost" size="sm" onClick={closeMatterThreadRecap}>
              {gt`Close`}
            </Button>
          )}
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}

function RecapSection(props: { readonly label: string; readonly children: React.ReactNode }) {
  return (
    <section className="space-y-1">
      <h3 className="font-medium text-muted-foreground text-xs">{props.label}</h3>
      <div className="text-foreground text-sm leading-relaxed">{props.children}</div>
    </section>
  );
}
