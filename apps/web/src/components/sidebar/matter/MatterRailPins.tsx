/* oxlint-disable shadcn/no-unknown-classes -- the `mcb-*`, `mrp-*` and `msr-*` classes come from the fork stylesheets matterCrewSidebar.css and matter/sidebar-rail.css, which load outside Tailwind. */
import {
  matterPinnedThreads,
  timelineRowState,
  type MatterTimelineRowState,
} from "@t3tools/client-runtime/matter/timeline-feed";
import { useGT } from "gt-react";
import {
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useState,
  useSyncExternalStore,
  type CSSProperties,
  type RefObject,
} from "react";

import { openContextMenuFromKeyboard } from "../../../contextMenuSource";
import { useMediaQuery } from "../../../hooks/useMediaQuery";
import {
  attachPresenceMotion,
  useMatterPresence,
  type MatterPresencePhase,
} from "../../../lib/matterPresence";
import { observeResize } from "../../../lib/observeResize";
import { MatterLiveText } from "../../matter/MatterLiveText";
import { ProjectFavicon, type ProjectFaviconProject } from "../../ProjectFavicon";
import { crewRailSlots } from "./MatterCrewBots";
import { indexChildrenByParent, parentsWithNeedsChild } from "./matterFinalSidebar.logic";
import { railPinSlots, railPinTags } from "./matterRailPins.logic";
import type { MatterThreadItem } from "./matterSidebar.logic";
import { menuAnchorOf } from "./MatterSidebarActions.matter";
import { endWithoutPresenceTransition, onPresenceTransitionEnd } from "./matterSidebarMotion";
import { MatterTip } from "./MatterSidebarParts";
import { useMatterTimelineSort } from "./matterSidebarStore";
import { warmThreadOnPress } from "./matterThreadPressPrefetch";
import { MatterProviderMark } from "./MatterRailParts";
import { needsLabel } from "./MatterTimelineSidebar";
import type { MatterMenuAnchor, MatterSidebarModel } from "./useMatterSidebarModel";

type NeedsState = Extract<MatterTimelineRowState, { tone: "needs" }>;

type RailPinState =
  | { readonly tone: "needs"; readonly kind: NeedsState["kind"]; readonly count: number }
  | { readonly tone: "running" | "background" | "failed" | "unread" };

interface RailPin extends Pick<
  MatterThreadItem,
  "key" | "ref" | "title" | "projectKey" | "projectName" | "driver"
> {
  readonly project: ProjectFaviconProject | null;
  readonly state: RailPinState | null;
  readonly active: boolean;
  /** Cloud sessions and threads still being created have nothing to warm on press. */
  readonly warmable: boolean;
}

interface RailPinActions {
  readonly open: (key: string) => void;
  readonly menu: (key: string, anchor: MatterMenuAnchor) => void;
}

// Module state: the rail reads the mounted sidebar's pins rather than its own copy of every
// thread, and only hears of a change that shows on it.
let railPins: ReadonlyArray<RailPin> | null = null;
let railPinsContent = "";
let railPinActions: RailPinActions | null = null;
const railPinListeners = new Set<() => void>();

function setRailPins(pins: ReadonlyArray<RailPin> | null, content: string) {
  if (content === railPinsContent) return;
  railPins = pins;
  railPinsContent = content;
  for (const listener of railPinListeners) listener();
}

function useRailPins() {
  return useSyncExternalStore(
    (listener) => {
      railPinListeners.add(listener);
      return () => railPinListeners.delete(listener);
    },
    () => railPins,
  );
}

function pinState(state: MatterTimelineRowState, unread: boolean): RailPinState | null {
  if (state.tone === "needs") return { tone: "needs", kind: state.kind, count: state.count ?? 1 };
  if (state.tone === "idle") return unread ? { tone: "unread" } : null;
  return { tone: state.tone };
}

