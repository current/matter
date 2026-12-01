import {
  CANVAS_TOKEN_KINDS,
  CanvasTokenName,
  type CanvasToken,
  type CanvasTokenKind,
  type CanvasTokenMode,
} from "@t3tools/contracts";
import {
  designTokenModes,
  designWorkTokens,
  inferDesignTokenKind,
  resolveDesignToken,
} from "@t3tools/shared/matterDesign/designCanvasTokens";
import { Schema } from "effect";
import { msg, useGT, useMessages } from "gt-react";
import { DownloadIcon, LayersIcon, PlusIcon, Trash2Icon } from "lucide-react";
import { useRef, useState } from "react";

import { cn } from "~/lib/utils";
import { Button } from "../../ui/button";
import { INSPECTOR_POPOVER_GAP, inspectorEdgeAnchor } from "./inspectorPopoverAnchor";
import { Popover, PopoverPopup, PopoverTitle, PopoverTrigger } from "../../ui/popover";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../../ui/tooltip";
import { useCanvasEditor } from "../editor/CanvasEditorContext";
import { DisclosureChevron } from "../ui/DisclosureRegion";
import { IconButton } from "../ui/icon-button";
import { SearchInput } from "../ui/search-input";
import { ColorSwatch } from "./ColorSwatch";
import { InspectorSection, InspectorSelect } from "./InspectorControls";
import {
  hexFieldText,
  hexFieldValue,
  matchesTokenQuery,
  tokenDisplayValue,
  tokenNameOf,
  tokensByKind,
  useTokenActions,
} from "./inspectorTokens";
import { FormRow, TokenKindGlyph, TokenTextField } from "./TokenFields";
import { LinkLibraryMenu, TokenLibrariesGroup, useTokenLibrarySources } from "./TokenLibraries";
import { activeTokenMode, TokenModeSwitcher } from "./TokenModes";
import { resolveCssColor } from "./useInspectorModel";

/** More tokens than this get a search field. */
const SEARCH_THRESHOLD = 12;
/** More tokens than this start with every group collapsed. */
const COLLAPSE_THRESHOLD = 24;

const GROUP_LABELS: Record<CanvasTokenKind, string> = {
  color: msg("Colors"),
  "font-family": msg("Font families"),
  "font-size": msg("Font sizes"),
  spacing: msg("Spacing"),
  radius: msg("Radii"),
  shadow: msg("Shadows"),
  other: msg("Other"),
};
const KIND_LABELS: Record<CanvasTokenKind, string> = {
  color: msg("Color"),
  "font-family": msg("Font family"),
  "font-size": msg("Font size"),
  spacing: msg("Spacing"),
  radius: msg("Radius"),
  shadow: msg("Shadow"),
  other: msg("Other"),
};

const isTokenName = Schema.is(CanvasTokenName);

/** Why a typed name cannot be used, or null when it can. */
function useNameProblem() {
  const gt = useGT();
  return (name: string, names: readonly string[], current: string | null = null): string | null => {
    if (!isTokenName(name))
      return gt("Use letters, digits, - and _, starting with a letter: --brand.");
    if (name !== current && names.includes(name)) return gt("A token with this name exists.");
    return null;
  };
}

