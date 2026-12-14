import {
  botTemplateHandle,
  botTemplateScheduleParts,
  readBotTemplate,
} from "@t3tools/client-runtime/matter/bot-templates";
import type { MatterBotTemplate, MatterBotTemplateSchedule } from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react";
import { useId, useRef, useState } from "react";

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
import { Switch } from "../../ui/switch";
import { Textarea } from "../../ui/textarea";
import { randomUUID } from "../../../lib/utils";
import { MatterBotAvatar } from "./MatterBotAvatar";

const WEEKDAYS = [0, 1, 2, 3, 4, 5, 6].map((day) => new Date(Date.UTC(2023, 0, 1 + day)));

/** "Every day at 9:00", "Weekdays at 8:30", "Every 2 hours". */
function useTemplateScheduleText() {
  const gt = useGT();
  return (schedule: MatterBotTemplateSchedule) => {
    const parts = botTemplateScheduleParts(schedule);
    if (parts.kind === "minutes") return gt`Every ${{ count: parts.count }} minutes`;
    if (parts.kind === "hours")
      return parts.count === 1 ? gt`Every hour` : gt`Every ${{ count: parts.count }} hours`;
    if (parts.kind === "days")
      return parts.count === 1 ? gt`Every day` : gt`Every ${{ count: parts.count }} days`;
    const time = parts.time;
    if (parts.days === "daily") return gt`Every day at ${{ time }}`;
    if (parts.days === "weekdays") return gt`Weekdays at ${{ time }}`;
    if (parts.days === "weekends") return gt`Weekends at ${{ time }}`;
    const format = new Intl.DateTimeFormat(undefined, { weekday: "short", timeZone: "UTC" });
    const days = parts.days.map((day) => format.format(WEEKDAYS[day])).join(", ");
    return gt`${{ days }} at ${{ time }}`;
  };
}

/** The rows a template brings, shown the same way before export and before import. */
type TemplatePart = "starters" | "routines" | "playbooks";

/**
 * The rows a template brings, shown the same way before export and before import. With
 * `include`, each kind's header carries a switch that leaves it out of the file.
 */
export function MatterBotTemplateContents({
  template,
  include,
  onInclude,
}: {
  template: Pick<MatterBotTemplate, TemplatePart>;
  include?: Record<TemplatePart, boolean>;
  onInclude?: (part: TemplatePart, included: boolean) => void;
}) {
  const gt = useGT();
  const schedule = useTemplateScheduleText();
  const toggle = (part: TemplatePart) =>
    include && onInclude
      ? { checked: include[part], onCheckedChange: (next: boolean) => onInclude(part, next) }
      : null;
  return (
    <>
      {template.starters.length > 0 && (
        <Section title={gt`First messages`} toggle={toggle("starters")}>
          {template.starters.map((starter) => (
            <Row key={starter.label} title={starter.label} detail={starter.prompt} />
          ))}
        </Section>
      )}
      {template.routines.length > 0 && (
        <Section title={gt`Routines · added paused`} toggle={toggle("routines")}>
          {template.routines.map((routine) => (
            <Row
              key={`${routine.title}:${JSON.stringify(routine.schedule)}`}
              title={routine.title}
              detail={schedule(routine.schedule)}
            />
          ))}
        </Section>
      )}
      {template.playbooks.length > 0 && (
        <Section title={gt`Playbooks`} toggle={toggle("playbooks")}>
          {template.playbooks.map((file) => (
            <Row
              key={file.path}
              title={file.path.slice("playbooks/".length).replace(/\.md$/, "")}
              detail={gt`${{ count: Math.max(1, Math.round(new Blob([file.content]).size / 1024)) }} KB`}
            />
          ))}
        </Section>
      )}
    </>
  );
}

function Section({
  title,
  toggle,
  children,
}: {
  title: string;
  toggle: { checked: boolean; onCheckedChange: (next: boolean) => void } | null;
  children: React.ReactNode;
}) {
  const id = useId();
  return (
    <section className="grid gap-1.5" data-matter-template-section="">
      <div className="flex min-h-6 items-center justify-between gap-3 px-3">
        <h3 id={id} className="text-xs font-medium text-muted-foreground">
          {title}
        </h3>
        {toggle ? (
          <Switch
            aria-labelledby={id}
            checked={toggle.checked}
            onCheckedChange={toggle.onCheckedChange}
          />
        ) : null}
      </div>
      <ul
        data-mns-list=""
        aria-labelledby={id}
        className={toggle && !toggle.checked ? "grid opacity-45" : "grid"}
      >
        {children}
      </ul>
    </section>
  );
}

function Row({ title, detail }: { title: string; detail: string }) {
  return (
    <li className="flex min-w-0 items-baseline justify-between gap-3 px-3 py-2 text-sm">
      <bdi className="min-w-0 truncate">{title}</bdi>
      <span className="max-w-[55%] shrink-0 truncate text-muted-foreground">{detail}</span>
    </li>
  );
}

