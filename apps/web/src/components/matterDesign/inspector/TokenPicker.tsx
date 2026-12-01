import { Popover as PopoverPrimitive } from "@base-ui/react/popover";
import type { CanvasToken } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { CheckIcon } from "lucide-react";
import { useState, type ReactElement } from "react";

import { cn } from "~/lib/utils";
import { Popover, PopoverPopup, PopoverTrigger } from "../../ui/popover";
import { SearchInput } from "../ui/search-input";
import { ColorSwatch } from "./ColorSwatch";
import { matchesTokenQuery } from "./inspectorTokens";
import { resolveCssColor } from "./useInspectorModel";

/** More than this many tokens get a search field. */
const SEARCH_THRESHOLD = 8;

/** The work's colour tokens in a popover; picking one binds the field to it. */
export function TokenPicker({
  tokens,
  current,
  title,
  disabled = false,
  onPick,
  trigger,
}: {
  tokens: readonly { token: CanvasToken; resolved: string }[];
  /** The token the field is bound to, if any. */
  current: string | null;
  title: string;
  disabled?: boolean;
  onPick: (name: string) => void;
  /** The trigger button; the popover sets its open state and press handler. */
  trigger: ReactElement;
}) {
  const gt = useGT();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const shown = tokens.filter(({ token }) => matchesTokenQuery(token, query));
  return (
    <Popover
      open={open && !disabled}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) setQuery("");
      }}
    >
      <PopoverTrigger disabled={disabled} render={trigger} />
      <PopoverPopup side="bottom" align="end" padding="compact" variant="solid">
        <div className="flex w-60 flex-col gap-2">
          <PopoverPrimitive.Title className="truncate text-xs font-medium">
            {title}
          </PopoverPrimitive.Title>
          {tokens.length > SEARCH_THRESHOLD ? (
            <SearchInput
              size="sm"
              value={query}
              placeholder={gt("Search tokens")}
              aria-label={gt("Search tokens")}
              onChange={(event) => setQuery(event.target.value)}
            />
          ) : null}
          {shown.length === 0 ? (
            <p className="py-2 text-center text-xs text-muted-foreground">
              {tokens.length === 0
                ? gt("This work has no color tokens yet.")
                : gt("No tokens match.")}
            </p>
          ) : (
            <ul className="-mx-1 flex max-h-64 flex-col overflow-y-auto">
              {shown.map(({ token, resolved }) => {
                const selected = token.name === current;
                return (
                  <li key={token.name} className="list-none">
                    <button
                      type="button"
                      aria-pressed={selected}
                      className={cn(
                        "flex h-7 w-full min-w-0 cursor-default items-center gap-2 rounded-sm px-1 text-start text-xs outline-none hover:bg-accent focus-visible:bg-accent",
                        selected && "font-medium",
                      )}
                      onClick={() => {
                        onPick(token.name);
                        setOpen(false);
                        setQuery("");
                      }}
                    >
                      <ColorSwatch color={resolveCssColor(resolved)} />
                      <span className="min-w-0 flex-1 truncate">{token.name}</span>
                      <span className="max-w-20 shrink-0 truncate text-2xs text-muted-foreground tabular-nums">
                        {resolved}
                      </span>
                      <span className="flex size-3.5 shrink-0 items-center justify-center">
                        {selected ? <CheckIcon aria-hidden className="size-3.5" /> : null}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </PopoverPopup>
    </Popover>
  );
}
