import { faviconUrlForOrigin } from "@t3tools/shared/favicon";
import { useGT } from "gt-react";
import { ExternalLinkIcon, LinkIcon } from "lucide-react";

import type { BotCardViewProps } from "./botCardParts";
import { hostOf, RemoteImage } from "./botResultParts";

/** A page the bot points to, as a preview of what it read there; opens in the browser. */
export function LinkCard({ card }: BotCardViewProps<"link">) {
  const gt = useGT();
  const { url, description, title, imageUrl } = card.payload;
  const faviconUrl = card.payload.faviconUrl ?? faviconUrlForOrigin(url);
  const host = hostOf(url);
  const rich = Boolean(title || imageUrl);
  return (
    <div data-mbc-body="">
      <a
        data-mbc-link=""
        data-rich={rich ? "" : undefined}
        href={url}
        target="_blank"
        rel="noopener noreferrer"
        aria-label={gt`${{ title: title ?? description ?? host }}, opens ${{ host }}`}
      >
        {imageUrl ? <RemoteImage src={imageUrl} ratio="1.91 / 1" /> : null}
        <span data-mbc-link-row="">
          {faviconUrl ? (
            <RemoteImage src={faviconUrl} ratio="1" fallback={<LinkIcon aria-hidden />} />
          ) : null}
          <span data-mbc-link-text="">
            {title ? (
              <span data-mbc-link-title="" dir="auto">
                {title}
              </span>
            ) : null}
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
        </span>
      </a>
    </div>
  );
}
