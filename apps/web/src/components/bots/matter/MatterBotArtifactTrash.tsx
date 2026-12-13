import type { MatterBotTrashedArtifact } from "@t3tools/contracts";
import { T, useGT } from "gt-react";
import { Trash2Icon } from "lucide-react";
import { useState } from "react";

import type { MatterApiConfig } from "../../../addons/matterApi";
import { useClientSettings } from "../../../hooks/useSettings";
import { formatDateTimeTimestamp } from "../../../timestampFormat";
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from "../../ui/alert-dialog";
import { Button } from "../../ui/button";
import {
  Dialog,
  DialogDescription,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
  DialogTrigger,
} from "../../ui/dialog";
import { Spinner } from "../../ui/spinner";
import { ArtifactIcon } from "./MatterBotArtifactLibrary";
import { matterBotArtifactsApi } from "./matterBotArtifactsApi";
import { useMatterBotsQuery } from "./matterBotsApi";

interface TrashProps {
  config: MatterApiConfig;
  botId: string;
  onChanged: () => void;
}

export function MatterBotArtifactTrash({ config, botId, onChanged }: TrashProps) {
  const gt = useGT();
  const timestampFormat = useClientSettings((settings) => settings.timestampFormat);
  const [open, setOpen] = useState(false);
  const [revision, setRevision] = useState(0);
  const [pending, setPending] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<MatterBotTrashedArtifact | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState("");
  const trash = useMatterBotsQuery(open ? String(revision) : null, (signal) =>
    matterBotArtifactsApi.listTrash(config, botId, signal),
  );
  const reload = () => {
    setError(null);
    setNotice("");
    setRevision((value) => value + 1);
  };
  const change = async (item: MatterBotTrashedArtifact, action: "restore" | "delete") => {
    if (pending || !trash.data) return;
    setDeleting(null);
    setNotice("");
    setPending(item.trashId);
    try {
      if (action === "restore") await matterBotArtifactsApi.restore(config, botId, item);
      else await matterBotArtifactsApi.deletePermanently(config, botId, item);
      setNotice(
        action === "restore"
          ? gt`Restored “${{ title: item.title }}”.`
          : gt`Permanently deleted “${{ title: item.title }}”.`,
      );
      trash.setData(trash.data.filter((entry) => entry.trashId !== item.trashId));
    } catch {
      setError(
        action === "restore"
          ? gt`Couldn’t restore “${{ title: item.title }}”.`
          : gt`Couldn’t delete “${{ title: item.title }}”.`,
      );
    }
    setPending(null);
    onChanged();
  };
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (next) reload();
        setOpen(next);
      }}
    >
      <DialogTrigger disabled={!!pending} render={<Button size="sm" variant="ghost" />}>
        <Trash2Icon />
        <T>Trash</T>
      </DialogTrigger>
      <DialogPopup>
        <DialogHeader>
          <DialogTitle>
            <T>Trash</T>
          </DialogTitle>
          <DialogDescription>
            <T>
              Items stay here and count toward this bot’s limits until permanently deleted. Restore
              brings back all versions. Shared links stay revoked.
            </T>
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          {notice ? (
            <p role="status" className="pb-2 text-sm text-secondary-label wrap-anywhere">
              {notice}
            </p>
          ) : null}
          {trash.loading ? (
            <div className="grid place-items-center py-6">
              <Spinner />
            </div>
          ) : error || trash.error ? (
            <div
              role="alert"
              className="flex flex-wrap items-center justify-between gap-2 text-sm wrap-anywhere"
            >
              {error ?? gt`Couldn’t load Trash.`}
              <Button size="sm" variant="outline" onClick={reload}>
                <T>Reload</T>
              </Button>
            </div>
          ) : trash.data?.length ? (
            <ul className="divide-y divide-(--mk-line)">
              {trash.data.map((item) => (
                <li key={item.trashId} className="flex items-center gap-2 py-3">
                  <ArtifactIcon kind={item.kind} />
                  <div className="min-w-0 flex-1 ps-1">
                    <p className="text-sm font-medium wrap-anywhere">{item.title}</p>
                    <p className="text-xs text-secondary-label">
                      {gt`Version ${{ version: item.version }}`} ·{" "}
                      <time dateTime={item.trashedAt}>
                        {formatDateTimeTimestamp(item.trashedAt, timestampFormat)}
                      </time>
                    </p>
                  </div>
                  {pending === item.trashId ? <Spinner /> : null}
                  <Button
                    size="sm"
                    variant="outline"
                    aria-description={item.title}
                    disabled={!!pending}
                    onClick={() => void change(item, "restore")}
                  >
                    <T>Restore</T>
                  </Button>
                  <Button
                    size="icon-sm"
                    variant="ghost-destructive"
                    title={gt`Delete Permanently…`}
                    aria-label={gt`Delete Permanently…`}
                    aria-description={item.title}
                    disabled={!!pending}
                    onClick={() => setDeleting(item)}
                  >
                    <Trash2Icon />
                  </Button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="py-5 text-center text-sm font-medium">
              <T>Trash is empty</T>
            </p>
          )}
        </DialogPanel>
        <AlertDialog open={!!deleting} onOpenChange={(next) => !next && setDeleting(null)}>
          <AlertDialogPopup data-matter-alert="">
            <AlertDialogHeader>
              <AlertDialogTitle>{gt`Permanently delete “${{ title: deleting?.title ?? "" }}”?`}</AlertDialogTitle>
              <AlertDialogDescription>
                <T>All versions will be deleted. This can’t be undone.</T>
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogClose render={<Button variant="outline" data-mns-cancel="" />}>
                <T>Cancel</T>
              </AlertDialogClose>
              <Button
                variant="destructive"
                onClick={() => deleting && void change(deleting, "delete")}
              >
                <T>Delete</T>
              </Button>
            </AlertDialogFooter>
          </AlertDialogPopup>
        </AlertDialog>
      </DialogPopup>
    </Dialog>
  );
}
