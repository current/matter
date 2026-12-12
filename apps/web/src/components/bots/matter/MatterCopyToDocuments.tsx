import { useGT } from "gt-react";
import { useLayoutEffect, useRef, useState } from "react";
import * as Schema from "effect/Schema";
import { MatterApiError } from "../../../addons/matterApi";
import { useAssetUrlRefresh } from "../../../assets/assetUrls";
import { Button } from "../../ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPopup,
  DialogTitle,
} from "../../ui/dialog";
import { Spinner } from "../../ui/spinner";
import { toastManager } from "../../ui/toast";
import { copyDocument, documentSource } from "./matterBotDocuments.logic";
import type { MatterBotFile } from "./matterBotFiles.logic";
import type { BotDocuments } from "./useBotDocuments";

const apiFailure = Schema.is(MatterApiError);

export function MatterCopyToDocuments({
  target,
  file,
  canReadFiles,
  onClose,
}: {
  target: BotDocuments;
  file: MatterBotFile;
  canReadFiles: boolean;
  onClose: () => void;
}) {
  const gt = useGT();
  const resource = documentSource(file, target.thread, canReadFiles);
  const prepare = useAssetUrlRefresh(target.thread.environmentId, resource);
  const [pending, setPending] = useState(false);
  const request = useRef<AbortController | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- removing the selected source from Files must cancel a pending read
  useLayoutEffect(() => () => request.current?.abort(), []);
  const [error, setError] = useState("");
  const copy = async () => {
    if (!resource || request.current || target.busy) return;
    request.current = new AbortController();
    const signal = AbortSignal.any([request.current.signal, target.begin()]);
    setPending(true);
    setError("");
    try {
      const result = await copyDocument(target, file, canReadFiles, prepare, signal);
      if (result === "copied") {
        toastManager.add({
          type: "success",
          title: gt`Copied ${{ name: file.name }} to Documents`,
        });
        onClose();
      } else {
        setError(
          result === "source"
            ? gt`This file is no longer available on the host.`
            : result === "access"
              ? gt`Check this bot’s chat and your access on the host.`
              : gt`Couldn’t confirm the copy. Check Documents before trying again.`,
        );
      }
    } catch (cause) {
      const status = apiFailure(cause) ? cause.status : 0;
      setError(
        status === 409
          ? gt`A file with this name already exists or another device has control. No file was replaced.`
          : status === 413 || cause instanceof RangeError
            ? gt`The file or folder is too large. Free up space or choose a smaller file.`
            : gt`Couldn’t confirm the copy. Check Documents before trying again.`,
      );
    }
    request.current = null;
    setPending(false);
  };
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !request.current) onClose();
      }}
    >
      <DialogPopup className="max-w-md" showCloseButton={false}>
        <DialogHeader>
          <DialogTitle>{gt`Copy to Documents?`}</DialogTitle>
          <DialogDescription>
            {gt`Copy the current file to ${{ name: target.name }}’s computer on ${{ host: target.host }}. Existing files won’t be replaced.`}
          </DialogDescription>
          <bdi className="wrap-anywhere text-sm font-medium">
            {"resource" in file.asset ? file.asset.resource.path : file.name}
          </bdi>
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
        </DialogHeader>
        <DialogFooter>
          <Button
            variant="outline"
            size="sm"
            disabled={pending}
            onClick={onClose}
          >{gt`Cancel`}</Button>
          <Button size="sm" disabled={pending || !resource || target.busy} onClick={copy}>
            {pending && <Spinner />}
            {gt`Copy to Documents`}
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
