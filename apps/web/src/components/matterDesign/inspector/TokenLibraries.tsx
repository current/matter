import {
  CANVAS_MAX_TOKEN_LIBRARIES,
  type CanvasToken,
  type CanvasTokenLibrary,
  type CanvasTokenOperation,
  type CanvasWork,
  type CanvasWorkSummary,
} from "@t3tools/contracts/matterDesign/canvasLibrary";
import { resolveDesignToken } from "@t3tools/shared/matterDesign/designCanvasTokens";
import { useGT, plural, part } from "gt-react";
import { Link2OffIcon, LinkIcon } from "lucide-react";
import { useState } from "react";

import { cn } from "~/lib/utils";
import { Menu, MenuItem, MenuItemDetail, MenuPopup, MenuTrigger } from "../../ui/menu";
import { useCanvasQuery } from "../canvasWorkCache";
import { DisclosureChevron } from "../ui/DisclosureRegion";
import { IconButton } from "../ui/icon-button";
import { ColorSwatch } from "./ColorSwatch";
import { InspectorActionRow } from "./InspectorControls";
import { matchesTokenQuery, tokenDisplayValue } from "./inspectorTokens";
import { TokenKindGlyph } from "./TokenFields";
import { resolveCssColor } from "./useInspectorModel";

type Apply = (operations: readonly CanvasTokenOperation[]) => Promise<boolean>;

/**
 * Works that offer tokens, with their current library hash. Read only while something needs
 * it (a linked library to check, or the link menu open); it refetches as works change.
 */
export function useTokenLibrarySources(enabled: boolean) {
  const query = useCanvasQuery("token-library-sources", (api) => api.list({ limit: 100 }), {
    enabled,
  });
  return {
    sources: (query.data?.works ?? []).filter((work) => work.tokenLibrary !== undefined),
    loading: query.data === undefined && !query.isError,
  };
}

const useTokenCount = () => {
  const gt = useGT();
  return (count: number) =>
    gt`${plural({ count }, { one: part`${{ count }} token`, other: part`${{ count }} tokens` })}`;
};

/** The header button that links another work's tokens. */
export function LinkLibraryMenu({
  work,
  sources,
  loading,
  onOpenChange,
  apply,
}: {
  work: CanvasWork;
  sources: readonly CanvasWorkSummary[];
  loading: boolean;
  onOpenChange: (open: boolean) => void;
  apply: Apply;
}) {
  const gt = useGT();
  const tokenCount = useTokenCount();
  const linked = new Set((work.tokenLibraries ?? []).map((library) => library.workId));
  const candidates = sources.filter((source) => source.id !== work.id && !linked.has(source.id));
  const full = linked.size >= CANVAS_MAX_TOKEN_LIBRARIES;
  return (
    <Menu onOpenChange={onOpenChange}>
      <MenuTrigger
        disabled={full}
        render={
          <IconButton label={gt`Link a token library`} tooltip={gt`Link a token library`}>
            <LinkIcon />
          </IconButton>
        }
      />
      <MenuPopup align="end">
        {candidates.length === 0 ? (
          <MenuItem disabled>
            {loading ? gt`Loading…` : gt`No other canvas has tokens to link`}
          </MenuItem>
        ) : (
          candidates.map((source) => (
            <MenuItem
              key={source.id}
              onClick={() => void apply([{ type: "link_library", workId: source.id }])}
            >
              <span className="min-w-0 flex-1 truncate">{source.title}</span>
              <MenuItemDetail>{tokenCount(source.tokenLibrary?.count ?? 0)}</MenuItemDetail>
            </MenuItem>
          ))
        )}
      </MenuPopup>
    </Menu>
  );
}

/** One read-only library token; one the work overrides says so instead of its value. */
function LibraryTokenRow({
  token,
  library,
  mode,
  overridden,
}: {
  token: CanvasToken;
  library: CanvasTokenLibrary;
  mode: string;
  overridden: boolean;
}) {
  const gt = useGT();
  const resolved =
    token.kind === "color" ? resolveDesignToken(library.tokens, token.name, mode) : null;
  return (
    <li className="flex h-6 min-w-0 list-none items-center gap-2 text-xs">
      {token.kind === "color" ? (
        <span aria-hidden className="block size-4 shrink-0">
          <ColorSwatch color={resolved ? resolveCssColor(resolved) : null} />
        </span>
      ) : (
        <TokenKindGlyph kind={token.kind} />
      )}
      <span
        className={cn(
          "min-w-0 flex-1 truncate",
          overridden && "text-muted-foreground line-through",
        )}
      >
        {token.name}
      </span>
      <span className="max-w-[45%] shrink-0 truncate text-muted-foreground tabular-nums">
        {overridden ? gt`Overridden` : tokenDisplayValue(token, mode)}
      </span>
    </li>
  );
}

