import { msg, part, plural } from "gt-react-native";

import type { MessageResolver } from "../../../../i18n/messages";
import type { ChatPreview } from "./chatPreview";

/** Localized live subagent count phrase ("1 subagent" / "2 subagents"). */
export function subagentCountText(count: number, resolve: MessageResolver): string {
  return resolve(
    msg`${plural(
      { count },
      {
        one: part`${{ count }} subagent`,
        other: part`${{ count }} subagents`,
      },
    )}`,
  );
}

function joinWithAnd(parts: ReadonlyArray<string>, resolve: MessageResolver): string {
  if (parts.length <= 1) return parts.join("");
  return resolve(msg`${{ items: parts.slice(0, -1).join(", ") }} and ${{ last: parts.at(-1)! }}`);
}

function withSubagents(
  base: string,
  subagents: number | undefined,
  resolve: MessageResolver,
): string {
  return subagents && subagents > 0 ? `${base} · ${subagentCountText(subagents, resolve)}` : base;
}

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
    case "decision": {
      const count = preview.count;
      return resolve(
        msg`${plural(
          { count },
          {
            one: part`${{ count }} decision`,
            other: part`${{ count }} decisions`,
          },
        )}`,
      );
    }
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
      if (subagents > 0 || (commands > 0 && other > 0)) {
        const parts: string[] = [];
        if (subagents > 0) parts.push(subagentCountText(subagents, resolve));
        if (commands > 0) {
          parts.push(
            resolve(
              msg`${plural(
                { count: commands },
                {
                  one: part`${{ count: commands }} command`,
                  other: part`${{ count: commands }} commands`,
                },
              )}`,
            ),
          );
        }
        if (other > 0) {
          parts.push(
            resolve(
              msg`${plural(
                { count: other },
                {
                  one: part`${{ count: other }} background task`,
                  other: part`${{ count: other }} background tasks`,
                },
              )}`,
            ),
          );
        }
        return resolve(msg`Waiting on ${{ groups: joinWithAnd(parts, resolve) }}`);
      }
      return resolve(msg`Waiting on background work`);
    }
    case "starting":
      return withSubagents(resolve(msg`Starting…`), preview.subagents, resolve);
    case "queued":
      return withSubagents(
        resolve(msg({ context: "a chat's next run waits its turn to start" })`Queued`),
        preview.subagents,
        resolve,
      );
    case "finishing":
      return withSubagents(resolve(msg`Wrapping up…`), preview.subagents, resolve);
    case "responding":
      return withSubagents(
        preview.provider === null
          ? resolve(msg`Responding…`)
          : resolve(msg`${{ provider: preview.provider }} is responding…`),
        preview.subagents,
        resolve,
      );
    case "none":
      return null;
  }
}
