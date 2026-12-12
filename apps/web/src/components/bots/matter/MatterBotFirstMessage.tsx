import {
  botRoles,
  defaultBotInstructions,
  type BotRole,
} from "@t3tools/client-runtime/matter/bot-presets";
import {
  AuthOrchestrationOperateScope,
  PROVIDER_SEND_TURN_MAX_ATTACHMENTS,
  matterBotMainThreadId,
  type ThreadId,
  type EnvironmentId,
  type MatterBotActivity,
  type MatterBotWithActivity,
} from "@t3tools/contracts";
import { Link, useSearch } from "@tanstack/react-router";
import { msg, useGT, useMessages } from "gt-react";
import {
  ArrowUpIcon,
  BookOpenIcon,
  CheckIcon,
  CircleHelpIcon,
  FilesIcon,
  FileTextIcon,
  InboxIcon,
  KeyRoundIcon,
  ListChecksIcon,
  MapIcon,
  PaperclipIcon,
  PencilLineIcon,
  SearchIcon,
  XIcon,
} from "lucide-react";
import { useRef, useState } from "react";

import type { MatterApiConfig } from "../../../addons/matterApi";
import { composerRequiresModifier } from "../../../composer-logic";
import {
  readComposerDraftPrompt,
  useComposerDraftStore,
  useComposerThreadDraft,
} from "../../../composerDraftStore";
import { useEnvironmentSettings } from "../../../hooks/useSettings";
import { randomUUID } from "../../../lib/utils";
import { usePrimaryEnvironmentId } from "../../../state/environments";
import { readEnvironmentScope, useEnvironmentScope } from "../../../state/session";
import { Button } from "../../ui/button";
import { ComposerAttachButton, ComposerAttachInput } from "../../chat/ComposerAttachmentStrip";
import { classifyComposerAttachmentFile } from "../../chat/composerAttachmentFiles";
import { ComposerImageThumbnail } from "../../chat/ComposerImageThumbnail";
import { ComposerSurface, composerMainSurfaceClassName } from "../../chat/ComposerSurface";
import { Spinner } from "../../ui/spinner";
import { toastManager } from "../../ui/toast";
import { MatterBotAvatar } from "./MatterBotAvatar";
import {
  bumpMatterBots,
  isMatterBotRouteMissing,
  matterBotErrorMessage,
  matterBotsApi,
} from "./matterBotsApi";
import {
  type BotFirstFile,
  botFirstDraftRef,
  setBotFirstFiles,
  useBotFirstFiles,
} from "./matterNewBot";

const starters = {
  assistant: [
    {
      label: msg("Plan my day"),
      icon: ListChecksIcon,
      prompt:
        "If you don't have calendar access, ask me when I'm free. Ask what's on my plate today, then help me pick three priorities and make a realistic schedule.",
    },
    {
      label: msg("Draft a reply"),
      icon: PencilLineIcon,
      prompt:
        "Ask what tone I want and have me paste the message if you don't have access to it. Draft a short reply here for me to review. Don't send it.",
    },
  ],
  lead: [
    {
      label: msg("Map the project"),
      icon: MapIcon,
      prompt:
        "Read the project docs and source you have access to. Give me a short tour of the main parts, the files to start with and how to run the tests. Don't change anything.",
    },
    {
      label: msg("Review changes"),
      icon: FileTextIcon,
      prompt:
        "Review the recent changes in this project. Tell me if you lack access to the history. Summarize what changed, flag risks and suggest what to verify next. Cite files and keep the review read-only.",
    },
  ],
  inbox: [
    {
      label: msg("Sort my inbox"),
      icon: InboxIcon,
      prompt:
        "Ask which messages to review. If you don't have inbox access, ask me to paste them here. Group them by what needs a reply today, what can wait and what's just for reference. Leave my inbox unchanged.",
    },
    {
      label: msg("Find deadlines"),
      icon: ListChecksIcon,
      prompt:
        "Ask me for the messages you need access to. List each deadline, who needs what from me and which dates are unclear. Don't send anything or create reminders.",
    },
  ],
  study: [
    {
      label: msg("Quiz me"),
      icon: CircleHelpIcon,
      prompt:
        "Ask what I'm studying and have me share any notes you can't access. Ask one question at a time, wait for my answer and give me a hint if I get stuck.",
    },
    {
      label: msg("Plan a review"),
      icon: BookOpenIcon,
      prompt:
        "Ask about my exam date, available study time and topics. If you lack access to the syllabus, ask me for it. Make a study plan here with extra practice on my weakest topics.",
    },
  ],
  research: [
    {
      label: msg("Find sources"),
      icon: SearchIcon,
      prompt:
        "Ask for my research question. Find three primary sources, link to each and explain what it establishes. If you lack web access, ask me for sources to review.",
    },
    {
      label: msg("Compare sources"),
      icon: FilesIcon,
      prompt:
        "Ask for the sources I want to compare. Tell me which you can access and ask me to paste any missing text. Cite where they agree, where they disagree and what remains uncertain.",
    },
  ],
  custom: [
    {
      label: msg("Check access"),
      icon: KeyRoundIcon,
      prompt:
        "Based on your instructions and available tools, what can you help me with? Tell me what access or information you still need. Don't open files, connect accounts or change anything.",
    },
  ],
};

