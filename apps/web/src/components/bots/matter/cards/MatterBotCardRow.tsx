import type { MatterBotCardRef } from "@t3tools/contracts/matterBotCards";
import type { OrchestrationV2TurnItem } from "@t3tools/contracts/orchestrationV2";
import { useGT } from "gt-react";
import { useEffect } from "react";

import { onDemand } from "../../../../lib/matterOnDemand";
import { ChatCard, ChatCardHeader } from "../rakazo/ChatCard";
import { KIND_GLYPH, kindLabel } from "./botCardParts";
import { matterBotCardOfItem } from "./matterBotCardEntry";
import { useBotCard } from "./useBotCard";
import { useBotCardHost } from "./useBotCardHost";

/** The drawn card. Every kind's view loads with the first card a chat shows. */
const LiveBotCard = onDemand(() => import("./MatterBotCard").then((module) => module.LiveCard));

/** A card tool's row in the timeline, drawn as its card. */
export function MatterBotCardRow({ item }: { readonly item: OrchestrationV2TurnItem }) {
  const ref = matterBotCardOfItem(item);
  return ref ? <MatterBotCard cardRef={ref} /> : null;
}

function MatterBotCard({ cardRef }: { readonly cardRef: MatterBotCardRef }) {
  const gt = useGT();
  const host = useBotCardHost();
  const { card, load } = useBotCard(host.config, host.botId, cardRef.cardId);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- loads the card's code beside its data, so the placeholder shows once
  useEffect(() => void LiveBotCard.preload(), []);
  if (load === "missing" && !(card && host.config && host.botId)) return null;
  const Glyph = KIND_GLYPH[cardRef.kind];
  const note =
    load === "error" || !host.config || !host.botId ? gt`Couldn't load this card.` : null;
  const placeholder = (
    <ChatCard
      role="region"
      data-matter-bot-card=""
      data-kind={cardRef.kind}
      data-load={load}
      aria-label={kindLabel(cardRef.kind, gt)}
      aria-busy={note === null || undefined}
    >
      <ChatCardHeader
        icon={<Glyph className="size-4" aria-hidden />}
        label={kindLabel(cardRef.kind, gt)}
      />
      {note ? <p data-mbc-note="">{note}</p> : <div data-mbc-skeleton="" aria-hidden />}
    </ChatCard>
  );
  if (!card || !host.config || !host.botId) return placeholder;
  return (
    <LiveBotCard
      card={card}
      config={host.config}
      botId={host.botId}
      environmentId={host.environmentId}
      canOperate={host.canOperate}
      fallback={placeholder}
    />
  );
}
