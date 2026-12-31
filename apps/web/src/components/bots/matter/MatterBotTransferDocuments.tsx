import { formatAttachmentSize } from "@t3tools/client-runtime/state/attachments";
import {
  AuthAccessWriteScope,
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
} from "@t3tools/contracts/auth";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import {
  MATTER_DESKTOP_FILE_BYTES,
  type MatterBot,
  type MatterDesktopFile,
} from "@t3tools/contracts/matterNativeBots";
import { T, useGT, useMessages } from "gt-react";
import { useState } from "react";
import type { MatterApiConfig } from "../../../addons/matterApi";
import { useFormattingLocale } from "../../../i18n/I18nProvider";
import { useEnvironmentScope } from "../../../state/session";
import { Button } from "../../ui/button";
import { Checkbox } from "../../ui/checkbox";
import { Label } from "../../ui/label";
import { useMatterBotsQuery } from "./matterBotsApi";
import {
  canReceiveDocuments,
  documentsLimit,
  listMoveDocuments,
  selectDocument,
  type TransferDocuments,
} from "./matterBotTransferDocuments.logic";

function useDocumentAccess(id: EnvironmentId | null) {
  const read = useEnvironmentScope(id, AuthOrchestrationReadScope);
  const operate = useEnvironmentScope(id, AuthOrchestrationOperateScope);
  const manage = useEnvironmentScope(id, AuthAccessWriteScope);
  return read && operate && manage;
}

export function useMoveDocuments(
  config: MatterApiConfig,
  bot: MatterBot,
  environmentId: EnvironmentId,
  remote: MatterApiConfig | null,
  destinationId: EnvironmentId | null,
  recovery: TransferDocuments | null,
) {
  const gt = useGT();
  const [revision, setRevision] = useState(0);
  const [selection, setSelection] = useState<TransferDocuments>([]);
  const [checking, setChecking] = useState<string | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const sourceAccess = useDocumentAccess(environmentId);
  const destinationAccess = useDocumentAccess(destinationId);
  const files = recovery ?? selection;
  const granted = bot.grants.browser && bot.grants.desktopApps;
  const inspect = !recovery && !!revision && granted && sourceAccess;
  const source = useMatterBotsQuery(
    inspect ? JSON.stringify([environmentId, config.baseUrl, bot.id, revision]) : null,
    (signal) => listMoveDocuments(config, bot.id, signal),
  );
  const destination = useMatterBotsQuery(
    inspect && destinationAccess && remote && destinationId
      ? JSON.stringify([destinationId, remote.baseUrl, revision])
      : null,
    async (signal) => !!remote && canReceiveDocuments(remote, signal),
  );
  const list = inspect && !source.loading && !source.error ? source.data : null;
  const total = files.reduce((sum, file) => sum + file.bytes, 0);
  const loading = source.loading || destination.loading;
  let note: string | null = null;
  if (!granted)
    note = gt`Documents stay here. Copying requires a Linux bot with Browser and Desktop apps enabled.`;
  else if (!destinationId || !remote) note = gt`Reconnect the destination to copy Documents.`;
  else if (!sourceAccess || !destinationAccess)
    note = gt`Copying Documents requires permission to manage access on both machines.`;
  else if (loading) note = gt`Checking Documents…`;
  else if (inspect && (source.error || !list))
    note = gt`Couldn’t list Documents. Check the original machine’s connection, Matter version and Linux Desktop apps setup.`;
  else if (inspect && destination.error)
    note = gt`Couldn’t check the destination. Reconnect it or update Matter.`;
  else if (inspect && !destination.data)
    note = gt`The destination needs a Linux host with Desktop apps installed to receive files.`;
  else if (checking) note = gt`Checking ${{ name: checking }}…`;
  else if (failed)
    note = gt`Couldn’t read ${{ name: failed }}. Select it again or refresh the list.`;
  else if (total > documentsLimit) note = gt`Choose up to 128 MB in total.`;
  function reset() {
    setRevision(0);
    setSelection([]);
    setFailed(null);
  }
  async function toggle(file: MatterDesktopFile, checked: boolean) {
    if (checking || recovery) return;
    if (!checked) {
      setSelection(files.filter((item) => item.name !== file.name));
      return;
    }
    setChecking(file.name);
    setFailed(null);
    try {
      const selected = await selectDocument(config, bot.id, file);
      setSelection([...files, selected]);
    } catch {
      setFailed(file.name);
    }
    setChecking(null);
  }
  return {
    files,
    total,
    list,
    note,
    checking,
    reset,
    toggle,
    blocked: loading || !!checking || !!failed || (files.length > 0 && !!note),
    canSelect:
      !!list &&
      destinationAccess &&
      destinationId &&
      remote &&
      !destination.loading &&
      !destination.error &&
      destination.data,
    canInspect: !recovery && granted && sourceAccess && !loading,
    canClear: !recovery && (!!revision || !!files.length) && (!sourceAccess || !granted || loading),
    opened: !!revision,
    recovery: !!recovery,
    refresh() {
      setSelection([]);
      setFailed(null);
      setRevision((value) => value + 1);
    },
  };
}

