import { isDesignFrameLiveUrl } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { XIcon } from "lucide-react";
import { useState } from "react";

import { cn } from "~/lib/utils";
import {
  INSPECTOR_FIELD_CLASS_NAME,
  INSPECTOR_INPUT_CLASS_NAME,
  InspectorActionRow,
  InspectorSection,
} from "../inspector/InspectorControls";
import type { InspectorModel } from "../inspector/useInspectorModel";
import { IconButton } from "../ui/icon-button";
import { useDesignCompare } from "./useDesignCompare";

/**
 * One frame's link to the page of the running app it is built as, and Compare with build,
 * which opens that page in the chat's preview with the frame against it.
 */
export function LivePageSection({ model }: { model: InspectorModel }) {
  const gt = useGT();
  const compare = useDesignCompare();
  const [draft, setDraft] = useState<string | null>(null);
  const { editor, readOnly } = model;
  const item = model.targets.length === 1 ? model.targets[0]!.item : null;
  if (item?.kind !== "frame") return null;
  const frameId = item.frameId;
  const saved = editor.frame(frameId)?.liveUrl ?? null;
  const value = draft ?? saved ?? "";
  const invalid = draft !== null && draft.trim() !== "" && !isDesignFrameLiveUrl(draft.trim());
  const save = (liveUrl: string | null) =>
    void editor.run({ kind: "layout", frames: [{ id: frameId, liveUrl }] });
  const commit = (text: string) => {
    const next = text.trim();
    if (next !== "" && !isDesignFrameLiveUrl(next)) return;
    setDraft(null);
    if (next === (saved ?? "")) return;
    save(next === "" ? null : next);
  };
  return (
    <InspectorSection title={gt("Live page")}>
      <div className="flex min-w-0 items-center gap-2">
        <span
          className={cn(
            INSPECTOR_FIELD_CLASS_NAME,
            "flex-1 data-invalid:border-destructive/36 data-invalid:focus-within:border-destructive/64 data-invalid:focus-within:ring-destructive/16",
          )}
          data-invalid={invalid ? "" : undefined}
        >
          <input
            aria-label={gt("Live page URL or route")}
            aria-invalid={invalid || undefined}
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
        </span>
        {saved && !readOnly ? (
          <IconButton
            label={gt("Remove live page")}
            tooltip={gt("Remove live page")}
            className="-mx-1"
            onClick={() => {
              setDraft(null);
              save(null);
            }}
          >
            <XIcon />
          </IconButton>
        ) : null}
      </div>
      {invalid ? (
        <p className="text-xs text-destructive-foreground">
          {gt("Use a URL starting with http:// or https://, or a route like /settings.")}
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
