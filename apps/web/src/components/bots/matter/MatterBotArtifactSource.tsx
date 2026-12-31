import type { MatterBotArtifact } from "@t3tools/contracts/matterBotArtifacts";
import { artifactSourceView } from "@t3tools/shared/matterArtifactMedia";
import { useGT } from "gt-react";
import {
  BoldIcon,
  CodeIcon,
  Heading2Icon,
  ItalicIcon,
  LinkIcon,
  ListIcon,
  ListOrderedIcon,
  TextQuoteIcon,
} from "lucide-react";
import { useRef, useState } from "react";

import { cn } from "../../../lib/utils";
import { Button } from "../../ui/button";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../../ui/tooltip";

type Format = "bold" | "italic" | "code" | "link" | "heading" | "bullets" | "numbers" | "quote";

function formatSelection(editor: HTMLTextAreaElement, format: Format) {
  let { selectionStart: start, selectionEnd: end } = editor;
  const text = editor.value;
  let replacement: string;
  let from = start;
  let to: number;
  if (format === "bold" || format === "italic" || format === "code") {
    const mark = { bold: "**", italic: "_", code: "`" }[format];
    const selected = text.slice(start, end);
    if (text.slice(0, start).endsWith(mark) && text.startsWith(mark, end)) {
      start -= mark.length;
      end += mark.length;
      replacement = selected;
      from = start;
    } else {
      replacement = mark + selected + mark;
      from += mark.length;
    }
    to = from + selected.length;
  } else if (format === "link") {
    const selected = text.slice(start, end);
    replacement = `[${selected}](https://)`;
    from += selected ? selected.length + 3 : 1;
    to = selected ? from + "https://".length : from;
  } else {
    const prefix = { heading: "## ", bullets: "- ", quote: "> ", numbers: "1. " }[format];
    if (end > start && text[end - 1] === "\n") end--;
    start = text.slice(0, start).lastIndexOf("\n") + 1;
    const newline = text.indexOf("\n", end);
    end = newline < 0 ? text.length : newline;
    const lines = text.slice(start, end).split("\n");
    const matches = lines.every((line) =>
      format === "numbers" ? /^\d+\. /.test(line) : line.startsWith(prefix),
    );
    replacement = lines
      .map((line, index) => {
        if (matches)
          return format === "numbers" ? line.replace(/^\d+\. /, "") : line.slice(prefix.length);
        const marker = format === "numbers" ? `${index + 1}. ` : prefix;
        return marker + line.replace(/^(?:#{1,6}|[-+*>]|\d+\.) /, "");
      })
      .join("\n");
    to = start + replacement.length;
    from = editor.selectionStart === editor.selectionEnd ? to : start;
  }
  editor.focus({ preventScroll: true });
  editor.setSelectionRange(start, end);
  // Native insertion keeps formatting in the same undo stack as typing.
  if (!editor.ownerDocument.execCommand("insertText", false, replacement)) {
    editor.setRangeText(replacement, start, end);
  }
  editor.setSelectionRange(from, to);
}

export function MatterBotArtifactSource({
  kind,
  content,
  label,
  readOnly,
  onChange,
}: {
  kind: MatterBotArtifact["kind"];
  content: string;
  label: string;
  readOnly: boolean;
  onChange: (content: string) => void;
}) {
  const gt = useGT();
  const ref = useRef<HTMLTextAreaElement>(null);
  const [view] = useState(artifactSourceView);
  const format = (style: Format) => {
    const editor = ref.current;
    if (!editor || readOnly || kind !== "doc") return;
    formatSelection(editor, style);
    onChange(view.edited(editor.value));
  };
  const tools = [
    ["heading", Heading2Icon, gt`Heading`],
    ["bold", BoldIcon, gt`Bold`],
    ["italic", ItalicIcon, gt`Italic`],
    ["code", CodeIcon, gt`Inline code`],
    ["link", LinkIcon, gt`Insert link`],
    ["bullets", ListIcon, gt`Bulleted list`],
    ["numbers", ListOrderedIcon, gt`Numbered list`],
    ["quote", TextQuoteIcon, gt`Block quote`],
  ] as const;
  return (
    <>
      {kind === "doc" && !readOnly ? (
        <div
          role="group"
          aria-label={gt`Formatting`}
          className="flex shrink-0 flex-wrap items-center gap-0.5 border-b px-3 py-1.5"
        >
          {tools.map(([style, Icon, name]) => (
            <Tooltip key={style}>
              <TooltipTrigger
                render={
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label={name}
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={() => format(style)}
                  />
                }
              >
                <Icon />
              </TooltipTrigger>
              <TooltipPopup side="bottom">{name}</TooltipPopup>
            </Tooltip>
          ))}
        </div>
      ) : null}
      <textarea
        ref={ref}
        aria-label={label}
        readOnly={readOnly}
        spellCheck={kind === "doc"}
        autoCapitalize="off"
        autoCorrect="off"
        className={cn(
          "min-h-24 flex-1 resize-none bg-transparent p-4 text-sm leading-relaxed outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring/40",
          kind !== "doc" && "font-mono",
        )}
        value={view.show(content)}
        placeholder={
          kind === "doc"
            ? gt`Write in Markdown…`
            : kind === "html"
              ? gt`Enter HTML…`
              : kind === "ui"
                ? gt`Enter JSON UI spec…`
                : gt`Enter React source…`
        }
        onChange={(event) => onChange(view.edited(event.target.value))}
        onKeyDown={(event) => {
          if (
            kind !== "doc" ||
            readOnly ||
            event.nativeEvent.isComposing ||
            event.altKey ||
            event.shiftKey ||
            !(event.metaKey || event.ctrlKey)
          )
            return;
          const key = event.key.toLowerCase();
          if (key !== "b" && key !== "i" && key !== "k") return;
          event.preventDefault();
          event.stopPropagation();
          if (!event.repeat) format(key === "b" ? "bold" : key === "i" ? "italic" : "link");
        }}
      />
    </>
  );
}
