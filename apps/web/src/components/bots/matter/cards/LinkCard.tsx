import { ExternalLinkIcon } from "lucide-react";

import type { BotCardViewProps } from "./botCardParts";

/** A page the bot points to; opens in the browser. */
export function LinkCard({ card }: BotCardViewProps<"link">) {
  const { url, description } = card.payload;
  let host = url;
  try {
    host = new URL(url).host;
  } catch {
    // The contract checks the scheme; a URL the browser can't parse shows as written.
  }
  return (
    <div data-mbc-body="">
      <a data-mbc-link="" href={url} target="_blank" rel="noopener noreferrer">
        <span data-mbc-link-text="">
          {description ? (
            <span data-mbc-link-description="" dir="auto">
              {description}
            </span>
          ) : null}
          <span data-mbc-link-host="" dir="ltr">
            {host}
          </span>
        </span>
        <ExternalLinkIcon aria-hidden />
      </a>
    </div>
  );
}