/** Hands the closed sidebar's rail the open sidebar's pinned threads and their row actions. */
export function usePublishRailPins(model: MatterSidebarModel) {
  const [sort] = useMatterTimelineSort();
  const needsChildParents = parentsWithNeedsChild(indexChildrenByParent(model.children));
  const pins = matterPinnedThreads(model.items).map((item): RailPin => {
    const group = model.projects.find((project) => project.key === item.projectKey)?.group;
    return {
      key: item.key,
      ref: item.ref,
      title: item.title,
      projectKey: item.projectKey,
      projectName: item.projectName,
      driver: item.driver,
      project:
        group === undefined
          ? null
          : {
              environmentId: group.environmentId,
              workspaceRoot: group.workspaceRoot,
              title: group.title,
              faviconPath: group.faviconPath,
              projectIcon: group.projectIcon,
            },
      state: pinState(
        timelineRowState(item, {
          childNeedsYou: needsChildParents.has(item.key),
          sort,
          nowMs: model.nowMs,
        }),
        item.unread,
      ),
      active: item.key === model.activeThreadKey,
      warmable: item.cloud == null && item.launching !== true,
    };
  });
  // Until the first threads load there is nothing to show, which is not the same as no pins: a
  // list that starts empty would play every pin in.
  const content = model.items.length === 0 && railPins === null ? "" : JSON.stringify(pins);
  const publish = useEffectEvent(() => setRailPins(pins, content));
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- publishes the pins to the module store the closed sidebar's rail reads
  useEffect(() => {
    if (content !== "") publish();
  }, [content]);
  const withItem = useEffectEvent((key: string, run: (item: MatterThreadItem) => void) => {
    const item = model.items.find((candidate) => candidate.key === key);
    if (item !== undefined) run(item);
  });
  const open = useEffectEvent((item: MatterThreadItem) => model.actions.openThread(item));
  const menu = useEffectEvent((item: MatterThreadItem, anchor: MatterMenuAnchor) =>
    model.actions.openThreadMenu(item, anchor),
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- registers the row actions the closed sidebar's rail calls
  useEffect(() => {
    const actions: RailPinActions = {
      open: (key) => withItem(key, (item) => open(item)),
      menu: (key, anchor) => withItem(key, (item) => menu(item, anchor)),
    };
    railPinActions = actions;
    return () => {
      if (railPinActions !== actions) return;
      railPinActions = null;
      setRailPins(null, "");
    };
  }, []);
}

function useRailPinWords() {
  const gt = useGT();
  return (pin: RailPin): string[] => {
    const words = pin.projectName === null ? [] : [pin.projectName];
    switch (pin.state?.tone) {
      case "needs":
        words.push(gt`Needs you: ${{ reason: needsLabel(pin.state.kind, gt, pin.state.count) }}`);
        break;
      case "running":
        words.push(gt({ context: "a thread's agent is running now" })`Working`);
        break;
      case "background":
        words.push(
          gt({
            context: "a thread's agent resumes by itself once its background work ends",
          })`Waiting`,
        );
        break;
      case "failed":
        words.push(gt`Failed`);
        break;
      case "unread":
        words.push(gt`Unread`);
        break;
    }
    return words;
  };
}

function RailPinFace({
  pin,
  tag,
  leaving,
}: {
  pin: RailPin;
  tag: string | null;
  leaving: boolean;
}) {
  const mark = useMatterPresence(pin.state === null ? [] : [pin.state.tone], () => "dot");
  return (
    <span
      className="mcb-face mrp-face"
      style={{ "--mcb-size": "18px" } as CSSProperties}
      data-cut={mark.entries.length > 0 ? "dot" : undefined}
      data-matter-morph-id={leaving ? undefined : `thread:${pin.key}`}
      aria-hidden
    >
      <span className="mcb-art">
        {pin.project !== null ? (
          <ProjectFavicon project={pin.project} className="size-4.5" />
        ) : (
          <MatterProviderMark driver={pin.driver} />
        )}
      </span>
      {tag !== null ? <span className="mrp-tag">{tag}</span> : null}
      {mark.entries.map(({ key, item, phase }) => {
        const done = () => (phase === "exit" ? mark.exited(key) : mark.entered(key));
        return (
          <span
            key={key}
            ref={(element) => endWithoutPresenceTransition(element, phase, done)}
            className="mcb-badge mcb-pop"
            data-tone={item}
            data-presence={phase === "steady" ? undefined : phase}
            onTransitionEnd={(event) => onPresenceTransitionEnd(event, phase, done)}
            onTransitionCancel={(event) => onPresenceTransitionEnd(event, phase, done)}
          />
        );
      })}
    </span>
  );
}

/** The presence props the rail's faces, separators and counts share (matterCrewSidebar.css). */
function railPresence(
  phase: MatterPresencePhase,
  names: { readonly enter: string; readonly exit: string },
  onEnd: (phase: "enter" | "exit") => void,
) {
  const moving = phase === "enter" || phase === "exit" ? phase : null;
  return {
    ref: (element: HTMLElement | null) =>
      attachPresenceMotion(
        element,
        moving === "enter" ? "open" : moving === "exit" ? "close" : null,
        moving === null ? names.exit : names[moving],
        moving === null ? undefined : () => onEnd(moving),
      ),
    "data-presence": moving ?? undefined,
    onAnimationEnd: (event: React.AnimationEvent) => {
      if (event.target !== event.currentTarget || moving === null) return;
      if (event.animationName === names[moving]) onEnd(moving);
    },
  };
}

const FACE_MOTION = { enter: "mcb-rail-open", exit: "mcb-rail-close" } as const;
const SEP_MOTION = { enter: "mcb-rail-sep-in", exit: "mcb-rail-sep-out" } as const;

/**
 * The rail's height for its buttons, without its padding or Settings while it shows Settings. Call
 * it from the component that renders the rail: a child's layout effects run before the ref is set.
 */
export function useRailRoom(railRef: RefObject<HTMLElement | null>): number | null {
  const [room, setRoom] = useState<number | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- measures the rail, whose height follows the window and the status bar
  useLayoutEffect(() => {
    const rail = railRef.current;
    if (rail === null) return;
    const measure = () => {
      const settings = rail.querySelector<HTMLElement>(".msr-set")?.offsetHeight ?? 0;
      const height = rail.clientHeight - 14 - (settings > 0 ? settings + 2 : 0);
      // In steps, so a window being resized doesn't render the rail for every pixel.
      setRoom(height - (height % 8));
    };
    measure();
    return observeResize(rail, measure);
  }, [railRef]);
  return room;
}

/** The closed sidebar's pinned threads, in the Timeline's Pinned order, under the bots. */
export function MatterRailPins(props: {
  /** `useRailRoom`'s height; null until the rail has been measured. */
  room: number | null;
  /** The buttons between the rail's first separator and Crew. */
  pageCount: number;
  crewCount: number;
  onMore: () => void;
}) {
  const pins = useRailPins();
  const room = props.room;
  // The list mounts with what fits, since a pin that joins it later plays in.
  return pins === null || room === null ? null : (
    <RailPinsList
      pins={pins}
      room={room}
      pageCount={props.pageCount}
      crewCount={props.crewCount}
      onMore={props.onMore}
    />
  );
}

function RailPinsList({
  pins,
  room,
  pageCount,
  crewCount,
  onMore,
}: Omit<Parameters<typeof MatterRailPins>[0], "room"> & {
  pins: ReadonlyArray<RailPin>;
  room: number;
}) {
  const gt = useGT();
  const wordsOf = useRailPinWords();
  const short = useMediaQuery("(max-height: 640px)");
  const slots = railPinSlots({
    room,
    pageCount,
    crewSlots: crewRailSlots(crewCount, short),
  });
  const shown = pins.length <= slots ? pins : pins.slice(0, Math.max(0, slots - 1));
  const rest = slots > 0 ? pins.length - shown.length : 0;
  const tags = railPinTags(shown);
  const sepPresence = useMatterPresence(shown.length + rest > 0 ? ["sep"] : [], (key) => key);
  const pinPresence = useMatterPresence(shown, (pin) => pin.key);
  const morePresence = useMatterPresence(rest > 0 ? [rest] : [], () => "more");
  return (
    <>
      {sepPresence.entries.map(({ key, phase }) => (
        <span
          key={key}
          {...railPresence(phase, SEP_MOTION, (ended) =>
            ended === "exit" ? sepPresence.exited(key) : sepPresence.entered(key),
          )}
          className="msr-sep mcb-rail-sep"
          aria-hidden
        />
      ))}
      {pinPresence.entries.map(({ key, item: pin, phase }) => {
        const leaving = phase === "exit";
        const words = [pin.title, ...wordsOf(pin)];
        return (
          <MatterTip key={key} label={words.join(" · ")} side="right">
            <button
              type="button"
              {...railPresence(phase, FACE_MOTION, (ended) =>
                ended === "exit" ? pinPresence.exited(key) : pinPresence.entered(key),
              )}
              className="msr-i mcb-rail-face"
              inert={leaving || undefined}
              aria-current={pin.active ? "page" : undefined}
              aria-label={words.join(", ")}
              onClick={() => railPinActions?.open(key)}
              onPointerDown={
                pin.warmable ? (event) => warmThreadOnPress(event, pin.ref) : undefined
              }
              onContextMenu={(event) => {
                event.preventDefault();
                railPinActions?.menu(key, menuAnchorOf(event));
              }}
              onKeyDown={openContextMenuFromKeyboard}
            >
              <RailPinFace pin={pin} tag={tags.get(key) ?? null} leaving={leaving} />
            </button>
          </MatterTip>
        );
      })}
      {morePresence.entries.map(({ key, item: count, phase }) => (
        <MatterTip key={key} label={gt`All pinned threads`} side="right">
          <button
            type="button"
            {...railPresence(phase, FACE_MOTION, (ended) =>
              ended === "exit" ? morePresence.exited(key) : morePresence.entered(key),
            )}
            className="msr-i mcb-rail-more"
            inert={phase === "exit" || undefined}
            aria-label={gt`${{ count }} more pinned threads`}
            onClick={onMore}
          >
            <MatterLiveText text={`+${count}`} hold={phase === "exit"} />
          </button>
        </MatterTip>
      ))}
    </>
  );
}
