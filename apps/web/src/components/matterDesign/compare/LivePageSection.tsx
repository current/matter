import { useGT } from "gt-react";
import { XIcon } from "lucide-react";
import { useId, useState } from "react";

import { cn } from "~/lib/utils";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../../ui/tooltip";
import {
  INSPECTOR_FIELD_CLASS_NAME,
  INSPECTOR_INPUT_CLASS_NAME,
  InspectorActionRow,
  InspectorSection,
} from "../inspector/InspectorControls";
import type { InspectorModel } from "../inspector/useInspectorModel";
import { liveUrlFromInput } from "./liveUrlInput";
import { useDesignCompare } from "./useDesignCompare";

/**
 * One frame's link to the page of the running app it is built as, and Compare with build,
 * which opens that page in the chat's preview with the frame against it.
 */
export function LivePageSection({ model }: { model: InspectorModel }) {
  const gt = useGT();
  const compare = useDesignCompare();
  const [draft, setDraft] = useState<string | null>(null);
  const errorId = useId();
  const { editor, readOnly } = model;
  const item = model.targets.length === 1 ? model.targets[0]!.item : null;
  if (item?.kind !== "frame") return null;
  const frameId = item.frameId;
  const saved = editor.frame(frameId)?.liveUrl ?? null;
  const value = draft ?? saved ?? "";
  const invalid = draft !== null && draft.trim() !== "" && liveUrlFromInput(draft) === null;
  // A draft (a mistyped one too) clears with the same ×, so an error never hides the way out.
  const clearable = !readOnly && (draft !== null ? draft !== "" : saved !== null);
  const clearLabel = saved ? gt("Remove live page") : gt("Clear");
  const save = (liveUrl: string | null) =>
    void editor.run({ kind: "layout", frames: [{ id: frameId, liveUrl }] });
  const commit = (text: string) => {
    const next = text.trim() === "" ? "" : liveUrlFromInput(text);
    if (next === null) return;
    setDraft(null);
    if (next === (saved ?? "")) return;
    save(next === "" ? null : next);
  };
  return (
    <InspectorSection title={gt("Live page")}>
      <span
        className={cn(
          INSPECTOR_FIELD_CLASS_NAME,
          "data-invalid:border-destructive/36 data-invalid:focus-within:border-destructive/64 data-invalid:focus-within:ring-destructive/16",
        )}
        data-invalid={invalid ? "" : undefined}
      >
        <input
          aria-label={gt("Live page URL or route")}
          aria-invalid={invalid || undefined}
          aria-describedby={invalid ? errorId : undefined}
          className={INSPECTOR_INPUT_CLASS_NAME}
          disabled={readOnly}
          placeholder={gt("/route or http://…")}
          spellCheck={false}
          value={value}
          onChange={(event) => setDraft(event.target.value)}
          onBlur={(event) => {
            if (draft !== null) commit(event.target.value);
          }}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              commit(event.currentTarget.value);
            } else if (event.key === "Escape") {
              event.preventDefault();
              setDraft(null);
            }
          }}
        />
        {clearable ? (
          <Tooltip>
            <TooltipTrigger
              render={
                <button
                  type="button"
                  aria-label={clearLabel}
                  className="-me-0.5 flex size-4 shrink-0 items-center justify-center rounded-sm text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
                  // Keeps the field from committing its draft on the blur this press would cause.
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => {
                    setDraft(null);
                    if (saved) save(null);
                  }}
                />
              }
            >
              <XIcon aria-hidden className="size-3" />
            </TooltipTrigger>
            <TooltipPopup>{clearLabel}</TooltipPopup>
          </Tooltip>
        ) : null}
      </span>
      {invalid ? (
        <p id={errorId} className="-mt-1 text-2xs text-destructive-foreground/90">
          {gt("Use http://, https:// or a /route.")}
        </p>
      ) : null}
      <InspectorActionRow
        label={gt("Compare with build")}
        disabled={!saved || !compare}
        onClick={() => compare?.(frameId)}
      />
      {saved && !compare ? (
        <p className="text-xs text-muted-foreground">
          {gt("Open this canvas beside a chat to compare it with the chat's preview.")}
        </p>
      ) : null}
    </InspectorSection>
  );
}
