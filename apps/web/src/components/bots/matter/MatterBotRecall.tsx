import type { MatterBotRecallHit } from "@t3tools/contracts";
import { parseThreadLinkHref } from "@t3tools/shared/threadLinks";
import { useOpenThreadPage } from "../../workflows/WorkflowThreadPane";
import { useGT } from "gt-react";
import { useState } from "react";
import type { MatterApiConfig } from "../../../addons/matterApi";
import { requestConfirmDialog } from "../../../confirmDialog";
import { Button } from "../../ui/button";
import { Input } from "../../ui/input";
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
  onOpenFile: (path: string) => Promise<void>;
  confirmDiscard: () => Promise<boolean>;
  onForget: () => void;
}) {
  const gt = useGT();
  const openThread = useOpenThreadPage();
  const [draft, setDraft] = useState("");
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState(false);
  const revision = useMatterBotsRevision();
  const hits = useMatterBotsQuery(query ? JSON.stringify([botId, query, revision]) : null, () =>
    matterBotsApi.recall(config, botId, query),
  );
  const forget = async (hit: MatterBotRecallHit) => {
    const text = hit.source.startsWith("message/")
      ? gt`Forget this message in bot memory? The original stays in its chat.`
      : gt`Remove this line from ${{ file: hit.source }}?`;
    if (
      !(await confirmDiscard()) ||
      !((await requestConfirmDialog(text, { variant: "destructive" })) ?? window.confirm(text))
    )
      return;
    setBusy(true);
    try {
      await matterBotsApi.forget(config, botId, hit);
      onForget();
    } catch (error) {
      toastManager.add({
        type: "error",
        title: gt`Could not forget entry`,
        description: matterBotErrorMessage(error),
      });
    }
    setBusy(false);
  };
  return (
    <section className="space-y-2 px-2 pb-2">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          setQuery(draft.trim());
        }}
      >
        <Input
          type="search"
          size="sm"
          maxLength={2000}
          aria-label={gt`Search files and chats`}
          placeholder={gt`Search files and chats`}
          value={draft}
          onChange={(e) => {
            setDraft(e.target.value);
            if (!e.target.value) setQuery("");
          }}
        />
      </form>
      {query && (
        <div aria-live="polite">
          {hits.loading
            ? gt`Searching…`
            : hits.error
              ? matterBotErrorMessage(hits.error)
              : !hits.data?.length
                ? gt`No matching entries`
                : hits.data.map((hit) => (
                    <div
                      key={hit.source + ":" + hit.part}
                      className="space-y-1 border-b py-2 text-xs"
                    >
                      <button
                        type="button"
                        className="break-all text-left font-medium text-primary hover:underline"
                        onClick={async () => {
                          if (!hit.source.startsWith("message/")) return onOpenFile(hit.source);
                          const thread = parseThreadLinkHref(hit.link);
                          if (thread?.environmentId && (await confirmDiscard()))
                            openThread({
                              environmentId: thread.environmentId,
                              threadId: thread.threadId,
                            });
                        }}
                      >
                        {hit.source.startsWith("message/") ? gt`Chat message` : hit.source}
                      </button>
                      <p className="break-words">{hit.snippet}</p>
                      <Button
                        size="xs"
                        variant="destructive-outline"
                        disabled={busy}
                        onClick={() => void forget(hit)}
                      >{gt`Forget`}</Button>
                    </div>
                  ))}
        </div>
      )}
    </section>
  );
}
