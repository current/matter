import {
  CANVAS_TOKEN_KINDS,
  CanvasTokenName,
  type CanvasToken,
  type CanvasTokenKind,
  type CanvasTokenTheme,
} from "@t3tools/contracts";
import {
  designTokenValue,
  inferDesignTokenKind,
  resolveDesignToken,
} from "@t3tools/shared/matterDesign/designCanvasTokens";
import { Schema } from "effect";
import { msg, useGT, useMessages } from "gt-react";
import { DownloadIcon, MoonIcon, PlusIcon, SunIcon, Trash2Icon } from "lucide-react";
import { useRef, useState, type ReactNode } from "react";

import { cn } from "~/lib/utils";
import { Button } from "../../ui/button";
import { Popover, PopoverPopup, PopoverTitle, PopoverTrigger } from "../../ui/popover";
import { useCanvasEditor } from "../editor/CanvasEditorContext";
import { DisclosureChevron } from "../ui/DisclosureRegion";
import { IconButton } from "../ui/icon-button";
import { SearchInput } from "../ui/search-input";
import { SegmentedPicker } from "../ui/SegmentedPicker";
import { ColorSwatch } from "./ColorSwatch";
import {
  INSPECTOR_FIELD_CLASS_NAME,
  INSPECTOR_INPUT_CLASS_NAME,
  InspectorRow,
  InspectorSection,
  InspectorSelect,
} from "./InspectorControls";
import { matchesTokenQuery, tokenNameOf, tokensByKind, useTokenActions } from "./inspectorTokens";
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