export function MatterBotStarters({
  role,
  value,
  onChange,
}: {
  role: BotRole;
  value: string;
  onChange: (prompt: string) => void;
}) {
  const m = useMessages();
  const options = starters[role];
  if (value && !options.some((option) => option.prompt === value)) return null;
  return (
    <div className="flex flex-wrap gap-2">
      {options.map(({ icon: Icon, label, prompt }) => {
        const selected = value === prompt;
        return (
          <Button
            key={label}
            type="button"
            variant="outline"
            size="sm-multiline"
            aria-pressed={selected}
            onClick={() => onChange(selected ? "" : prompt)}
          >
            {selected ? <CheckIcon aria-hidden /> : <Icon aria-hidden />}
            {m(label)}
          </Button>
        );
      })}
    </div>
  );
}

export function BotFirstAttachments({
  files,
  onChange,
  showLabel = false,
}: {
  files: BotFirstFile[];
  onChange: (files: BotFirstFile[]) => void;
  showLabel?: boolean;
}) {
  const gt = useGT();
  const picker = useRef<HTMLInputElement>(null);
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-1.5">
      <ComposerAttachInput
        ref={picker}
        onPickFiles={(picked) => {
          const next = [...files, ...picked.map((file) => ({ id: randomUUID(), file }))];
          if (next.length > PROVIDER_SEND_TURN_MAX_ATTACHMENTS) {
            toastManager.add({
              type: "error",
              title: gt`You can attach up to ${{ max: PROVIDER_SEND_TURN_MAX_ATTACHMENTS }} files per message.`,
            });
            return;
          }
          onChange(next);
        }}
      />
      {showLabel ? (
        <Button
          type="button"
          variant="outline"
          size="sm-multiline"
          onClick={() => picker.current?.click()}
        >
          <PaperclipIcon aria-hidden />
          {gt`Attach files`}
        </Button>
      ) : (
        <ComposerAttachButton onOpenPicker={() => picker.current?.click()} />
      )}
      {files.map(({ id, file }) => (
        <div
          key={id}
          // oxlint-disable-next-line shadcn/no-unknown-classes -- mk-chip comes from the Matter kit stylesheet
          className="mk-chip flex min-w-0 max-w-full items-center gap-1.5"
        >
          {classifyComposerAttachmentFile(file) === "image" ? (
            <span className="size-5 shrink-0 overflow-hidden rounded">
              <ComposerImageThumbnail
                file={file}
                alt=""
                className="size-full object-cover"
                fallback={<FileTextIcon aria-hidden />}
              />
            </span>
          ) : (
            <FileTextIcon className="size-4 shrink-0" aria-hidden />
          )}
          <span className="truncate">{file.name}</span>
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            aria-label={gt`Remove ${{ name: file.name }}`}
            onClick={() => onChange(files.filter((item) => item.id !== id))}
          >
            <XIcon aria-hidden />
          </Button>
        </div>
      ))}
    </div>
  );
}

/** A bot whose main chat hasn't started yet: the first message starts it. */
export function MatterBotFirstMessage({
  config,
  bot,
  activity,
  onPrepared,
}: {
  config: MatterApiConfig;
  bot: MatterBotWithActivity;
  activity: MatterBotActivity;
  onPrepared: (threadId: ThreadId) => void;
}) {
  const gt = useGT();
  const primaryId = usePrimaryEnvironmentId();
  const environmentId = useSearch({
    from: "/_chat/bots/matter/$botId",
    select: (search) => search.environmentId,
  });
  const hostId = environmentId ?? primaryId;
  const canOperate = useEnvironmentScope(hostId, AuthOrchestrationOperateScope);
  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto px-6 py-8">
      <div className="my-auto flex flex-col items-center gap-5">
        <div className="flex max-w-md flex-col items-center gap-2 text-center">
          <MatterBotAvatar avatar={bot.avatar} identity={bot.id} activity={activity} size={72} />
          <h2 className="text-lg font-semibold wrap-anywhere">{bot.name}</h2>
          <p className="line-clamp-3 text-sm text-muted-foreground wrap-anywhere">
            {bot.enabled
              ? bot.rolePrompt
              : gt`${{ name: bot.name }} is paused. Turn it back on in Settings → Limits → Active to talk.`}
          </p>
        </div>
        {!canOperate ? (
          <p className="text-sm text-muted-foreground">{gt`Read-only`}</p>
        ) : !bot.enabled ? (
          <Button
            variant="outline"
            render={
              <Link
                to="/bots/matter/$botId"
                params={{ botId: bot.id }}
                search={{ environmentId, tab: "settings" }}
              />
            }
          >
            {gt`Open settings`}
          </Button>
        ) : hostId ? (
          <FirstMessageForm
            config={config}
            bot={bot}
            environmentId={hostId}
            onPrepared={onPrepared}
          />
        ) : null}
      </div>
    </div>
  );
}

