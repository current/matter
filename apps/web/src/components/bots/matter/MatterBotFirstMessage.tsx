import {
  AuthOrchestrationOperateScope,
  type EnvironmentId,
  type MatterBotActivity,
  type MatterBotWithActivity,
} from "@t3tools/contracts";
import { Link, useSearch } from "@tanstack/react-router";
import { msg, useGT, useMessages } from "gt-react";
import { CheckIcon, FileTextIcon, ListChecksIcon, MapIcon, PencilLineIcon } from "lucide-react";
import { useRef, useState } from "react";

import type { MatterApiConfig } from "../../../addons/matterApi";
import { composerRequiresModifier } from "../../../composer-logic";
import {
  readComposerDraftPrompt,
  useComposerDraftStore,
  useComposerThreadDraft,
} from "../../../composerDraftStore";
import { useEnvironmentSettings } from "../../../hooks/useSettings";
import { usePrimaryEnvironmentId } from "../../../state/environments";
import { readEnvironmentScope, useEnvironmentScope } from "../../../state/session";
import { Button } from "../../ui/button";
import { Textarea } from "../../ui/textarea";
import { toastManager } from "../../ui/toast";
import { MatterBotAvatar } from "./MatterBotAvatar";
import { bumpMatterBots, matterBotErrorMessage, matterBotsApi } from "./matterBotsApi";
import { botFirstDraftRef, type BotRole } from "./matterNewBot";

const starters = {
  assistant: [
    {
      label: msg("Plan my day"),
      icon: ListChecksIcon,
      prompt:
        "Ask me what's on my plate today and when I'm free. Then help me pick three priorities and make a realistic schedule.",
    },
    {
      label: msg("Draft a reply"),
      icon: PencilLineIcon,
      prompt:
        "Ask me for the message I'm replying to and the tone I want. Draft a short reply here for me to review. Don't send it.",
    },
  ],
  lead: [
    {
      label: msg("Map the project"),
      icon: MapIcon,
      prompt:
        "Read the project docs and source. Give me a short tour of the main parts, the files to start with and how to run the tests. Don't change anything.",
    },
    {
      label: msg("Review changes"),
      icon: FileTextIcon,
      prompt:
        "Review the recent changes in this project. Summarize what changed, flag risks and suggest what to verify next. Cite files and keep the review read-only.",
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

/** A bot whose main chat hasn't started yet: the first message starts it. */
export function MatterBotFirstMessage({
  config,
  bot,
  activity,
}: {
  config: MatterApiConfig;
  bot: MatterBotWithActivity;
  activity: MatterBotActivity;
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
          <FirstMessageForm config={config} bot={bot} environmentId={hostId} />
        ) : null}
      </div>
    </div>
  );
}

function FirstMessageForm({
  config,
  bot,
  environmentId,
}: {
  config: MatterApiConfig;
  bot: MatterBotWithActivity;
  environmentId: EnvironmentId;
}) {
  const gt = useGT();
  const field = useRef<HTMLTextAreaElement>(null);
  const draftRef = botFirstDraftRef(environmentId, bot);
  const text = useComposerThreadDraft(draftRef).prompt;
  const setText = (value: string) => useComposerDraftStore.getState().setPrompt(draftRef, value);
  const [sending, setSending] = useState(false);
  const needsModifier = composerRequiresModifier(
    useEnvironmentSettings(environmentId, (settings) => settings.sendShortcut),
    text,
  );
  const canSend = !sending && text.trim() !== "";
  const send = async () => {
    if (!canSend || !readEnvironmentScope(environmentId, AuthOrchestrationOperateScope)) return;
    setSending(true);
    try {
      await matterBotsApi.message(config, bot.id, text.trim());
      if (readComposerDraftPrompt(draftRef) === text) setText("");
      bumpMatterBots();
    } catch (error) {
      toastManager.add({
        type: "error",
        title: gt`Could not send the message`,
        description: matterBotErrorMessage(error),
      });
      setSending(false);
    }
  };
  return (
    <form
      className="flex w-full max-w-lg flex-col gap-3"
      onSubmit={(event) => {
        event.preventDefault();
        void send();
      }}
    >
      <Textarea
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
      <div className="flex flex-wrap items-center gap-2">
        {!sending ? (
          <MatterBotStarters
            role={bot.projectId ? "lead" : "assistant"}
            value={text}
            onChange={(prompt) => {
              setText(prompt);
              field.current?.focus();
            }}
          />
        ) : null}
        <div className="ms-auto">
          <Button type="submit" disabled={!canSend}>
            {sending ? gt`Sending…` : gt`Send`}
          </Button>
        </div>
      </div>
    </form>
  );
}