/** The add form: name, value and kind (inferred until one is picked). */
function AddTokenPopover({
  open,
  names,
  onOpenChange,
  onAdd,
}: {
  open: boolean;
  names: readonly string[];
  onOpenChange: (open: boolean) => void;
  onAdd: (token: CanvasToken) => Promise<boolean>;
}) {
  const popoverAnchorRef = useRef<HTMLButtonElement>(null);
  const gt = useGT();
  const m = useMessages();
  const [name, setName] = useState("");
  const [value, setValue] = useState("");
  const [kind, setKind] = useState<CanvasTokenKind | "auto">("auto");
  const [problem, setProblem] = useState<string | null>(null);
  const nameProblem = useNameProblem();
  const fullName = tokenNameOf(name);
  const inferred = inferDesignTokenKind(fullName, value);
  const reset = () => {
    setName("");
    setValue("");
    setKind("auto");
    setProblem(null);
  };
  const submit = async () => {
    const issue = nameProblem(fullName, names);
    if (issue) return setProblem(issue);
    const added = await onAdd({
      name: fullName,
      kind: kind === "auto" ? inferred : kind,
      value: value.trim(),
    });
    if (added) {
      reset();
      onOpenChange(false);
    }
  };
  const ready = name.trim() !== "" && value.trim() !== "";
  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        onOpenChange(next);
        if (!next) reset();
      }}
    >
      <PopoverTrigger
        ref={popoverAnchorRef}
        render={
          <IconButton label={gt("Add token")} tooltip={gt("Add token")} className="-me-1">
            <PlusIcon />
          </IconButton>
        }
      />
      <PopoverPopup
        side="left"
        align="start"
        sideOffset={INSPECTOR_POPOVER_GAP}
        anchor={() => inspectorEdgeAnchor(popoverAnchorRef.current)}
        variant="solid"
      >
        <form
          className="flex w-64 flex-col gap-1.5"
          onSubmit={(event) => {
            event.preventDefault();
            if (ready) void submit();
          }}
        >
          <PopoverTitle className="mb-0.5">{gt("New token")}</PopoverTitle>
          <FormRow label={gt("Name")}>
            <TokenTextField
              ariaLabel={gt("Token name")}
              placeholder="--brand"
              value={name}
              autoFocus
              onDraft={(text) => {
                setName(text);
                setProblem(null);
              }}
            />
          </FormRow>
          <FormRow label={gt("Value")}>
            <TokenTextField
              ariaLabel={gt("Token value")}
              placeholder="#4f46e5"
              value={value}
              onDraft={setValue}
            />
          </FormRow>
          <FormRow label={gt("Kind")}>
            <InspectorSelect<CanvasTokenKind | "auto">
              ariaLabel={gt("Token kind")}
              value={kind}
              options={[
                {
                  value: "auto",
                  label: gt("Automatic · {kind}", { kind: m(KIND_LABELS[inferred]) }),
                },
                ...CANVAS_TOKEN_KINDS.map((item) => ({ value: item, label: m(KIND_LABELS[item]) })),
              ]}
              onChange={setKind}
            />
          </FormRow>
          {problem ? (
            <p role="alert" className="text-2xs text-destructive-foreground">
              {problem}
            </p>
          ) : null}
          <div className="flex justify-end pt-1.5">
            <Button type="submit" size="xs" disabled={!ready}>
              {gt("Add token")}
            </Button>
          </div>
        </form>
      </PopoverPopup>
    </Popover>
  );
}

