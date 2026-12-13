import { useGT, useMessages } from "gt-react";
import { useRef, useState } from "react";

import { Button } from "../../ui/button";
import {
  Dialog,
  DialogClose,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
  DialogTrigger,
} from "../../ui/dialog";
import { Label } from "../../ui/label";
import { Textarea } from "../../ui/textarea";
import { readBotDefinition, type BotDefinition } from "./matterBotDefinitionImport.logic";

interface ImportProps {
  name: string;
  customInstructions: string;
  delegate: boolean;
  onApply: (definition: BotDefinition) => void;
}

export function MatterBotDefinitionImport(props: ImportProps) {
  const gt = useGT();
  const [open, setOpen] = useState(false);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger render={<Button type="button" size="xs" variant="ghost" />}>
        {gt`Import role…`}
      </DialogTrigger>
      <DialogPopup data-matter-new-bot="">
        {open && (
          <ReviewDefinition
            {...props}
            onApply={(definition) => {
              props.onApply(definition);
              setOpen(false);
            }}
          />
        )}
      </DialogPopup>
    </Dialog>
  );
}

function ReviewDefinition({ name, customInstructions, delegate, onApply }: ImportProps) {
  const gt = useGT();
  const m = useMessages();
  const picker = useRef<HTMLInputElement>(null);
  const [selection, setSelection] = useState<{
    filename: string;
    result: BotDefinition | { error: string } | null;
  } | null>(null);
  const reading = selection?.result === null;
  const result = selection?.result;
  const draft = result && "name" in result ? result : null;
  const replaces =
    draft &&
    ((name && name !== draft.name) ||
      (customInstructions && customInstructions !== draft.instructions));

  async function choose(file: File) {
    setSelection({ filename: file.name, result: null });
    setSelection({ filename: file.name, result: await readBotDefinition(file) });
  }

  return (
    <>
      <DialogHeader>
        <DialogTitle>{gt`Import role`}</DialogTitle>
        <DialogDescription>
          {gt`Choose a Claude Code or Gemini CLI agent file on this device. For plain Markdown, Matter uses the file name as the bot’s name.`}
        </DialogDescription>
      </DialogHeader>
      <DialogPanel>
        <div className="flex min-w-0 items-center gap-2">
          <input
            hidden
            type="file"
            accept=".md,.markdown"
            ref={picker}
            onChange={(event) => {
              const file = event.currentTarget.files?.[0];
              event.currentTarget.value = "";
              if (file) void choose(file);
            }}
          />
          <Button
            type="button"
            variant="outline"
            disabled={reading}
            onClick={() => picker.current?.click()}
          >
            {draft ? gt`Choose another file…` : gt`Choose file…`}
          </Button>
          <span role="status" className="min-w-0 truncate text-sm text-muted-foreground">
            {reading ? gt`Reading…` : (selection?.filename ?? gt`Markdown up to 64 KB`)}
          </span>
        </div>
        {result && "error" in result && (
          <p role="alert" data-mns-form-note="error" className="text-sm text-destructive">
            {m(result.error)}
          </p>
        )}
        {draft && (
          <div data-mns-form="" className="flex flex-col gap-3 text-sm">
            <div className="grid gap-1.5">
              <span>{gt`Name`}</span>
              <bdi className="wrap-anywhere whitespace-pre-wrap">{draft.name}</bdi>
            </div>
            <div className="grid gap-1.5">
              <span>{gt`Suggested handle`}</span>
              <bdi className="wrap-anywhere">@{draft.handle}</bdi>
              <p className="text-xs text-muted-foreground">{gt`Matter adds a number if the handle is taken.`}</p>
            </div>
            <div className="grid gap-1.5" data-mns-form-stacked="">
              <Label htmlFor="matter-import-instructions">{gt`Instructions`}</Label>
              <div className="pe-2">
                <Textarea
                  id="matter-import-instructions"
                  readOnly
                  spellCheck={false}
                  rows={4}
                  value={draft.instructions}
                />
              </div>
            </div>
          </div>
        )}
        <p data-mns-form-note="" className="text-sm text-muted-foreground">
          {gt`This fills in the name and Custom instructions. Models, tools, permissions, accounts, environment settings and history stay behind.`}
        </p>
        {replaces && (
          <p data-mns-form-note="warning" className="text-sm" role="status">
            {gt`This replaces the draft name and any instructions you’ve entered under Custom. Other roles keep their instructions.`}
          </p>
        )}
        {delegate && (
          <p
            data-mns-form-note="warning"
            className="text-sm"
          >{gt`Switching to Custom turns off delegation.`}</p>
        )}
      </DialogPanel>
      <DialogFooter>
        <DialogClose
          data-mns-cancel=""
          render={<Button type="button" variant="outline" />}
        >{gt`Cancel`}</DialogClose>
        <Button
          type="button"
          disabled={!draft}
          onClick={() => {
            if (draft) onApply(draft);
          }}
        >
          {replaces ? gt`Replace and use role` : gt`Use role`}
        </Button>
      </DialogFooter>
    </>
  );
}