export function MatterBotTransferDocuments({
  review,
  busy,
}: {
  review: ReturnType<typeof useMoveDocuments>;
  busy: boolean;
}) {
  const gt = useGT();
  const messages = useMessages();
  const locale = useFormattingLocale();
  const { list, files, note, checking } = review;
  const selected = new Set(files.map((file) => file.name));
  const count = files.length;
  const size = formatAttachmentSize(review.total, messages, locale);
  return (
    <div className="grid gap-1.5">
      <Label>
        <T>Documents</T>
      </Label>
      <div className="min-w-0 space-y-1.5 py-1 sm:ps-3 text-sm [overflow-wrap:anywhere]">
        {review.recovery ? (
          count ? (
            <details>
              <summary className="cursor-pointer">{gt`Recheck selected files (${{ count }}) · ${{ size }}`}</summary>
              <ul className="max-h-36 overflow-y-auto text-muted-foreground">
                {files.map(({ name }) => (
                  <li key={name}>
                    <bdi>{name}</bdi>
                  </li>
                ))}
              </ul>
            </details>
          ) : (
            <T>No files selected. Documents stay here.</T>
          )
        ) : (
          <>
            {list?.files.length ? (
              <>
                <p>{gt`${{ count }} of ${{ shown: list.files.length }} selected · ${{ size }}`}</p>
                <ul
                  aria-label={gt`Documents on the original machine`}
                  className="max-h-44 divide-y divide-(--mk-line) overflow-y-auto overscroll-contain"
                >
                  {list.files.map((file) => {
                    const tooLarge = file.bytes > MATTER_DESKTOP_FILE_BYTES;
                    const checked = selected.has(file.name);
                    return (
                      <li key={file.name}>
                        <label className="flex items-center gap-2 py-1.5 pe-1">
                          <Checkbox
                            checked={checked}
                            disabled={
                              busy || !!checking || tooLarge || (!checked && !review.canSelect)
                            }
                            onCheckedChange={(value) => void review.toggle(file, value)}
                          />
                          <bdi className="min-w-0 flex-1 whitespace-pre-wrap">{file.name}</bdi>
                          <span className="shrink-0 text-xs text-muted-foreground">
                            {tooLarge
                              ? gt`Over 8 MB`
                              : formatAttachmentSize(file.bytes, messages, locale)}
                          </span>
                        </label>
                      </li>
                    );
                  })}
                </ul>
              </>
            ) : list ? (
              <T>No supported files found.</T>
            ) : null}
            {list && (
              <p className="text-xs text-muted-foreground">
                {list.truncated && <T>Only the first 512 entries were checked.</T>}{" "}
                <T>
                  Choose up to 8 MB per file and 128 MB total. Folders, unlisted files and unchecked
                  files stay here.
                </T>
              </p>
            )}
            {review.canClear && (
              <Button
                variant="outline"
                size="sm"
                disabled={busy || !!checking}
                onClick={review.reset}
              >
                <T>Skip Documents</T>
              </Button>
            )}
            {review.canInspect && (
              <Button
                variant="outline"
                size="sm"
                disabled={busy || !!checking}
                onClick={review.refresh}
              >
                {count
                  ? gt`Clear selection and refresh`
                  : review.opened
                    ? gt`Refresh`
                    : gt`Choose files…`}
              </Button>
            )}
            {!count && !list && !review.canClear && review.canInspect && (
              <p className="text-muted-foreground">
                <T>All files stay here unless selected.</T>
              </p>
            )}
          </>
        )}
        {note && (!review.recovery || count > 0) && (
          <p role="status" className="text-muted-foreground">
            {note}
          </p>
        )}
        {count > 0 && (
          <p className="text-xs text-muted-foreground">
            <T>
              Matter copies one file at a time, compares SHA-256 hashes and checks again after
              pausing the original. A name conflict stops the move. Originals stay here and
              permissions stay off on the copy.
            </T>
          </p>
        )}
      </div>
    </div>
  );
}