/** One token: its row, and a popover that edits its name, kind, values and removes it. */
function TokenRow({
  token,
  mode,
  modes,
  tokens,
  rendered,
  disabled,
  open,
  onOpenChange,
  onRename,
  apply,
}: {
  token: CanvasToken;
  /** The mode the row shows. */
  mode: string;
  modes: readonly CanvasTokenMode[];
  /** The work's own tokens. */
  tokens: readonly CanvasToken[];
  /** Every token the work renders with, its libraries' included, for resolving aliases. */
  rendered: readonly CanvasToken[];
  disabled: boolean;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onRename: (to: string) => void;
  apply: ReturnType<typeof useTokenActions>["apply"];
}) {
  const popoverAnchorRef = useRef<HTMLButtonElement>(null);
  const gt = useGT();
  const m = useMessages();
  const [problem, setProblem] = useState<string | null>(null);
  const nameProblem = useNameProblem();
  const color = token.kind === "color";
  const swatch = (modeId: string) => {
    const value = resolveDesignToken(rendered, token.name, modeId);
    return <ColorSwatch color={value ? resolveCssColor(value) : null} />;
  };
  const varies = Object.keys(token.modes ?? {}).length > 0;
  /** The modes this token has its own value in, named in its mode glyph's tooltip. */
  const ownModes = modes
    .slice(1)
    .filter((item) => token.modes?.[item.id] !== undefined)
    .map((item) => item.name);
  const variesLabel =
    ownModes.length > 0
      ? gt("Has its own value in {modes}", { modes: ownModes.join(", ") })
      : gt("Has its own value in other modes");
  return (
    <li className="list-none">
      <Popover
        open={open && !disabled}
        onOpenChange={(next) => {
          onOpenChange(next);
          if (!next) setProblem(null);
        }}
      >
        <PopoverTrigger
          ref={popoverAnchorRef}
          disabled={disabled}
          aria-label={gt("Edit {name}", { name: token.name })}
          render={
            <button
              type="button"
              className={cn(
                "-mx-1 flex h-6 w-[calc(100%+--spacing(2))] min-w-0 cursor-default items-center gap-2 rounded-md px-1 text-start text-xs outline-none",
                "hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring/24 focus-visible:ring-inset data-popup-open:bg-accent disabled:hover:bg-transparent",
              )}
            />
          }
        >
          {token.kind === "color" ? (
            <span aria-hidden className="block size-4 shrink-0">
              {swatch(mode)}
            </span>
          ) : (
            <TokenKindGlyph kind={token.kind} />
          )}
          <span className="min-w-0 flex-1 truncate">{token.name}</span>
          {varies ? (
            <Tooltip>
              <TooltipTrigger
                render={
                  <span
                    role="img"
                    aria-label={variesLabel}
                    data-token-varies=""
                    className="flex shrink-0 text-muted-foreground"
                  />
                }
              >
                <LayersIcon aria-hidden className="size-3" />
              </TooltipTrigger>
              <TooltipPopup side="left">{variesLabel}</TooltipPopup>
            </Tooltip>
          ) : null}
          <span className="max-w-[45%] shrink-0 truncate text-muted-foreground tabular-nums">
            {tokenDisplayValue(token, mode)}
          </span>
        </PopoverTrigger>
        <PopoverPopup
          side="left"
          align="start"
          sideOffset={INSPECTOR_POPOVER_GAP}
          anchor={() => inspectorEdgeAnchor(popoverAnchorRef.current)}
          variant="solid"
        >
          <div className="flex w-64 flex-col gap-1.5">
            <PopoverTitle className="mb-0.5">
              {gt("{kind} token", { kind: m(KIND_LABELS[token.kind]) })}
              <span className="sr-only"> {token.name}</span>
            </PopoverTitle>
            <FormRow label={gt("Name")}>
              <TokenTextField
                ariaLabel={gt("Token name")}
                value={token.name}
                onCommit={(text) => {
                  const to = tokenNameOf(text);
                  const issue = nameProblem(
                    to,
                    tokens.map((item) => item.name),
                    token.name,
                  );
                  setProblem(issue);
                  if (!issue && to !== token.name) onRename(to);
                }}
              />
            </FormRow>
            <FormRow label={gt("Kind")}>
              <InspectorSelect<CanvasTokenKind>
                ariaLabel={gt("Token kind")}
                value={token.kind}
                options={CANVAS_TOKEN_KINDS.map((item) => ({
                  value: item,
                  label: m(KIND_LABELS[item]),
                }))}
                onChange={(kind) => void apply([{ type: "set", name: token.name, kind }])}
              />
            </FormRow>
            {modes.map((item, index) =>
              index === 0 ? (
                <FormRow key={item.id} label={item.name}>
                  <TokenTextField
                    ariaLabel={gt("Token value")}
                    leading={color ? swatch(item.id) : undefined}
                    value={color ? hexFieldText(token.value) : token.value}
                    onCommit={(text) => {
                      if (text.trim())
                        void apply([
                          {
                            type: "set",
                            name: token.name,
                            value: color ? hexFieldValue(text) : text.trim(),
                          },
                        ]);
                    }}
                  />
                </FormRow>
              ) : (
                <FormRow key={item.id} label={item.name}>
                  <TokenTextField
                    ariaLabel={gt("Token value in {mode}", { mode: item.name })}
                    leading={color ? swatch(item.id) : undefined}
                    placeholder={color ? hexFieldText(token.value) : token.value}
                    value={
                      color
                        ? hexFieldText(token.modes?.[item.id] ?? "")
                        : (token.modes?.[item.id] ?? "")
                    }
                    onCommit={(text) =>
                      void apply([
                        {
                          type: "set",
                          name: token.name,
                          modes: {
                            [item.id]: (color ? hexFieldValue(text) : text.trim()) || null,
                          },
                        },
                      ])
                    }
                  />
                </FormRow>
              ),
            )}
            {problem ? (
              <p role="alert" className="text-2xs text-destructive-foreground">
                {problem}
              </p>
            ) : null}
            <div className="flex justify-end pt-1.5">
              <Button
                variant="ghost-destructive"
                size="xs"
                onClick={() => {
                  onOpenChange(false);
                  void apply([{ type: "delete", name: token.name }]);
                }}
              >
                <Trash2Icon aria-hidden />
                {gt("Delete token")}
              </Button>
            </div>
          </div>
        </PopoverPopup>
      </Popover>
    </li>
  );
}

/**
 * The work's design tokens, shown with nothing selected: grouped by kind, each row opening its
 * editor, with the mode frames render them in, an import from the linked project and the other
 * works' tokens linked in as libraries.
 */
