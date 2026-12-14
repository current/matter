import { useGT } from "gt-react";
import { CheckIcon, KeyRoundIcon, XIcon } from "lucide-react";
import { useState } from "react";

import { Button } from "../../../ui/button";
import { CardButton } from "../cards/botCardParts";

/**
 * Pinned over a bot's chat while its computer waits on a sign-in: one row on the chat's column,
 * "Sign in to acme.com · Take control". Once the site is clear again it says Signed in until dismissed.
 * Usage: `<MatterBotSignInCard botName site={signInSite ?? null} onTakeOver={...} />`.
 */
export function MatterBotSignInCard({
  botName,
  site,
  hidden = false,
  onTakeOver,
}: {
  botName: string;
  /** The site waiting for a sign-in, or null once it is clear. */
  site: string | null;
  /** The stage already shows the computer: the card steps aside, keeping its state. */
  hidden?: boolean;
  onTakeOver: () => void;
}) {
  const gt = useGT();
  const [last, setLast] = useState(site);
  const [done, setDone] = useState<string | null>(null);
  if (last !== site) {
    setLast(site);
    setDone(site === null ? last : null);
  }
  if (hidden || (!site && !done)) return null;
  const shown = site ?? done ?? "";
  return (
    <div className="chat-composer-lane shrink-0 py-2">
      <section
        data-matter-bot-card=""
        data-kind="connect"
        data-matter-sign-in=""
        data-state={site ? "open" : "done"}
        role={site ? undefined : "status"}
        className="mx-auto max-w-(--chat-content-max-width)"
      >
        <header data-mbc-header="">
          <span data-mbc-glyph="" aria-hidden>
            {site ? <KeyRoundIcon /> : <CheckIcon />}
          </span>
          <span data-mbc-heading="">
            <span data-mbc-title="" dir="auto">
              {site ? gt`Sign in to ${{ site: shown }}` : gt`Signed in to ${{ site: shown }}`}
            </span>
            <span data-mbc-subtitle="">
              {site
                ? gt`Take control of ${{ name: botName }}'s browser, sign in, then give it back.`
                : gt`${{ name: botName }} has its computer back.`}
            </span>
          </span>
          {site ? (
            <CardButton variant="primary" onClick={onTakeOver}>
              {gt`Take control`}
            </CardButton>
          ) : (
            <Button
              variant="ghost"
              size="icon-xs"
              data-mbc-dismiss=""
              aria-label={gt({ context: "button that dismisses a card" })`Dismiss`}
              onClick={() => setDone(null)}
            >
              <XIcon />
            </Button>
          )}
        </header>
      </section>
    </div>
  );
}
