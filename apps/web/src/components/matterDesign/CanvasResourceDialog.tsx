import { matterErrorText } from "../../addons/matterErrorText";
import type { ProjectId } from "@t3tools/contracts/baseSchemas";
import type { CanvasFolder } from "@t3tools/contracts/matterDesign/canvasLibrary";
import { useGT } from "gt-react";
import { FolderIcon, PaletteIcon } from "lucide-react";
import { useState } from "react";

import { useProjects } from "~/state/entities";

import { Button } from "../ui/button";
import {
  Dialog,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { Input } from "../ui/input";
import { Label } from "../ui/label";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { canvasFolderRowIndent, canvasFolderTree } from "./canvasFolderTree";
import { useCanvasCache } from "./canvasWorkCache";

export type CanvasResourceFields = {
  title: string;
  folderId: string | null;
  projectId: ProjectId | null;
};

/** The projects a canvas can be associated with: this environment's, not scratch or archived. */
export function useCanvasProjects() {
  const environmentId = useCanvasCache().environmentId;
  return useProjects().filter(
    (project) =>
      project.environmentId === environmentId && !project.isScratch && !project.archivedAt,
  );
}

/** New canvas, New folder, and Rename and organize. */
export function CanvasResourceDialog({
  title,
  initial,
  folders,
  work,
  onClose,
  onSave,
}: {
  title: string;
  initial: CanvasResourceFields;
  folders: readonly CanvasFolder[];
  work: boolean;
  onClose: () => void;
  onSave: (fields: CanvasResourceFields) => Promise<void>;
}) {
  const gt = useGT();
  const [fields, setFields] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const projects = useCanvasProjects();
  const tree = canvasFolderTree(folders);
  const noFolderLabel = gt`No folder`;
  const noProject = gt`No project`;
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) onClose();
      }}
    >
      <DialogPopup className="max-w-md">
        <form
          className="flex min-h-0 flex-col"
          onSubmit={(event) => {
            event.preventDefault();
            if (busy || !fields.title.trim()) return;
            setBusy(true);
            setError(null);
            void onSave({ ...fields, title: fields.title.trim() })
              .then(onClose)
              .catch((cause: unknown) =>
                setError(
                  matterErrorText(cause, gt`Could not save the change. Retry before leaving.`),
                ),
              )
              .finally(() => setBusy(false));
          }}
        >
          <DialogHeader>
            <DialogTitle>{title}</DialogTitle>
          </DialogHeader>
          <DialogPanel>
            <Label className="w-full flex-col items-stretch">
              {gt`Name`}
              <Input
                autoFocus
                value={fields.title}
                maxLength={120}
                required
                onChange={(event) => setFields({ ...fields, title: event.target.value })}
              />
            </Label>
            <div className="flex flex-col gap-2">
              <Label render={<span />}>{gt`Folder`}</Label>
              <Select
                value={fields.folderId ?? ""}
                onValueChange={(value) => setFields({ ...fields, folderId: value || null })}
                items={[
                  { value: "", label: noFolderLabel },
                  ...folders.map((folder) => ({ value: folder.id, label: folder.title })),
                ]}
              >
                <SelectTrigger aria-label={gt`Folder`}>
                  <SelectValue />
                </SelectTrigger>
                <SelectPopup>
                  <SelectItem value="">
                    <span className="flex items-center gap-2">
                      <PaletteIcon className="size-3.5 opacity-70" />
                      {noFolderLabel}
                    </span>
                  </SelectItem>
                  {tree.map(({ folder, depth }) => (
                    <SelectItem
                      key={folder.id}
                      value={folder.id}
                      data-folder-depth={depth}
                      // A select row's own start padding is `px-2`.
                      style={canvasFolderRowIndent(depth, "calc(var(--spacing) * 2)")}
                    >
                      <span className="flex min-w-0 items-center gap-2">
                        <FolderIcon className="size-3.5 opacity-70" />
                        <span className="truncate">{folder.title}</span>
                      </span>
                    </SelectItem>
                  ))}
                </SelectPopup>
              </Select>
            </div>
            {work && (
              <div className="flex flex-col gap-2">
                <Label render={<span />}>{gt`Associated project`}</Label>
                <Select
                  value={fields.projectId ?? ""}
                  onValueChange={(value) =>
                    setFields({ ...fields, projectId: (value || null) as ProjectId | null })
                  }
                  items={[
                    { value: "", label: noProject },
                    ...projects.map((project) => ({ value: project.id, label: project.title })),
                  ]}
                >
                  <SelectTrigger aria-label={gt`Associated project`}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectPopup>
                    <SelectItem value="">{noProject}</SelectItem>
                    {projects.map((project) => (
                      <SelectItem key={project.id} value={project.id}>
                        <span className="truncate">{project.title}</span>
                      </SelectItem>
                    ))}
                  </SelectPopup>
                </Select>
              </div>
            )}
            {error && (
              <p className="text-sm text-destructive-foreground" role="alert">
                {error}
              </p>
            )}
          </DialogPanel>
          <DialogFooter>
            <Button variant="ghost" size="sm" disabled={busy} onClick={onClose}>
              {gt`Cancel`}
            </Button>
            <Button type="submit" size="sm" disabled={busy || !fields.title.trim()}>
              {gt`Save`}
            </Button>
          </DialogFooter>
        </form>
      </DialogPopup>
    </Dialog>
  );
}