export function TokensSection() {
  const gt = useGT();
  const m = useMessages();
  const { work, readOnly } = useCanvasEditor();
  const actions = useTokenActions(work);
  const tokens = work.tokens ?? [];
  const libraries = work.tokenLibraries ?? [];
  const rendered = designWorkTokens(work);
  const modes = designTokenModes(work);
  const mode = activeTokenMode(work);
  const [query, setQuery] = useState("");
  const [linking, setLinking] = useState(false);
  const { sources, loading } = useTokenLibrarySources(linking || libraries.length > 0);
  const [adding, setAdding] = useState(false);
  const [importing, setImporting] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const [collapsed, setCollapsed] = useState<ReadonlySet<CanvasTokenKind>>(() =>
    tokens.length > COLLAPSE_THRESHOLD ? new Set(CANVAS_TOKEN_KINDS) : new Set(),
  );
  const searching = query.trim() !== "";
  const groups = tokensByKind(tokens.filter((token) => matchesTokenQuery(token, query)));
  const toggle = (kind: CanvasTokenKind) =>
    setCollapsed((current) => {
      const next = new Set(current);
      if (!next.delete(kind)) next.add(kind);
      return next;
    });
  const importButton =
    work.projectId !== null && !readOnly ? (
      <IconButton
        label={gt("Import tokens from the project")}
        tooltip={gt("Import tokens from the project")}
        disabled={importing}
        onClick={() => {
          setImporting(true);
          void actions.importFromProject().finally(() => setImporting(false));
        }}
      >
        <DownloadIcon />
      </IconButton>
    ) : null;
  const libraryTokenCount = libraries.reduce((total, library) => total + library.tokens.length, 0);
  return (
    <InspectorSection
      title={gt("Tokens")}
      empty={tokens.length === 0 && libraries.length === 0}
      disabled={readOnly}
      headerMenu={
        <>
          {importButton}
          {readOnly ? null : (
            <LinkLibraryMenu
              work={work}
              sources={sources}
              loading={loading}
              onOpenChange={setLinking}
              apply={actions.apply}
            />
          )}
          {readOnly ? null : (
            <AddTokenPopover
              open={adding}
              names={tokens.map((token) => token.name)}
              onOpenChange={setAdding}
              onAdd={(token) => actions.apply([{ type: "set", ...token }])}
            />
          )}
        </>
      }
    >
      <TokenModeSwitcher
        work={work}
        readOnly={readOnly}
        apply={actions.apply}
        setMode={(next) => void actions.setTheme(next)}
      />
      {tokens.length + libraryTokenCount > SEARCH_THRESHOLD ? (
        <SearchInput
          size="sm"
          value={query}
          placeholder={gt("Search tokens")}
          aria-label={gt("Search tokens")}
          onChange={(event) => setQuery(event.target.value)}
        />
      ) : null}
      {groups.length === 0 && tokens.length > 0 ? (
        <p className="py-1 text-xs text-muted-foreground">{gt("No tokens match.")}</p>
      ) : null}
      {groups.map((group) => {
        const open = searching || !collapsed.has(group.kind);
        return (
          <div key={group.kind} className="flex min-w-0 flex-col gap-0.5">
            <button
              type="button"
              aria-expanded={open}
              disabled={searching}
              className="flex h-6 min-w-0 cursor-default items-center gap-1 text-start text-2xs text-muted-foreground outline-none hover:text-foreground focus-visible:underline disabled:hover:text-muted-foreground"
              onClick={() => toggle(group.kind)}
            >
              <DisclosureChevron open={open} />
              <span className="min-w-0 flex-1 truncate">{m(GROUP_LABELS[group.kind])}</span>
              <span className="shrink-0 tabular-nums">{group.tokens.length}</span>
            </button>
            {open ? (
              <ul className="flex min-w-0 flex-col">
                {group.tokens.map((token) => (
                  <TokenRow
                    key={token.name}
                    token={token}
                    mode={mode}
                    modes={modes}
                    tokens={tokens}
                    rendered={rendered}
                    disabled={readOnly}
                    open={editing === token.name}
                    onOpenChange={(next) =>
                      setEditing((current) =>
                        next ? token.name : current === token.name ? null : current,
                      )
                    }
                    onRename={(to) =>
                      void actions.apply([{ type: "rename", name: token.name, to }]).then((ok) => {
                        if (ok) setEditing(to);
                      })
                    }
                    apply={actions.apply}
                  />
                ))}
              </ul>
            ) : null}
          </div>
        );
      })}
      <TokenLibrariesGroup
        work={work}
        mode={mode}
        query={query}
        readOnly={readOnly}
        sources={sources}
        apply={actions.apply}
      />
    </InspectorSection>
  );
}
