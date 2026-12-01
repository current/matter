import { Popover as PopoverPrimitive } from "@base-ui/react/popover";
import { useGT } from "gt-react";
import { PipetteIcon, SwatchBookIcon, Unlink2Icon, XIcon } from "lucide-react";
import {
  designWorkTokens,
  resolveDesignToken,
} from "@t3tools/shared/matterDesign/designCanvasTokens";
import { useEffect, useRef, useState, type ReactNode } from "react";

import { useStableCallback } from "~/hooks/useStableCallback";
import { cn } from "~/lib/utils";
import { INSPECTOR_POPOVER_GAP, inspectorEdgeAnchor } from "./inspectorPopoverAnchor";
import { Popover, PopoverPopup, PopoverTrigger } from "../../ui/popover";
import { Toggle } from "../../ui/toggle";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../../ui/tooltip";
import { IconButton } from "../ui/icon-button";
import { useCanvasEditor } from "../editor/CanvasEditorContext";
import { ColorPicker } from "./ColorPicker";
import { ColorSwatch } from "./ColorSwatch";
import {
  INSPECTOR_FIELD_CLASS_NAME,
  INSPECTOR_INPUT_CLASS_NAME,
  InspectorNumberField,
  InspectorPropertyRow,
} from "./InspectorControls";
import { isOutOfSrgb, parseWideColor } from "./inspectorColor";
import {
  formatHex,
  isMixed,
  sameColor,
  toCssColor,
  type MaybeMixed,
  type Rgba,
} from "./inspectorValues";
import { colorTokensOf, tokenReference, tokenValueOf } from "./inspectorTokens";
import { TokenPicker } from "./TokenPicker";
import { collectFrameColors, resolveCssColor } from "./useInspectorModel";

const COMMIT_DELAY_MS = 150;
const FALLBACK_COLOR: Rgba = { r: 0, g: 0, b: 0, a: 1 };

/** Keys typed into a field never reach the picker's own shortcuts. */
const isTypingTarget = (target: EventTarget | null) =>
  target instanceof HTMLElement &&
  (target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName));

type EyeDropperConstructor = new () => { open: () => Promise<{ sRGBHex: string }> };
const eyeDropper = (): EyeDropperConstructor | null =>
  typeof window !== "undefined" && "EyeDropper" in window
    ? ((window as unknown as { EyeDropper: EyeDropperConstructor }).EyeDropper ?? null)
    : null;

