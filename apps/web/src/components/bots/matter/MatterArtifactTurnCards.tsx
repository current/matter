import { extractReplyExcerpt } from "@t3tools/client-runtime/matter/message-reply";
import type {
  MatterBotArtifact,
  MatterBotArtifactTurn,
} from "@t3tools/contracts/matterBotArtifacts";
import { useGT } from "gt-react";
import { createContext, use } from "react";

import type { MatterApiConfig } from "../../../addons/matterApi";
import { ArtifactCard } from "../../artifacts/ArtifactCard";
import { MatterBotArtifactCardShare } from "./MatterBotArtifactShare";

interface TurnCard {
  item: MatterBotArtifact;
  turn: MatterBotArtifactTurn;
}

export function artifactCardsByRun(items: readonly MatterBotArtifact[] | undefined) {
  const result = new Map<string, TurnCard[]>();
  for (const item of items ?? []) {
    for (const turn of item.turns ?? []) {
      const cards = result.get(turn.runId) ?? [];
      cards.push({ item, turn });
      result.set(turn.runId, cards);
    }
  }
  return result;
}

export const ArtifactChatContext = createContext<{
  cards: ReadonlyMap<string, readonly TurnCard[]>;
  editing: boolean;
  /** Absent for a viewer who may not share. */
  sharing?: { config: MatterApiConfig; botId: string; onChanged: () => void } | undefined;
  onOpen: (item: MatterBotArtifact, version: number, origin?: "files") => void;
} | null>(null);

export function MatterArtifactTurnCards({ runId }: { runId: string | null | undefined }) {
  const chat = use(ArtifactChatContext);
  const cards = runId && chat?.cards.get(runId);
  if (!chat || !cards) return null;
  return (
    <div className="my-3 flex max-w-xl flex-col gap-2">
      {cards.map(({ item, turn }) => (
        <TurnArtifactCard key={item.id} item={item} turn={turn} />
      ))}
    </div>
  );
}

function TurnArtifactCard({ item, turn }: TurnCard) {
  const gt = useGT();
  const chat = use(ArtifactChatContext);
  if (!chat) return null;
  const { sharing } = chat;
  return (
    <ArtifactCard
      kind={item.kind}
      title={turn.title}
      version={turn.version}
      excerpt={extractReplyExcerpt(turn.excerpt, 180)}
      note={item.botReadOnly ? gt`Read-only for bot` : undefined}
      onOpen={() => chat.onOpen(item, turn.version)}
      share={sharing ? <MatterBotArtifactCardShare {...sharing} item={item} /> : null}
    >
      {chat.editing || item.version > turn.version ? (
        <button
          type="button"
          className="w-full border-t px-3 py-2 text-start text-xs font-medium hover:bg-accent/50"
          onClick={() => chat.onOpen(item, item.version)}
        >
          {chat.editing
            ? gt`Return to draft`
            : gt`Open latest version (${{ version: item.version }})`}
        </button>
      ) : null}
    </ArtifactCard>
  );
}
