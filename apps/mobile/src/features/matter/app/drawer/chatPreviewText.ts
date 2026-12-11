import { msg, part, plural } from "gt-react-native";

import type { MessageResolver } from "../../../../i18n/messages";
import type { ChatPreview } from "./chatPreview";

/**
 * Line two's words for a chat, as the sidebar and the widgets say them; null leaves the row one
 * line, its mark carrying the state.
 */
export function chatPreviewText(preview: ChatPreview, resolve: MessageResolver): string | null {
  switch (preview.kind) {
    case "reply":
      return preview.text;
    case "approval":
      return resolve(msg`Needs your approval`);
    case "question":
      return resolve(msg`Has a question for you`);
    case "guest":
      return resolve(msg`A guest is waiting for you`);
    case "subagent":
      return resolve(msg`A subagent needs you`);
    case "limited":
      return resolve(msg`Paused at its usage limit`);
    case "plan":
      return resolve(msg`Plan ready for review`);
    case "failed":
      return preview.error === null
        ? resolve(msg`Couldn’t finish`)
        : resolve(msg`Couldn’t finish: ${{ error: preview.error }}`);
    case "waiting": {
      const { subagents, commands, other } = preview;
      if (subagents > 0 && commands === 0 && other === 0) {
        const count = subagents;
        return resolve(
          msg`${plural(
            { count },
            {
              one: part`Waiting on a subagent`,
              other: part`Waiting on ${{ count }} subagents`,
            },
          )}`,
        );
      }
      if (commands > 0 && subagents === 0 && other === 0) {
        const count = commands;
        return resolve(
          msg`${plural(
            { count },
            {
              one: part`Waiting on a command`,
              other: part`Waiting on ${{ count }} commands`,
            },
          )}`,
        );
      }
      return resolve(msg`Waiting on background work`);
    }
    case "starting":
      return resolve(msg`Starting…`);
    case "queued":
      return resolve(msg({ context: "a chat's next run waits its turn to start" })`Queued`);
    case "finishing":
      return resolve(msg`Wrapping up…`);
    case "responding":
      return preview.provider === null
        ? resolve(msg`Responding…`)
        : resolve(msg`${{ provider: preview.provider }} is responding…`);
    case "none":
      return null;
  }
}
