import {
  botTemplateFile,
  botTemplateOmissionText,
  botTemplateStarters,
} from "@t3tools/client-runtime/matter/bot-templates";
import type { MatterBotWithActivity } from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react";
import { useState } from "react";

import type { MatterApiConfig } from "../../../addons/matterApi";
import { downloadBlob } from "../../matterDesign/lib/downloadBlob";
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
import { matterBotErrorMessage, matterBotsApi, useMatterBotsQuery } from "./matterBotsApi";
import { MatterBotTemplateContents, MatterBotTemplateIdentity } from "./MatterBotTemplateReview";

interface ExportProps {
  config: MatterApiConfig;
  bot: MatterBotWithActivity;
}

/** Bot settings → Share as template: shows every line the file holds before it is saved. */
export function MatterBotTemplateExport(props: ExportProps) {
  const gt = useGT();
  const [open, setOpen] = useState(false);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger render={<Button type="button" size="xs" variant="outline" />}>
        {gt`Export…`}
      </DialogTrigger>
      <DialogPopup className="max-w-lg" data-matter-new-bot="">
        {open && <ExportReview {...props} onDone={() => setOpen(false)} />}
      </DialogPopup>
    </Dialog>
  );
}

function ExportReview({ config, bot, onDone }: ExportProps & { onDone: () => void }) {
  const gt = useGT();
  const m = useMessages();
  const result = useMatterBotsQuery(`template:${config.baseUrl}:${bot.id}`, (signal) =>
    matterBotsApi.template(config, bot.id, signal),
  );
  const [starters] = useState(() => botTemplateStarters(bot.rolePrompt, m));
  const [include, setInclude] = useState({ starters: true, routines: true, playbooks: true });
  const shared = result.data;
  const template = shared
    ? {
        ...shared.template,
        starters: include.starters ? starters : [],
        routines: include.routines ? shared.template.routines : [],
        playbooks: include.playbooks ? shared.template.playbooks : [],
      }
    : null;
  const stays = shared
    ? [
        ...shared.omitted.routines.map(({ title, reason }) => ({
          title,
          detail: m(botTemplateOmissionText[reason]),
        })),
        ...shared.omitted.playbooks.map((path) => ({
          title: path,
          detail: gt`Too large to share.`,
        })),
        ...(shared.omitted.avatar
          ? [{ title: gt`Picture`, detail: gt`Stays on this computer.` }]
          : []),
      ]
    : [];

  return (
    <>
      <DialogHeader>
        <DialogTitle>{gt`Share ${{ name: bot.name }} as a template`}</DialogTitle>
        <DialogDescription>
          {gt`A template lets someone start their own bot like this one. It holds the role, face and anything you include below.`}
        </DialogDescription>
      </DialogHeader>
      <DialogPanel>
        <div className="flex min-w-0 flex-col gap-4">
          {result.loading && !shared ? (
            <p role="status" data-mns-form-note="" className="text-sm text-muted-foreground">
              {gt`Reading…`}
            </p>
          ) : result.error && !shared ? (
            <p role="alert" data-mns-form-note="error" className="text-sm text-destructive">
              {matterBotErrorMessage(result.error)}
            </p>
          ) : null}
          {shared && (
            <>
              <MatterBotTemplateIdentity template={shared.template} identity={bot.id} />
              <MatterBotTemplateContents
                template={{ ...shared.template, starters }}
                include={include}
                onInclude={(part, included) => setInclude({ ...include, [part]: included })}
              />
              {stays.length > 0 && (
                <section className="grid gap-1.5">
                  <h3 className="text-xs font-medium text-muted-foreground">{gt`Stays behind`}</h3>
                  <ul data-mns-list="" className="grid">
                    {stays.map(({ title, detail }) => (
                      <li
                        key={title}
                        className="flex min-w-0 items-baseline justify-between gap-3 py-1.5 text-sm"
                      >
                        <bdi className="min-w-0 truncate">{title}</bdi>
                        <span className="max-w-[60%] shrink-0 truncate text-muted-foreground">
                          {detail}
                        </span>
                      </li>
                    ))}
                  </ul>
                </section>
              )}
            </>
          )}
          <p data-mns-form-note="" className="text-sm text-muted-foreground">
            {gt`Templates never include memory, the journal, chats, permissions, models, accounts or sign-ins. Anyone with the file can read its instructions, routines and playbooks, so check them for private details.`}
          </p>
        </div>
      </DialogPanel>
      <DialogFooter>
        <DialogClose
          data-mns-cancel=""
          render={<Button type="button" variant="outline" />}
        >{gt`Cancel`}</DialogClose>
        <Button
          type="button"
          disabled={!template}
          onClick={() => {
            if (!template) return;
            const file = botTemplateFile(template);
            downloadBlob(new Blob([file.text], { type: "application/json" }), file.name);
            onDone();
          }}
        >
          {gt`Save template…`}
        </Button>
      </DialogFooter>
    </>
  );
}
