import { useGT } from "gt-react";
import { useState } from "react";

import { Button } from "../../ui/button";
import {
  Dialog,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../../ui/dialog";
import { Input } from "../../ui/input";

/** One text field with Cancel and Save. A failed save keeps it open with the typed name. */
export function RenameDialog({
  open,
  title,
  initialValue,
  maxLength,
  onOpenChange,
  onSave,
}: {
  open: boolean;
  title: string;
  initialValue: string;
  maxLength?: number | undefined;
  onOpenChange: (open: boolean) => void;
  onSave: (next: string) => Promise<void> | void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogPopup className="max-w-md">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
        </DialogHeader>
        {/* The popup unmounts its children once closed, so each open seeds a fresh value. */}
        <RenameDialogForm
          label={title}
          initialValue={initialValue}
          maxLength={maxLength}
          onOpenChange={onOpenChange}
          onSave={onSave}
        />
      </DialogPopup>
    </Dialog>
  );
}

function RenameDialogForm({
  label,
  initialValue,
  maxLength,
  onOpenChange,
  onSave,
}: {
  label: string;
  initialValue: string;
  maxLength: number | undefined;
  onOpenChange: (open: boolean) => void;
  onSave: (value: string) => Promise<void> | void;
}) {
  const gt = useGT();
  const [value, setValue] = useState(initialValue);
  const [saving, setSaving] = useState(false);
  const trimmed = value.trim();
  const canSave = trimmed.length > 0 && !saving;
  const submit = async () => {
    if (!canSave) return;
    setSaving(true);
    try {
      await onSave(trimmed);
      onOpenChange(false);
    } catch {
      setSaving(false);
    }
  };
  return (
    <>
      <DialogPanel>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            void submit();
          }}
        >
          <Input
            autoFocus
            aria-label={label}
            value={value}
            maxLength={maxLength}
            disabled={saving}
            onFocus={(event) => event.currentTarget.select()}
            onChange={(event) => setValue(event.target.value)}
          />
        </form>
      </DialogPanel>
      <DialogFooter>
        <Button variant="outline" size="sm" disabled={saving} onClick={() => onOpenChange(false)}>
          {gt("Cancel")}
        </Button>
        <Button size="sm" disabled={!canSave} onClick={() => void submit()}>
          {saving ? gt("Saving…") : gt("Save")}
        </Button>
      </DialogFooter>
    </>
  );
}