function FirstMessageForm({
  config,
  bot,
  environmentId,
  onPrepared,
}: {
  config: MatterApiConfig;
  bot: MatterBotWithActivity;
  environmentId: EnvironmentId;
  onPrepared: (threadId: ThreadId) => void;
}) {
  const gt = useGT();
  const field = useRef<HTMLTextAreaElement>(null);
  const role = botRoles.find(
    ({ value }) => defaultBotInstructions[value] === bot.rolePrompt,
  )?.value;
  const draftRef = botFirstDraftRef(environmentId, bot);
  const text = useComposerThreadDraft(draftRef).prompt;
  const files = useBotFirstFiles(environmentId, bot.id);
  const hasFiles = files.length > 0;
  const setText = (value: string) => useComposerDraftStore.getState().setPrompt(draftRef, value);
  const [sending, setSending] = useState(false);
  const needsModifier = composerRequiresModifier(
    useEnvironmentSettings(environmentId, (settings) => settings.sendShortcut),
    text,
  );
  const canSend = !sending && (hasFiles || text.trim() !== "");
  const send = async () => {
    if (!canSend || !readEnvironmentScope(environmentId, AuthOrchestrationOperateScope)) return;
    setSending(true);
    try {
      if (hasFiles) {
        const target = await matterBotsApi.prepareChat(config, bot.id);
        if (
          !readEnvironmentScope(environmentId, AuthOrchestrationOperateScope) ||
          target.environmentId !== environmentId ||
          target.threadId !== matterBotMainThreadId(bot.id)
        ) {
          toastManager.add({ type: "error", title: gt`Could not open the chat` });
          setSending(false);
          return;
        }
        onPrepared(target.threadId);
      } else {
        await matterBotsApi.message(config, bot.id, text.trim());
        if (readComposerDraftPrompt(draftRef) === text) setText("");
      }
      bumpMatterBots();
    } catch (error) {
      toastManager.add({
        type: "error",
        title: hasFiles ? gt`Could not open the chat` : gt`Could not send the message`,
        description:
          hasFiles && isMatterBotRouteMissing(error)
            ? gt`Check that this bot is active and its computer is running the latest version of Matter.`
            : matterBotErrorMessage(error),
      });
      setSending(false);
    }
  };
  return (
    <form
      className="w-full max-w-lg"
      onSubmit={(event) => {
        event.preventDefault();
        void send();
      }}
    >
      <ComposerSurface.Shell data-matter-composer="">
        <ComposerSurface.Host>
          <div data-chat-composer-main-surface="true" className={composerMainSurfaceClassName()}>
            <div data-chat-composer-surface="true" className="rounded-2xl">
              <div data-chat-composer-body="true" className="px-4 pt-3.5 pb-2">
                <fieldset disabled={sending} className="mb-1 min-w-0">
                  <BotFirstAttachments
                    files={files}
                    onChange={(next) => setBotFirstFiles(environmentId, bot.id, next)}
                  />
                </fieldset>
                <textarea
                  rows={2}
                  className="field-sizing-content block max-h-52 min-h-[2lh] w-full resize-none bg-transparent text-base leading-relaxed text-foreground placeholder:text-muted-foreground focus:outline-none sm:text-sm"
                  ref={field}
                  value={text}
                  autoFocus
                  disabled={sending}
                  maxLength={32000}
                  aria-label={gt`Message ${{ name: bot.name }}`}
                  placeholder={gt`What should ${{ name: bot.name }} work on?`}
                  onChange={(event) => setText(event.target.value)}
                  onKeyDown={(event) => {
                    if (
                      event.key !== "Enter" ||
                      event.nativeEvent.isComposing ||
                      event.keyCode === 229 ||
                      event.shiftKey ||
                      event.altKey ||
                      (needsModifier && !event.metaKey && !event.ctrlKey)
                    )
                      return;
                    event.preventDefault();
                    if (!event.repeat) void send();
                  }}
                />
              </div>
              <div data-chat-composer-footer="true" className="flex items-center gap-2 px-2 pb-2">
                <div className="min-w-0 flex-1">
                  {!sending ? (
                    <MatterBotStarters
                      role={role ?? "custom"}
                      value={text}
                      onChange={(prompt) => {
                        setText(prompt);
                        field.current?.focus();
                      }}
                    />
                  ) : null}
                </div>
                {hasFiles ? (
                  <Button type="submit" disabled={sending}>
                    {sending ? <Spinner size="sm" /> : null}
                    {gt`Continue in chat`}
                  </Button>
                ) : (
                  <button
                    type="submit"
                    aria-label={sending ? gt`Sending…` : gt`Send`}
                    aria-busy={sending || undefined}
                    disabled={!canSend}
                    className="flex size-9 shrink-0 items-center justify-center rounded-full bg-message-action text-message-action-foreground shadow-xs enabled:cursor-pointer hover:bg-message-action-hover disabled:opacity-64 sm:size-8"
                  >
                    {sending ? (
                      <Spinner size="sm" />
                    ) : (
                      <ArrowUpIcon className="size-4" aria-hidden />
                    )}
                  </button>
                )}
              </div>
            </div>
          </div>
        </ComposerSurface.Host>
      </ComposerSurface.Shell>
    </form>
  );
}
