import { useRef, useState, type ReactNode } from "react";

import { cn } from "~/lib/utils";
import {
  INSPECTOR_FIELD_CLASS_NAME,
  INSPECTOR_INPUT_CLASS_NAME,
  InspectorRow,
} from "./InspectorControls";

/** A one-line text field: Enter or blur commits a change, Escape puts the saved text back. */
export function TokenTextField({
  ariaLabel,
  value,
  placeholder,
  disabled = false,
  autoFocus = false,
  leading,
  onCommit,
  onDraft,
}: {
  ariaLabel: string;
  value: string;
  placeholder?: string | undefined;
  disabled?: boolean;
  autoFocus?: boolean;
  leading?: ReactNode;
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
    <div
      className={cn(INSPECTOR_FIELD_CLASS_NAME, leading !== undefined && "gap-2 ps-1")}
      data-disabled={disabled ? "" : undefined}
    >
      {leading}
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

export function FormRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <InspectorRow label={label} columns={1}>
      {children}
    </InspectorRow>
  );
}
