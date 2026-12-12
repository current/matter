import type { MatterBot, MatterBotRoomMessage } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { ChevronDownIcon, ChevronUpIcon, XIcon } from "lucide-react";
import { useEffect, useLayoutEffect, useState, type RefObject } from "react";

import { stepThreadFindIndex } from "../../chat/threadFind";
import { MatterFindGlyphHook } from "../../matter/nativeMac/MatterFindGlyph";
import { Button } from "../../ui/button";
import { InputGroup, InputGroupAddon, InputGroupInput } from "../../ui/input-group";
import { roomSearchMatches } from "./matterBotRoomView";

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
    const rect = row.getBoundingClientRect();
    const lead = Math.max(12, (log.clientHeight - rect.height) / 2);
    log.scrollBy({ top: rect.top - log.getBoundingClientRect().top - lead });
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
