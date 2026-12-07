import type { MatterBotActivity, MatterBotWithActivity } from "@t3tools/contracts";
import { T, useGT } from "gt-react";
import { useState } from "react";

import type { MatterApiConfig } from "../../../addons/matterApi";
import { Button } from "../../ui/button";
import { Textarea } from "../../ui/textarea";
import { toastManager } from "../../ui/toast";
import { MatterBotAvatar } from "./MatterBotAvatar";
import { bumpMatterBots, matterBotErrorMessage, matterBotsApi } from "./matterBotsApi";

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
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const send = async () => {
    if (sending || text.trim() === "") return;
    setSending(true);
    try {
      await matterBotsApi.message(config, bot.id, text.trim());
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
    <div className="flex flex-1 flex-col items-center justify-center gap-5 px-6 pb-16">
      <MatterBotAvatar avatar={bot.avatar} identity={bot.id} activity={activity} size={72} />
      <div className="flex flex-col items-center gap-1 text-center">
        <h2 className="font-semibold text-lg">{bot.name}</h2>
        <p className="max-w-sm text-muted-foreground text-sm">
          <T>Send a first message to start this bot's chat.</T>
        </p>
      </div>
      <form
        className="flex w-full max-w-md flex-col gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          void send();
        }}
      >
        <Textarea
          value={text}
          autoFocus
          aria-label={gt`Message ${{ name: bot.name }}`}
          placeholder={gt`What should ${{ name: bot.name }} work on?`}
          className="min-h-20"
          onChange={(event) => setText(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) void send();
          }}
        />
        <Button type="submit" className="self-end" disabled={sending || text.trim() === ""}>
          {sending ? gt`Sending…` : gt`Send`}
        </Button>
      </form>
    </div>
  );
}