/** A one-line text field: Enter or blur commits a change, Escape puts the saved text back. */
function TokenTextField({
  ariaLabel,
  value,
  placeholder,
  disabled = false,
  autoFocus = false,
  onCommit,
  onDraft,
}: {
  ariaLabel: string;
  value: string;
  placeholder?: string;
  disabled?: boolean;
  autoFocus?: boolean;
  /** Absent for a form field that only reports its text through `onDraft`. */
  onCommit?: (text: string) => void;
  onDraft?: (text: string) => void;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const discardOnBlur = useRef(false);
  const commit = () => {
    if (draft === null || !onCommit) return;
    setDraft(null);
    if (draft !== value) onCommit(draft);
  };
  return (
    <div className={INSPECTOR_FIELD_CLASS_NAME} data-disabled={disabled ? "" : undefined}>
      <input
        aria-label={ariaLabel}
        className={INSPECTOR_INPUT_CLASS_NAME}
        disabled={disabled}
        spellCheck={false}
        autoComplete="off"
        autoFocus={autoFocus}
        placeholder={placeholder}
        value={onCommit ? (draft ?? value) : value}
        onChange={(event) => {
          if (onCommit) setDraft(event.currentTarget.value);
          onDraft?.(event.currentTarget.value);
        }}
        onBlur={() => {
          if (discardOnBlur.current) {
            discardOnBlur.current = false;
            setDraft(null);
          } else commit();
        }}
        onKeyDown={(event) => {
          if (event.key === "Enter" && onCommit) {
            event.preventDefault();
            commit();
          } else if (event.key === "Escape" && onCommit && draft !== null) {
            event.stopPropagation();
            setDraft(null);
            discardOnBlur.current = true;
            event.currentTarget.blur();
          }
        }}
      />
    </div>
  );
}

/** A colour token's swatch; with a dark value the lower right half shows it. */
function TokenSwatch({ light, dark }: { light: string | null; dark: string | null }) {
  return (
    <span aria-hidden className="relative block size-4 shrink-0">
      <ColorSwatch color={light ? resolveCssColor(light) : null} />
      {dark !== null ? (
        <span
          className="absolute inset-0"
          style={{ clipPath: "polygon(100% 0, 100% 100%, 0 100%)" }}
        >
          <ColorSwatch color={resolveCssColor(dark)} />
        </span>
      ) : null}
    </span>
  );
}

function FormRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <InspectorRow label={label} columns={1}>
      {children}
    </InspectorRow>
  );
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
        render={
          <IconButton label={gt("Add token")} tooltip={gt("Add token")} className="-me-1">
            <PlusIcon />
          </IconButton>
        }
      />
      <PopoverPopup side="left" align="start" sideOffset={12}>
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
  theme,
  tokens,
  disabled,
  open,
  onOpenChange,
  onRename,
  apply,
}: {
  token: CanvasToken;
  theme: CanvasTokenTheme;
  tokens: readonly CanvasToken[];
  disabled: boolean;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onRename: (to: string) => void;
  apply: ReturnType<typeof useTokenActions>["apply"];
}) {
  const gt = useGT();
  const m = useMessages();
  const [problem, setProblem] = useState<string | null>(null);
  const nameProblem = useNameProblem();
  const color = token.kind === "color";
  const shown = designTokenValue(token, theme);
  const resolve = (which: CanvasTokenTheme) => resolveDesignToken(tokens, token.name, which);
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
          {color ? (
            <TokenSwatch
              light={resolve("light")}
              dark={token.dark !== undefined ? resolve("dark") : null}
            />
          ) : null}
          <span className="min-w-0 flex-1 truncate">{token.name}</span>
          <span className="max-w-[45%] shrink-0 truncate text-muted-foreground tabular-nums">
            {shown}
          </span>
          <span className="flex size-3.5 shrink-0 items-center justify-center text-muted-foreground">
            {token.dark !== undefined ? <MoonIcon aria-hidden className="size-3" /> : null}
          </span>
        </PopoverTrigger>
        <PopoverPopup side="left" align="start" sideOffset={12}>
          <div className="flex w-64 flex-col gap-1.5">
            <PopoverTitle className="mb-0.5">{token.name}</PopoverTitle>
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
            <FormRow label={gt("Light")}>
              <TokenTextField
                ariaLabel={gt("Token value")}
                value={token.value}
                onCommit={(text) => {
                  if (text.trim())
                    void apply([{ type: "set", name: token.name, value: text.trim() }]);
                }}
              />
            </FormRow>
            <FormRow label={gt("Dark")}>
              <TokenTextField
                ariaLabel={gt("Token dark value")}
                placeholder={gt("Same as light")}
                value={token.dark ?? ""}
                onCommit={(text) =>
                  void apply([{ type: "set", name: token.name, dark: text.trim() || null }])
                }
              />
            </FormRow>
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
 * editor, with the theme frames render them in and an import from the linked project.
 */
export function TokensSection() {
  const gt = useGT();
  const m = useMessages();
  const { work, readOnly } = useCanvasEditor();
  const actions = useTokenActions(work);
  const tokens = work.tokens ?? [];
  const theme = work.tokenTheme ?? "light";
  const [query, setQuery] = useState("");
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
  return (
    <InspectorSection
      title={gt("Tokens")}
      empty={tokens.length === 0}
      disabled={readOnly}
      headerMenu={
        <>
          {importButton}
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
      <SegmentedPicker<CanvasTokenTheme>
        ariaLabel={gt("Token theme")}
        value={theme}
        disabled={readOnly}
        options={[
          { value: "light", label: gt("Light"), icon: <SunIcon className="size-3.5" /> },
          { value: "dark", label: gt("Dark"), icon: <MoonIcon className="size-3.5" /> },
        ]}
        onValueChange={(next) => {
          if (next !== theme) void actions.setTheme(next);
        }}
      />
      {tokens.length > SEARCH_THRESHOLD ? (
        <SearchInput
          size="sm"
          value={query}
          placeholder={gt("Search tokens")}
          aria-label={gt("Search tokens")}
          onChange={(event) => setQuery(event.target.value)}
        />
      ) : null}
      {groups.length === 0 ? (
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
                    theme={theme}
                    tokens={tokens}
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
    </InspectorSection>
  );
}