/** Linked libraries: their read-only tokens, an update when the source changed, and unlink. */
export function TokenLibrariesGroup({
  work,
  mode,
  query,
  readOnly,
  sources,
  apply,
}: {
  work: CanvasWork;
  mode: string;
  query: string;
  readOnly: boolean;
  sources: readonly CanvasWorkSummary[];
  apply: Apply;
}) {
  const gt = useGT();
  const tokenCount = useTokenCount();
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());
  const [groupOpen, setGroupOpen] = useState(true);
  const libraries = work.tokenLibraries ?? [];
  if (libraries.length === 0) return null;
  const own = new Set((work.tokens ?? []).map((token) => token.name));
  const searching = query.trim() !== "";
  const currentHash = new Map(sources.map((source) => [source.id, source.tokenLibrary?.hash]));
  const toggle = (workId: string) =>
    setExpanded((current) => {
      const next = new Set(current);
      if (!next.delete(workId)) next.add(workId);
      return next;
    });
  const shown = searching || groupOpen;
  // Headed like the token kind groups (chevron, name, count); each library nests under it.
  return (
    <div className="flex min-w-0 flex-col gap-0.5">
      <button
        type="button"
        aria-expanded={shown}
        disabled={searching}
        className="flex h-6 min-w-0 cursor-default items-center gap-1 text-start text-2xs text-muted-foreground outline-none hover:text-foreground focus-visible:underline disabled:hover:text-muted-foreground"
        onClick={() => setGroupOpen((value) => !value)}
      >
        <DisclosureChevron open={shown} />
        <span className="min-w-0 flex-1 truncate">{gt`Libraries`}</span>
        <span className="shrink-0 tabular-nums">{libraries.length}</span>
      </button>
      {shown ? (
        <div className="flex min-w-0 flex-col gap-0.5 ps-4">
          {libraries.map((library) => {
            const tokens = library.tokens.filter((token) => matchesTokenQuery(token, query));
            if (searching && tokens.length === 0) return null;
            const open = searching || expanded.has(library.workId);
            const latest = currentHash.get(library.workId);
            const changed = latest !== undefined && latest !== library.hash;
            return (
              <div key={library.workId} className="flex min-w-0 flex-col gap-0.5">
                <div className="flex h-6 min-w-0 items-center gap-1">
                  <button
                    type="button"
                    aria-expanded={open}
                    disabled={searching}
                    className="flex h-6 min-w-0 flex-1 cursor-default items-center gap-1 text-start text-2xs text-muted-foreground outline-none hover:text-foreground focus-visible:underline disabled:hover:text-muted-foreground"
                    onClick={() => toggle(library.workId)}
                  >
                    <DisclosureChevron open={open} />
                    <span className="min-w-0 flex-1 truncate">{library.title}</span>
                    <span className="shrink-0 tabular-nums">
                      {tokenCount(library.tokens.length)}
                    </span>
                  </button>
                  {readOnly ? null : (
                    <IconButton
                      label={gt`Unlink ${{ title: library.title }}`}
                      tooltip={gt`Unlink`}
                      className="-me-1"
                      onClick={() =>
                        void apply([{ type: "unlink_library", workId: library.workId }])
                      }
                    >
                      <Link2OffIcon />
                    </IconButton>
                  )}
                </div>
                {changed && !readOnly ? (
                  <InspectorActionRow
                    label={gt`Library changed · Update`}
                    onClick={() => void apply([{ type: "update_library", workId: library.workId }])}
                  />
                ) : null}
                {open ? (
                  <ul className="flex min-w-0 flex-col">
                    {tokens.map((token) => (
                      <LibraryTokenRow
                        key={token.name}
                        token={token}
                        library={library}
                        mode={mode}
                        overridden={own.has(token.name)}
                      />
                    ))}
                  </ul>
                ) : null}
              </div>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}
