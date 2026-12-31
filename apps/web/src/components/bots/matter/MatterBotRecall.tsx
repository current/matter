import type {
  MatterBotMemoryOwnerScope,
  MatterBotRecallHit,
} from "@t3tools/contracts/matterNativeBots";
import { parseThreadLinkHref } from "@t3tools/shared/threadLinks";
import { useOpenThreadPage } from "../../workflows/WorkflowThreadPane";
import { useGT, part, plural } from "gt-react";
import { EraserIcon, SearchIcon, XIcon } from "lucide-react";
import { useDebouncedValue } from "../../../state/queries";
import { useRef, useState } from "react";
import type { MatterApiConfig } from "../../../addons/matterApi";
import { requestConfirmDialog } from "../../../confirmDialog";
import { Button } from "../../ui/button";
import { InputGroup, InputGroupAddon, InputGroupInput } from "../../ui/input-group";
import { toastManager } from "../../ui/toast";
import {
  matterBotErrorMessage,
  matterBotsApi,
  useMatterBotsQuery,
  useMatterBotsRevision,
} from "./matterBotsApi";

export function MatterBotRecall({
  config,
  botId,
  onOpenFile,
  confirmDiscard,
  onForget,
}: {
  config: MatterApiConfig;
  botId: string;
  /** `line` is 1-based. */
  onOpenFile: (path: string, line?: number, scope?: MatterBotMemoryOwnerScope) => Promise<void>;
  confirmDiscard: () => Promise<boolean>;
  onForget: () => void;
}) {
  const gt = useGT();
  const openThread = useOpenThreadPage();
  const [draft, setDraft] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const query = useDebouncedValue(draft.trim(), 220);
  const [attempt, setAttempt] = useState(0);
  const [busy, setBusy] = useState(false);
  const revision = useMatterBotsRevision();
  const hits = useMatterBotsQuery(
    query ? JSON.stringify([botId, query, revision, attempt]) : null,
    () => matterBotsApi.recall(config, botId, query),
  );
  const forget = async (hit: MatterBotRecallHit) => {
    const effect = hit.source.startsWith("message/")
      ? gt`Forget this message in bot memory? The original stays in its chat.`
      : hit.scope === "shared"
        ? gt`Remove this line from shared memory (${{ file: hit.source }})?`
        : gt`Remove this line from ${{ file: hit.source }}?`;
    const text = effect + "\n\n“" + hit.snippet + "”";
    if (
      !(await confirmDiscard()) ||
      !((await requestConfirmDialog(text, { variant: "destructive" })) ?? window.confirm(text))
    )
      return;
    setBusy(true);
    try {
      await matterBotsApi.forget(config, botId, hit);
      onForget();
      input.current?.focus();
    } catch (error) {
      toastManager.add({
        type: "error",
        title: gt`Could not forget entry`,
        description: matterBotErrorMessage(error),
      });
    }
    setBusy(false);
  };
  const pending = query !== draft.trim() || hits.loading;
  const results = draft.trim() && !pending && !hits.error ? hits.data : null;
  const status = !draft.trim()
    ? ""
    : pending
      ? gt`Searching…`
      : hits.error
        ? matterBotErrorMessage(hits.error)
        : results?.length
          ? gt`${plural({ count: results.length }, { one: part`Found ${{ count: results.length }} entry`, other: part`Found ${{ count: results.length }} entries` })}`
          : gt`No matching entries`;
  return (
    <section className="space-y-2 px-2 pb-2">
      {/* The work pages' filled toolbar search field (native-pages-work.css). */}
      <form
        data-matter-work-toolbar=""
        onSubmit={(e) => {
          e.preventDefault();
          setAttempt((n) => n + 1);
        }}
      >
        <InputGroup>
          <InputGroupAddon>
            <SearchIcon aria-hidden />
          </InputGroupAddon>
          <InputGroupInput
            type="search"
            ref={input}
            size="sm"
            maxLength={2000}
            aria-label={gt`Search files and chats`}
            placeholder={gt`Search files and chats`}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
          />
          {draft && (
            <InputGroupAddon align="inline-end">
              <Button
                type="button"
                variant="ghost"
                size="icon-xs"
                aria-label={gt`Clear search`}
                onClick={() => {
                  setDraft("");
                  input.current?.focus();
                }}
              >
                <XIcon />
              </Button>
            </InputGroupAddon>
          )}
        </InputGroup>
      </form>
      <div role="status" className={results?.length ? "sr-only" : "text-xs"}>
        {status}
      </div>
      {draft.trim() && !pending && hits.error ? (
        <Button
          size="xs"
          variant="outline"
          onClick={() => setAttempt((n) => n + 1)}
        >{gt`Retry`}</Button>
      ) : null}
      {results?.length ? (
        <ul className="max-h-64 overflow-y-auto">
          {results.map((hit) => (
            <li
              key={`${hit.scope ?? "personal"}:${hit.source}:${hit.part}`}
              className="flex items-start gap-1 border-b py-2 text-xs"
            >
              <button
                type="button"
                className="min-w-0 flex-1 text-left text-foreground hover:underline focus-visible:underline"
                onClick={async () => {
                  if (!hit.source.startsWith("message/"))
                    return onOpenFile(
                      hit.source,
                      hit.part + 1,
                      hit.scope === "shared" ? "shared" : "personal",
                    );
                  const thread = parseThreadLinkHref(hit.link);
                  if (thread?.environmentId && (await confirmDiscard()))
                    openThread({ environmentId: thread.environmentId, threadId: thread.threadId });
                }}
              >
                <span className="block break-words">{hit.snippet}</span>
                <span className="mt-1 block break-all font-medium">
                  {hit.source.startsWith("message/")
                    ? gt`Chat message`
                    : hit.scope === "shared"
                      ? gt`Shared · ${{ file: hit.source }}`
                      : hit.scope === "personal"
                        ? gt`Personal · ${{ file: hit.source }}`
                        : hit.source}
                </span>
              </button>
              <Button
                variant="ghost"
                size="icon-xs"
                title={gt`Forget`}
                aria-label={gt`Forget “${{ passage: hit.snippet }}”`}
                disabled={busy}
                onClick={() => void forget(hit)}
              >
                <EraserIcon />
              </Button>
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}