/** The hex text of a color; Enter or blur submits, Escape restores the stored value. */
function HexInput({
  color,
  mixed,
  ariaLabel,
  disabled,
  className,
  onSubmit,
}: {
  color: Rgba | null;
  mixed: boolean;
  ariaLabel: string;
  disabled: boolean;
  className?: string;
  onSubmit: (text: string) => void;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  /** Escape discards the typed color; the blur it causes must not submit it. */
  const discardOnBlur = useRef(false);
  const submit = () => {
    if (draft === null) return;
    setDraft(null);
    onSubmit(draft);
  };
  return (
    <input
      aria-label={ariaLabel}
      className={cn(INSPECTOR_INPUT_CLASS_NAME, "uppercase", className)}
      disabled={disabled}
      spellCheck={false}
      placeholder={mixed ? "–" : undefined}
      value={draft ?? (mixed ? "" : color ? formatHex(color) : "")}
      onFocus={(event) => event.currentTarget.select()}
      onChange={(event) => setDraft(event.currentTarget.value)}
      onBlur={() => {
        if (discardOnBlur.current) {
          discardOnBlur.current = false;
          setDraft(null);
        } else submit();
      }}
      onKeyDown={(event) => {
        if (event.key === "Enter") {
          submit();
          event.currentTarget.select();
        } else if (event.key === "Escape") {
          setDraft(null);
          discardOnBlur.current = true;
          event.currentTarget.blur();
        }
      }}
    />
  );
}

export function ColorField({
  value,
  ariaLabel,
  disabled = false,
  frameRoot,
  onPreview,
  onCommit,
  removeLabel,
  onRemove,
  trailing,
  tokens = true,
}: {
  /** Any CSS color (computed values are fine), `var(--token)`, MIXED, or null when unset. */
  value: MaybeMixed<string> | null;
  ariaLabel: string;
  disabled?: boolean;
  /** The frame whose colors are offered as swatches. */
  frameRoot?: (() => HTMLElement | null) | undefined;
  onPreview: (color: string) => void;
  onCommit: (color: string) => void;
  /** The row's remove button (Fill, Text color, Border); omitted inside popovers. */
  removeLabel?: string | undefined;
  onRemove?: (() => void) | undefined;
  /** A control at the end of the field (a fill's type menu, a gradient stop's position). */
  trailing?: ReactNode;
  /**
   * Offers the work's colour tokens. Off where a binding would not survive (the page colour sits
   * outside the frames that declare tokens; shadows are read back resolved).
   */
  tokens?: boolean;
}) {
  const popoverAnchorRef = useRef<HTMLButtonElement>(null);
  const gt = useGT();
  const { work } = useCanvasEditor();
  const colorTokens = tokens ? colorTokensOf(work) : [];
  const mixed = isMixed(value);
  const bound = value === null || isMixed(value) ? null : tokenReference(value);
  const boundValue = bound
    ? resolveDesignToken(designWorkTokens(work), bound, work.tokenTheme)
    : null;
  const color =
    value === null || isMixed(value) ? null : resolveCssColor(bound ? (boundValue ?? "") : value);
  const [open, setOpen] = useState(false);
  const [previous, setPrevious] = useState<Rgba | null>(null);
  const [draft, setDraft] = useState<Rgba | null>(null);
  /** The stored colour is wider than sRGB (oklch, display-p3): the picker shows Clipped. */
  const wide = value === null || isMixed(value) ? null : parseWideColor(boundValue ?? value);
  const clipped = wide !== null && isOutOfSrgb(wide.linear);
  const [frameColors, setFrameColors] = useState<string[]>([]);
  const timer = useRef<number | null>(null);
  const dragging = useRef(false);
  const pending = useRef<Rgba | null>(null);
  const committed = useRef<Rgba | null>(null);
  const latestCommit = useStableCallback(onCommit);

  const shown = draft ?? color;

  const flush = useStableCallback(() => {
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = null;
    const next = pending.current;
    pending.current = null;
    if (!next || (committed.current && sameColor(next, committed.current))) return;
    committed.current = next;
    latestCommit(toCssColor(next));
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a color still waiting on its commit timer at unmount is saved to the layers it previewed
  useEffect(() => () => flush(), [flush]);

  /** Live preview now; persist once the pointer is up and the color has settled. */
  const change = (next: Rgba, immediate = false) => {
    setDraft(next);
    onPreview(toCssColor(next));
    pending.current = next;
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = null;
    if (immediate) flush();
    else if (!dragging.current) timer.current = window.setTimeout(flush, COMMIT_DELAY_MS);
  };

  const commitNow = (next: Rgba) => {
    committed.current = null;
    change(next, true);
    // Outside the popover there is no draft to keep; show the stored value again.
    if (!open) setDraft(null);
  };

  const handleOpenChange = (next: boolean) => {
    if (disabled) return;
    setOpen(next);
    if (next) {
      committed.current = color;
      setPrevious(color);
      const root = frameRoot?.();
      setFrameColors(root ? collectFrameColors(root) : []);
    } else {
      flush();
      setDraft(null);
    }
  };

  const startDrag = () => {
    dragging.current = true;
    const release = () => {
      dragging.current = false;
      if (pending.current) {
        if (timer.current !== null) window.clearTimeout(timer.current);
        timer.current = window.setTimeout(flush, COMMIT_DELAY_MS);
      }
    };
    window.addEventListener("pointerup", release, { once: true, capture: true });
  };

  const submitHex = (text: string) => {
    const trimmed = text.trim();
    if (!trimmed) return;
    const typed = resolveCssColor(/^[0-9a-f]{3,8}$/i.test(trimmed) ? `#${trimmed}` : trimmed);
    if (!typed) return;
    // A bare hex keeps the current opacity, which has its own field.
    const keepAlpha = /^#?(?:[0-9a-f]{3}|[0-9a-f]{6})$/i.test(trimmed) && shown;
    commitNow(keepAlpha ? { ...typed, a: shown.a } : typed);
  };

  /**
   * A colour typed in the picker's text field: kept as written when it is wider than sRGB
   * (so OKLCH and Display P3 survive), otherwise saved like any pick.
   */
  const commitText = (text: string) => {
    const wide = parseWideColor(text);
    if (wide && isOutOfSrgb(wide.linear)) {
      if (timer.current !== null) window.clearTimeout(timer.current);
      timer.current = null;
      pending.current = null;
      committed.current = null;
      onPreview(text);
      latestCommit(text);
      setDraft(null);
      return;
    }
    const typed = resolveCssColor(text);
    if (typed) commitNow(typed);
  };

  const pickFromScreen = async () => {
    const Constructor = eyeDropper();
    if (!Constructor) return;
    try {
      const result = await new Constructor().open();
      const picked = resolveCssColor(result.sRGBHex);
      if (picked) commitNow(picked);
    } catch {
      // Escape cancels the eyedropper; nothing changes.
    }
  };

  const alphaPercent = shown ? Math.round(shown.a * 100) : null;
  const opacityProps = {
    ariaLabel: gt("{name} opacity", { name: ariaLabel }),
    suffix: "%",
    unit: "%",
    min: 0,
    max: 100,
    value: alphaPercent,
    mixed,
    disabled: disabled || (!shown && !mixed),
    onPreview: (percent: number) => {
      const base = shown ?? FALLBACK_COLOR;
      onPreview(toCssColor({ ...base, a: percent / 100 }));
    },
  };
  const commitOpacity = (percent: number) => {
    const base = shown ?? FALLBACK_COLOR;
    commitNow({ ...base, a: Math.min(100, Math.max(0, percent)) / 100 });
  };
  const hasEyedropper = eyeDropper() !== null;

  const pickToken = (name: string) => {
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = null;
    pending.current = null;
    committed.current = null;
    setDraft(null);
    onCommit(tokenValueOf(name));
  };

  return (
    <InspectorPropertyRow
      active={open}
      disabled={disabled}
      removeLabel={removeLabel}
      onRemove={onRemove}
    >
      <Popover open={open} onOpenChange={handleOpenChange}>
        <PopoverTrigger
          ref={popoverAnchorRef}
          disabled={disabled}
          aria-label={gt("Open the color picker for {name}", { name: ariaLabel })}
          render={
            <button
              type="button"
              className={
                open
                  ? "flex shrink-0 rounded-sm outline-2 -outline-offset-2 outline-ring"
                  : "flex shrink-0 rounded-sm outline-none focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
              }
            />
          }
        >
          <ColorSwatch color={shown} mixed={mixed && !draft} />
        </PopoverTrigger>
        <PopoverPopup
          side="left"
          align="start"
          sideOffset={INSPECTOR_POPOVER_GAP}
          anchor={() => inspectorEdgeAnchor(popoverAnchorRef.current)}
          padding="compact"
          variant="solid"
        >
          <div
            className="flex w-106 flex-col gap-3"
            onKeyDown={(event) => {
              if (isTypingTarget(event.target) || event.metaKey || event.ctrlKey || event.altKey)
                return;
              // The picker's keys: I picks from the screen, Enter closes.
              if (event.key.toLowerCase() === "i" && hasEyedropper) {
                event.preventDefault();
                void pickFromScreen();
              } else if (event.key === "Enter" && !(event.target instanceof HTMLButtonElement)) {
                event.preventDefault();
                handleOpenChange(false);
              }
            }}
          >
            <div className="-my-1 flex items-center gap-1">
              <PopoverPrimitive.Title className="min-w-0 flex-1 truncate text-xs font-medium">
                {ariaLabel}
              </PopoverPrimitive.Title>
              {hasEyedropper ? (
                <IconButton
                  label={gt("Pick a color from the screen")}
                  tooltip={gt("Pick a color from the screen")}
                  onClick={() => void pickFromScreen()}
                >
                  <PipetteIcon />
                </IconButton>
              ) : null}
              <IconButton
                label={gt("Close the color picker")}
                tooltip={gt("Close the color picker")}
                className="-me-1"
                onClick={() => handleOpenChange(false)}
              >
                <XIcon />
              </IconButton>
            </div>
            <div className="flex flex-col gap-2">
              <ColorPicker
                color={shown ?? FALLBACK_COLOR}
                previous={previous}
                clipped={clipped && draft === null}
                disabled={disabled}
                onChange={(next) => change(next)}
                onCommit={commitNow}
                onCommitText={commitText}
                onDragStart={startDrag}
              />
              <div className="flex gap-2">
                <div className={cn(INSPECTOR_FIELD_CLASS_NAME, "flex-1")}>
                  <HexInput
                    color={shown}
                    mixed={mixed && !draft}
                    ariaLabel={gt("{name} hex", { name: ariaLabel })}
                    disabled={disabled}
                    onSubmit={submitHex}
                  />
                </div>
                <InspectorNumberField
                  {...opacityProps}
                  className="w-16 shrink-0"
                  onCommit={(input) => {
                    if (input.kind === "length") commitOpacity(input.value);
                  }}
                />
              </div>
            </div>
            {frameColors.length > 0 ? (
              <div className="flex flex-col gap-1.5 border-t border-border pt-3">
                <span className="text-2xs font-medium text-muted-foreground">
                  {gt("Colors in this frame")}
                </span>
                <div className="flex flex-wrap gap-1">
                  {frameColors.map((swatch) => {
                    const rgba = resolveCssColor(swatch);
                    const current = rgba !== null && shown !== null && sameColor(rgba, shown);
                    return (
                      <Tooltip key={swatch}>
                        <TooltipTrigger
                          render={
                            <Toggle
                              size="xs"
                              aria-label={swatch}
                              pressed={current}
                              onPressedChange={() => rgba && commitNow(rgba)}
                            />
                          }
                        >
                          <ColorSwatch color={rgba} />
                        </TooltipTrigger>
                        <TooltipPopup>{swatch}</TooltipPopup>
                      </Tooltip>
                    );
                  })}
                </div>
              </div>
            ) : null}
          </div>
        </PopoverPopup>
      </Popover>
      {bound && !draft ? (
        <>
          <TokenPicker
            tokens={colorTokens}
            current={bound}
            title={ariaLabel}
            disabled={disabled}
            onPick={pickToken}
            trigger={
              <button
                type="button"
                aria-label={gt("{name} token, change it", { name: ariaLabel })}
                className="h-full min-w-0 flex-1 cursor-default truncate text-start outline-none focus-visible:underline"
              >
                <span className={boundValue ? undefined : "text-destructive-foreground"}>
                  {bound}
                </span>
              </button>
            }
          />
          {/* Detaching keeps the colour the token gives now, as a literal. */}
          <IconButton
            label={gt("Detach {name} from its token", { name: ariaLabel })}
            tooltip={gt("Detach token")}
            size="icon-micro"
            variant="ghost-muted"
            disabled={disabled || !boundValue}
            onClick={() => {
              const wideToken = boundValue ? parseWideColor(boundValue) : null;
              if (boundValue && wideToken && isOutOfSrgb(wideToken.linear)) onCommit(boundValue);
              else if (color) onCommit(toCssColor(color));
            }}
          >
            <Unlink2Icon />
          </IconButton>
        </>
      ) : (
        <>
          <HexInput
            color={shown}
            mixed={mixed && !draft}
            ariaLabel={ariaLabel}
            disabled={disabled}
            className="flex-1"
            onSubmit={submitHex}
          />
          <InspectorNumberField
            {...opacityProps}
            bare
            className="w-11 shrink-0 text-muted-foreground"
            alignEnd
            onCommit={(input) => {
              if (input.kind !== "length") return;
              const base = shown ?? FALLBACK_COLOR;
              onCommit(toCssColor({ ...base, a: Math.min(100, Math.max(0, input.value)) / 100 }));
            }}
          />
          {colorTokens.length > 0 ? (
            <TokenPicker
              tokens={colorTokens}
              current={null}
              title={ariaLabel}
              disabled={disabled}
              onPick={pickToken}
              trigger={
                <IconButton
                  label={gt("Use a token for {name}", { name: ariaLabel })}
                  tooltip={gt("Use a token")}
                  size="icon-micro"
                  variant="ghost-muted"
                >
                  <SwatchBookIcon />
                </IconButton>
              }
            />
          ) : null}
        </>
      )}
      {trailing}
    </InspectorPropertyRow>
  );
}
