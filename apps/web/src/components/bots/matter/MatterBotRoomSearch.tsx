import { extractReplyExcerpt } from "@t3tools/client-runtime/matter/message-reply";
import type { MatterBot, MatterBotRoomMessage } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { ChevronDownIcon, ChevronUpIcon, PinIcon, PinOffIcon, XIcon } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";

import { stepThreadFindIndex } from "../../chat/threadFind";
import { MatterFindGlyphHook } from "../../matter/nativeMac/MatterFindGlyph";
import { Button } from "../../ui/button";
import { InputGroup, InputGroupAddon, InputGroupInput } from "../../ui/input-group";
import { Popover, PopoverPopup, PopoverTitle, PopoverTrigger } from "../../ui/popover";
import { type roomPostPins, roomSearchMatches } from "./matterBotRoomView";

export function scrollToRoomPost(log: HTMLElement, row: HTMLElement, behavior: ScrollBehavior) {
  const rect = row.getBoundingClientRect();
  const lead = Math.max(12, (log.clientHeight - rect.height) / 2);
  log.scrollBy({ top: rect.top - log.getBoundingClientRect().top - lead, behavior });
}

export function MatterBotRoomSearch({
  input,
  scroller,
  messages,
  bots,
  partial,
  onClose,
}: {
  input: RefObject<HTMLInputElement | null>;
  scroller: RefObject<HTMLDivElement | null>;
  messages: readonly MatterBotRoomMessage[];
  bots: readonly MatterBot[];
  partial: boolean;
  onClose: () => void;
}) {
  const gt = useGT();
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<string | null>(null);
  const author = (speaker: string) => {
    if (speaker === "user") return gt`You`;
    const bot = bots.find((entry) => entry.id === speaker);
    return bot ? `${bot.name} @${bot.handle}` : gt`Former member`;
  };
  const matches = roomSearchMatches(messages, query, author);
  const count = matches.length;
  const index = matches.findIndex((post) => post.id === selected);
  const active = index < 0 ? count - 1 : index;
  const post = matches[active];
  const id = post?.id ?? null;
  const needle = query.trim().toLowerCase();
  const file = post?.attachments?.find((attachment) =>
    attachment.name.toLowerCase().includes(needle),
  );
  const offset = post?.text.toLowerCase().indexOf(needle) ?? -1;
  const excerpt =
    offset < 0 ? null : post?.text.slice(Math.max(0, offset - 16), offset + needle.length + 56);
  // Anchor the first hit by id too, so a new matching reply never takes over the search.
  if (selected !== id) setSelected(id);

  const step = (delta: 1 | -1) => {
    setSelected(matches[stepThreadFindIndex(active, count, delta)]?.id ?? null);
  };
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- focus the search field when its menu closes
  useEffect(() => {
    input.current?.focus({ preventScroll: true });
  }, [input]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reveal the selected post without moving keyboard focus out of the search field
  useLayoutEffect(() => {
    if (!id) return;
    const log = scroller.current;
    const row = document.getElementById(`mbr-${id}`);
    if (!log || !row || !log.contains(row)) return;
    row.setAttribute("data-room-match", "");
    scrollToRoomPost(log, row, "instant");
    return () => row.removeAttribute("data-room-match");
  }, [id, scroller]);

  return (
    <div data-thread-find-bar="" className="mx-auto w-full max-w-lg shrink-0 px-3 pt-3">
      <InputGroup role="search" variant="popover" size="lg" aria-label={gt`Search room`}>
        <MatterFindGlyphHook />
        <InputGroupInput
          ref={input}
          type="search"
          value={query}
          aria-label={gt`Search room`}
          placeholder={gt`Messages, authors, or files`}
          spellCheck={false}
          autoComplete="off"
          onChange={(event) => {
            setQuery(event.target.value);
            setSelected(null);
          }}
          onKeyDown={(event) => {
            if (event.key !== "Enter" || event.nativeEvent.isComposing || event.keyCode === 229)
              return;
            event.preventDefault();
            event.stopPropagation();
            step(event.shiftKey ? -1 : 1);
          }}
        />
        <InputGroupAddon align="inline-end" inset="pill">
          <span
            role="status"
            data-matter-find-count=""
            className="text-xs whitespace-nowrap text-muted-foreground tabular-nums"
          >
            {count ? `${active + 1}/${count}` : query.trim() ? gt`No matches` : null}
          </span>
          <Button
            size="icon-xs"
            variant="ghost"
            aria-label={gt`Previous match`}
            disabled={count < 2}
            onClick={() => step(-1)}
          >
            <ChevronUpIcon />
          </Button>
          <Button
            size="icon-xs"
            variant="ghost"
            aria-label={gt`Next match`}
            disabled={count < 2}
            onClick={() => step(1)}
          >
            <ChevronDownIcon />
          </Button>
          <Button size="icon-xs" variant="ghost" aria-label={gt`Close search`} onClick={onClose}>
            <XIcon />
          </Button>
        </InputGroupAddon>
      </InputGroup>
      <div className="mt-1 flex min-h-6 items-center justify-between gap-2 px-1 text-xs text-muted-foreground">
        <span className="min-w-0 truncate" role="status">
          {partial ? (
            gt`Searching loaded messages only`
          ) : post ? (
            <>
              <span className="font-medium">{author(post.speaker)}</span>
              {file || excerpt ? ` · ${file?.name ?? excerpt}` : null}
            </>
          ) : null}
        </span>
        {messages.length > 0 && (!count || active > 0) ? (
          <Button
            size="xs"
            variant="ghost-muted"
            onClick={() => {
              input.current?.focus({ preventScroll: true });
              if (count) setSelected(matches[0]!.id);
              else scroller.current?.scrollTo({ top: 0 });
            }}
          >
            {count ? gt`First match` : partial ? gt`Earliest loaded message` : gt`Go to start`}
          </Button>
        ) : null}
      </div>
    </div>
  );
}

interface RoomPinList {
  pins: ReturnType<typeof roomPostPins>;
  messages: readonly MatterBotRoomMessage[];
  bots: readonly MatterBot[];
  onUnpin: (id: string) => void;
}

export function MatterBotRoomPins(
  props: RoomPinList & {
    open: boolean;
    onOpenChange: (open: boolean) => void;
    onReveal: (id: string, keyboard: boolean) => HTMLElement | undefined;
    searchInput: RefObject<HTMLInputElement | null>;
  },
) {
  const gt = useGT();
  const target = useRef<HTMLElement | undefined>(undefined);
  const label = gt`Pinned messages on this device`;
  return (
    <Popover
      open={props.open}
      onOpenChange={(open) => {
        if (open) target.current = undefined;
        props.onOpenChange(open);
      }}
    >
      <PopoverTrigger
        render={<Button size="xs" variant="ghost-muted" title={label} aria-label={label} />}
      >
        <PinIcon aria-hidden className="fill-current" />
        {props.pins.ids.size}
      </PopoverTrigger>
      <PopoverPopup
        align="end"
        width="md"
        padding="compact"
        finalFocus={() => target.current ?? props.searchInput.current ?? true}
      >
        <PopoverTitle className="mx-1 my-2">{label}</PopoverTitle>
        {!props.pins.ids.size ? (
          <p
            role="status"
            className="px-1 py-2 text-sm text-muted-foreground"
          >{gt`No pinned messages`}</p>
        ) : null}
        <RoomPinRows
          {...props}
          onSelect={(id, keyboard) => {
            target.current = props.onReveal(id, keyboard);
            props.onOpenChange(false);
          }}
        />
      </PopoverPopup>
    </Popover>
  );
}

function RoomPinRows(
  props: RoomPinList & {
    onSelect: (id: string, keyboard: boolean) => void;
  },
) {
  const gt = useGT();
  return (
    <ul className="max-h-[50dvh] overflow-y-auto overscroll-contain">
      {props.pins.rows(props.messages).map(({ id, post }) => {
        const author =
          post?.speaker === "user"
            ? gt`You`
            : (props.bots.find((bot) => bot.id === post?.speaker)?.name ?? gt`Former member`);
        const excerpt = post
          ? extractReplyExcerpt(post.text.slice(0, 512)) ||
            post.attachments?.[0]?.name ||
            post.text.slice(0, 120)
          : gt`Message unavailable`;
        return (
          <li key={id} className="flex items-center gap-1">
            {post ? (
              <button
                type="button"
                className="min-w-0 flex-1 rounded-md px-1 py-2 text-start text-sm hover:bg-accent focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                onClick={(event) => props.onSelect(id, event.detail === 0)}
              >
                <span className="flex items-baseline gap-2">
                  <span className="min-w-0 truncate font-medium">{author}</span>
                  <time
                    dateTime={post.createdAt}
                    className="shrink-0 text-xs text-muted-foreground"
                  >
                    {new Date(post.createdAt).toLocaleString([], {
                      dateStyle: "short",
                      timeStyle: "short",
                    })}
                  </time>
                </span>
                <span className="line-clamp-2 wrap-anywhere text-muted-foreground">{excerpt}</span>
              </button>
            ) : (
              <span className="flex-1 px-1 py-2 text-sm text-muted-foreground">{excerpt}</span>
            )}
            <Button
              size="icon-sm"
              variant="ghost-muted"
              aria-label={gt`Unpin message`}
              aria-description={excerpt}
              title={gt`Unpin message`}
              onClick={() => props.onUnpin(id)}
            >
              <PinOffIcon aria-hidden />
            </Button>
          </li>
        );
      })}
    </ul>
  );
}
