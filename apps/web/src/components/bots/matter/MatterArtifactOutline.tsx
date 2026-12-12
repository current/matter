import { useGT } from "gt-react";
import { TableOfContentsIcon } from "lucide-react";
import { useLayoutEffect, useRef, useState, type RefObject } from "react";

import { Button } from "../../ui/button";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../../ui/menu";
import { SharedTooltipTrigger } from "../../ui/shared-tooltip";

const HEADING = ":is(h1,h2,h3,h4,h5,h6):not(.sr-only)";

function documentHeadings(article: HTMLElement) {
  const headings = [];
  const ancestors: string[] = [];
  for (const [index, node] of article.querySelectorAll<HTMLElement>(HEADING).entries()) {
    const title = node.textContent.trim().replace(/\s+/g, " ");
    if (!title) continue;
    const level = Number(node.tagName[1]);
    ancestors.length = level - 1;
    headings.push({ index, level, title, parent: ancestors.findLast(Boolean) });
    ancestors.push(title);
  }
  return headings.length >= 3 ? headings : null;
}

type Headings = NonNullable<ReturnType<typeof documentHeadings>>;

export function useArtifactOutline(preview: string | null) {
  const article = useRef<HTMLElement>(null);
  const [headings, setHeadings] = useState<Headings | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Read the inert Markdown renderer's actual headings after it commits each preview.
  useLayoutEffect(() => {
    setHeadings(preview && article.current ? documentHeadings(article.current) : null);
  }, [preview]);
  return { article, headings };
}

export function MatterArtifactOutline({
  article,
  headings,
}: {
  article: RefObject<HTMLElement | null>;
  headings: Headings;
}) {
  const gt = useGT();
  const target = useRef<HTMLElement | null>(null);
  const label = gt`Document outline`;
  const jump = (index: number) => {
    const pane = article.current;
    const heading = pane?.querySelectorAll<HTMLElement>(HEADING)[index];
    if (!pane || !heading) return;
    heading.tabIndex = -1;
    target.current = heading;
    pane.scrollBy({
      top: heading.getBoundingClientRect().top - pane.getBoundingClientRect().top - 16,
      behavior: "instant",
    });
  };
  return (
    <Menu
      onOpenChange={(open) => {
        if (open) target.current = null;
      }}
    >
      <SharedTooltipTrigger
        label={label}
        render={
          <MenuTrigger render={<Button variant="ghost" size="icon-xs" aria-label={label} />} />
        }
      >
        <TableOfContentsIcon aria-hidden />
      </SharedTooltipTrigger>
      <MenuPopup align="end" className="w-64" finalFocus={() => target.current ?? true}>
        <OutlineItems headings={headings} jump={jump} />
      </MenuPopup>
    </Menu>
  );
}

function OutlineItems({ headings, jump }: { headings: Headings; jump: (index: number) => void }) {
  const root = headings.reduce((min, heading) => Math.min(min, heading.level), 6);
  return headings.map(({ index, level, title, parent }) => (
    <MenuItem key={index} aria-description={parent} onClick={() => jump(index)}>
      <span
        className="line-clamp-2 wrap-anywhere"
        style={{ paddingInlineStart: (level - root) * 12 }}
      >
        <bdi>{title}</bdi>
      </span>
    </MenuItem>
  ));
}
