/* oxlint-disable shadcn/no-unknown-classes -- the `mcb-*` classes come from matterCrewSidebar.css, which loads outside Tailwind. */
import { Link, useLocation } from "@tanstack/react-router";
import { useGT } from "gt-react";

import { useMatterPresence } from "../../lib/matterPresence";
import { MatterLiveText } from "../matter/MatterLiveText";
import { attachSidebarRowMotion } from "../sidebar/matter/matterSidebarMotion";
import { BotInboxGlyph } from "../sidebar/matter/MatterTimelineIcons";
import { useSidebarMobile } from "../ui/sidebar";
import { type NeedsYouWebEntry, useNeedsYou } from "./needsYouStore";

import "../sidebar/matter/matterCrewSidebar.css";

/** Where what waits comes from: "Chats · Decisions". */
function useSources() {
  const gt = useGT();
  return (entries: ReadonlyArray<NeedsYouWebEntry>) => {
    const kinds = new Set(entries.map(({ kind }) => kind));
    return [
      kinds.has("chat") ? gt`Chats` : null,
      kinds.has("bot") || kinds.has("waitingBot") ? gt`Bots` : null,
      kinds.has("decision") ? gt`Decisions` : null,
      kinds.has("question") || kinds.has("run") ? gt`Workflows` : null,
    ]
      .filter(Boolean)
      .join(" · ");
  };
}

/**
 * The way to the Needs you page from the thread list, while something waits that the sidebar itself
 * has no row for: a bot's card or request, a decision or a workflow.
 */
export function NeedsYouSidebarRow() {
  const gt = useGT();
  const sourcesOf = useSources();
  const waiting = useNeedsYou()?.feed.waiting ?? [];
  const active = useLocation({ select: ({ pathname }) => pathname === "/needs-you" });
  const { isMobile, setOpenMobile } = useSidebarMobile();
  const shown = waiting.some(({ kind }) => kind !== "chat" && kind !== "waitingBot");
  const presence = useMatterPresence(
    shown ? [{ count: waiting.length, sources: sourcesOf(waiting) }] : [],
    () => "needs-you",
  );
  if (presence.entries.length === 0) return null;
  return (
    <ul className="mfs-crew">
      {presence.entries.map(({ key, item, phase }) => {
        const leaving = phase === "exit";
        const end = (ended: "enter" | "exit") =>
          ended === "exit" ? presence.exited(key) : presence.entered(key);
        return (
          <li
            key={key}
            ref={(element) =>
              attachSidebarRowMotion(element, phase, "mcb-row-open", "mcb-row-close", end)
            }
            className="mcb-item"
            data-presence={phase === "steady" ? undefined : phase}
            inert={leaving || undefined}
            onAnimationEnd={(event) => {
              if (
                event.target === event.currentTarget &&
                phase !== "steady" &&
                event.animationName === (phase === "enter" ? "mcb-row-open" : "mcb-row-close")
              ) {
                end(phase);
              }
            }}
          >
            <div className="mcb-clip">
              <Link
                to="/needs-you"
                className="mcb-row"
                aria-current={active ? "page" : undefined}
                aria-label={[gt`Needs you, ${{ count: item.count }} waiting`, item.sources].join(
                  ", ",
                )}
                onClick={() => {
                  if (isMobile) setOpenMobile(false);
                }}
              >
                <span className="mcb-tile" data-tone="needs" aria-hidden>
                  <BotInboxGlyph />
                </span>
                <span className="mcb-txt">
                  <span className="mcb-l1">
                    <span className="mcb-n">{gt`Needs you`}</span>
                    <span className="mcb-st" aria-hidden>
                      <MatterLiveText
                        className="mcb-count"
                        text={item.count > 99 ? "99+" : String(item.count)}
                        hold={leaving}
                      />
                    </span>
                  </span>
                  <span className="mcb-l2">
                    <MatterLiveText text={item.sources} hold={leaving} />
                  </span>
                </span>
              </Link>
            </div>
          </li>
        );
      })}
    </ul>
  );
}