/** Name, handle and instructions in one group, as Import role shows them. */
export function MatterBotTemplateIdentity({
  template,
  identity,
}: {
  template: Pick<MatterBotTemplate, "name" | "rolePrompt" | "avatar">;
  identity: string;
}) {
  const gt = useGT();
  return (
    <div data-mns-form="" className="flex flex-col gap-3 text-sm">
      <div className="grid gap-1.5">
        <span>{gt`Name`}</span>
        <span className="flex min-w-0 items-center gap-2">
          {template.avatar ? (
            <MatterBotAvatar avatar={template.avatar} identity={identity} size={20} still />
          ) : null}
          <bdi className="min-w-0 wrap-anywhere">{template.name}</bdi>
        </span>
      </div>
      <div className="grid gap-1.5">
        <span>{gt`Suggested handle`}</span>
        <bdi className="wrap-anywhere">@{botTemplateHandle(template.name)}</bdi>
        <p className="text-xs text-muted-foreground">{gt`Matter adds a number if the handle is taken.`}</p>
      </div>
      <div className="grid gap-1.5" data-mns-form-stacked="">
        <Label htmlFor={`matter-template-role-${identity}`}>{gt`Instructions`}</Label>
        <div className="pe-2">
          <Textarea
            id={`matter-template-role-${identity}`}
            readOnly
            spellCheck={false}
            rows={4}
            value={template.rolePrompt}
          />
        </div>
      </div>
    </div>
  );
}

interface ImportProps {
  name: string;
  onApply: (template: MatterBotTemplate) => void;
}

/** New bot → From template…: read a shared file, show exactly what it brings, then fill the draft. */
export function MatterBotTemplateImport(props: ImportProps) {
  const gt = useGT();
  const [open, setOpen] = useState(false);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger render={<Button type="button" size="xs" variant="ghost" />}>
        {gt`From template…`}
      </DialogTrigger>
      <DialogPopup data-matter-new-bot="" className="max-w-lg">
        {open && (
          <ReviewTemplate
            {...props}
            onApply={(template) => {
              props.onApply(template);
              setOpen(false);
            }}
          />
        )}
      </DialogPopup>
    </Dialog>
  );
}

function ReviewTemplate({ name, onApply }: ImportProps) {
  const gt = useGT();
  const m = useMessages();
  const picker = useRef<HTMLInputElement>(null);
  const [identity] = useState(randomUUID);
  const [selection, setSelection] = useState<{
    filename: string;
    result: { template: MatterBotTemplate } | { error: string } | null;
  } | null>(null);
  const result = selection?.result;
  const template = result && "template" in result ? result.template : null;

  async function choose(file: File) {
    setSelection({ filename: file.name, result: null });
    const bytes = new Uint8Array(await file.arrayBuffer().catch(() => new ArrayBuffer(0)));
    setSelection({ filename: file.name, result: readBotTemplate(file.name, bytes) });
  }

  return (
    <>
      <DialogHeader>
        <DialogTitle>{gt`New bot from template`}</DialogTitle>
        <DialogDescription>
          {gt`Choose a template file someone shared with you. Review what it brings before it fills in your new bot.`}
        </DialogDescription>
      </DialogHeader>
      <DialogPanel>
        <div className="flex min-w-0 flex-col gap-4">
          <div className="flex min-w-0 items-center gap-2">
            <input
              hidden
              type="file"
              accept=".json,application/json"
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
              disabled={selection?.result === null}
              onClick={() => picker.current?.click()}
            >
              {template ? gt`Choose another file…` : gt`Choose file…`}
            </Button>
            <span role="status" className="min-w-0 truncate text-sm text-muted-foreground">
              {selection?.result === null
                ? gt`Reading…`
                : (selection?.filename ?? gt`A Matter template file up to 512 KB`)}
            </span>
          </div>
          {result && "error" in result && (
            <p role="alert" data-mns-form-note="error" className="text-sm text-destructive">
              {m(result.error)}
            </p>
          )}
          {template && (
            <>
              <MatterBotTemplateIdentity template={template} identity={identity} />
              <MatterBotTemplateContents template={template} />
            </>
          )}
          <p data-mns-form-note="" className="text-sm text-muted-foreground">
            {gt`Templates never include memory, the journal, chats, permissions, models, accounts or sign-ins. You choose the computer, project and model. Routines arrive paused until you turn them on.`}
          </p>
          {template && name && name !== template.name && (
            <p data-mns-form-note="warning" className="text-sm" role="status">
              {gt`This replaces the name and Custom instructions you’ve entered.`}
            </p>
          )}
        </div>
      </DialogPanel>
      <DialogFooter>
        <DialogClose
          data-mns-cancel=""
          render={<Button type="button" variant="outline" />}
        >{gt`Cancel`}</DialogClose>
        <Button type="button" disabled={!template} onClick={() => template && onApply(template)}>
          {gt`Use template`}
        </Button>
      </DialogFooter>
    </>
  );
}
