import {
  ProviderDriverKind,
  type EnvironmentId,
  type MatterDecision,
  type MatterBotCard,
} from "@t3tools/contracts";
import { useGT, plural, part as gtPart } from "gt-react";
import {
  BracesIcon,
  ChevronDownIcon,
  CircleHelpIcon,
  GitBranchIcon,
  ImageIcon,
  ListChecksIcon,
  MailIcon,
  ShieldCheckIcon,
} from "lucide-react";
import { SHORT_PROVIDER_NAME } from "../matterProviderNames";
import { useState, type ReactNode } from "react";
import { useAssetUrls } from "../../assets/assetUrls";
import { ExpandedImageDialog } from "../chat/ExpandedImageDialog";
import { ProviderInstanceIcon } from "../chat/ProviderInstanceIcon";
import { PullRequestGlyph } from "../pullRequest/pullRequestIcons";
import { Tooltip, TooltipTrigger, TooltipPopup } from "../ui/tooltip";
import { PullRequestDiffStat } from "../pullRequest/pullRequestPresentation";
import { RelativeTime } from "../RelativeTime";
import { Button } from "../ui/button";

export function DecisionTag({
  category = "question",
}: {
  category: MatterDecision["visualCategory"];
}) {
  const gt = useGT();
  const [Icon, label] = (
    {
      ui: [ImageIcon, gt`Design`],
      code: [BracesIcon, gt`Code`],
      pr: [PullRequestGlyph.merged, gt`Pull request`],
      approval: [ShieldCheckIcon, gt`Approval`],
      plan: [ListChecksIcon, gt`Plan`],
      draft: [MailIcon, gt`Draft`],
      question: [CircleHelpIcon, gt`Question`],
    } as const
  )[category];
  return (
    <span className="inline-flex shrink-0 items-center gap-1 rounded-md border border-border bg-muted px-1.5 py-0.5 text-2xs font-medium text-foreground/80">
      <Icon className="size-3" />
      {label}
    </span>
  );
}

export function DecisionMeta({
  item,
  thread,
  open,
}: {
  item: MatterDecision;
  thread: string;
  open: ReactNode;
}) {
  const meta = item.meta;
  const provider =
    meta?.providerDriver && (SHORT_PROVIDER_NAME[meta.providerDriver] ?? meta.providerDriver);
  const project = meta?.projectName ?? thread;
  return (
    <>
      <DecisionTag category={item.visualCategory} />
      <span className="min-w-0 max-w-full grow basis-32 truncate">
        <span className="font-medium text-foreground">{project}</span>
        {thread.startsWith(project + " · ") ? thread.slice(project.length) : null}
      </span>
      {meta?.branch ? (
        <Tooltip>
          <TooltipTrigger
            render={<span />}
            className="inline-flex min-w-0 max-w-40 items-center gap-1 rounded border border-border/70 px-1.5 py-0.5 font-mono text-2xs"
          >
            <GitBranchIcon className="size-3 shrink-0" />
            <span className="truncate">{meta.branch}</span>
          </TooltipTrigger>
          <TooltipPopup>{meta.branch}</TooltipPopup>
        </Tooltip>
      ) : null}
      <span className="ms-auto inline-flex shrink-0 items-center gap-2">
        {meta?.providerDriver ? (
          <Tooltip>
            <TooltipTrigger render={<span />} aria-label={provider}>
              <ProviderInstanceIcon
                driverKind={ProviderDriverKind.make(meta.providerDriver)}
                displayName={provider ?? meta.providerDriver}
                size="compact"
                showBadge={false}
              />
            </TooltipTrigger>
            <TooltipPopup>{provider}</TooltipPopup>
          </Tooltip>
        ) : null}
        <span className="tabular-nums">
          <RelativeTime timestamp={item.createdAt} />
        </span>
        {open}
      </span>
    </>
  );
}

function DecisionMedia({
  item,
  environmentId,
}: {
  item: MatterDecision;
  environmentId: EnvironmentId;
}) {
  const gt = useGT();
  const media = item.media ?? [];
  const urls = useAssetUrls(
    environmentId,
    media.map((m) =>
      m._tag === "attachment"
        ? { ...m, disposition: "inline" as const }
        : { ...m, threadId: item.targetThreadId },
    ),
  );
  const [index, setIndex] = useState<number | null>(null);
  const [failed, setFailed] = useState<Set<string>>(new Set());
  const images = media.flatMap((m, i) => {
    const src = urls[i];
    const name =
      m._tag === "workspace-file"
        ? m.path.split(/[\\/]/).at(-1) || m.path
        : m._tag === "attachment"
          ? m.fileName
          : gt`Image`;
    return src ? [{ src, name, key: i + ":" + src }] : [];
  });
  if (!images.length) return null;
  return (
    <div className="mt-2 flex gap-2">
      {images.map(({ src, name, key }, i) => (
        <button
          type="button"
          key={key}
          disabled={failed.has(src)}
          className="h-20 min-w-0 max-w-36 flex-1 cursor-zoom-in disabled:cursor-default overflow-hidden rounded-lg border border-border bg-muted hover:border-foreground/40"
          onClick={() => setIndex(i)}
        >
          {failed.has(src) ? (
            <ImageIcon
              role="img"
              aria-label={gt`Image unavailable`}
              className="mx-auto size-5 text-muted-foreground"
            />
          ) : (
            <img
              onError={() => setFailed((prev) => new Set(prev).add(src))}
              className="size-full object-cover object-top"
              src={src}
              loading="lazy"
              alt={name}
            />
          )}
        </button>
      ))}
      {index !== null && images[index] ? (
        <ExpandedImageDialog preview={{ images, index }} onClose={() => setIndex(null)} />
      ) : null}
    </div>
  );
}

function keyedLines(lines: readonly string[]) {
  const occurrences = new Map<string, number>();
  return lines.map((text) => {
    const count = (occurrences.get(text) ?? 0) + 1;
    occurrences.set(text, count);
    return { text, key: count + ":" + text };
  });
}

function DecisionDiff({ diff }: { diff: NonNullable<MatterDecision["diffSummary"]> }) {
  const gt = useGT();
  const [expanded, setExpanded] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  const { totalAdditions: additions, totalDeletions: deletions, files, previewLines } = diff;
  const count = diff.totalFiles ?? files.length;
  const current = files.find((file) => file.path === selected);
  return (
    <div className="mt-2 space-y-1.5 text-xs">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-muted-foreground">{gt`${plural({ count }, { one: gtPart`${{ formatted: String(count) }} file`, other: gtPart`${{ formatted: String(count) }} files` })}`}</span>
        <PullRequestDiffStat additions={additions} deletions={deletions} />
        {additions + deletions > 0 ? (
          <span className="flex h-1.5 w-16 overflow-hidden rounded-sm" aria-hidden>
            <span className="bg-diff-addition" style={{ flexGrow: additions }} />
            <span className="bg-diff-deletion" style={{ flexGrow: deletions }} />
          </span>
        ) : null}
        {files.slice(0, 3).map((file) => (
          <Button
            key={file.path}
            variant={selected === file.path ? "default" : "ghost-muted"}
            size="micro"
            aria-pressed={selected === file.path}
            onClick={() => setSelected(selected === file.path ? null : file.path)}
          >
            <span className="max-w-32 truncate font-mono">{file.path.split("/").at(-1)}</span>
          </Button>
        ))}
        {previewLines?.length ? (
          <Button
            size="micro"
            variant="ghost-muted"
            aria-expanded={expanded}
            onClick={() => setExpanded(!expanded)}
          >
            {gt`Diff`}
            <ChevronDownIcon />
          </Button>
        ) : null}
      </div>
      {current ? (
        <div className="flex items-center gap-2 font-mono">
          <span className="truncate">{current.path}</span>
          <PullRequestDiffStat additions={current.additions} deletions={current.deletions} />
        </div>
      ) : null}
      {expanded ? (
        <pre className="overflow-auto rounded-md bg-muted/60 px-2.5 py-2">
          {diff.previewPath ? <span className="block font-medium">{diff.previewPath}</span> : null}
          {keyedLines(previewLines ?? []).map(({ text: line, key }) => (
            <span
              key={key}
              className={
                line.startsWith("+")
                  ? "block text-diff-addition-foreground"
                  : "block text-diff-deletion-foreground"
              }
            >
              {line}
            </span>
          ))}
        </pre>
      ) : null}
    </div>
  );
}

export function draftPreview(card: MatterBotCard): MatterDecision["draftPreview"] {
  if (card.kind === "email_draft")
    return {
      kind: card.kind,
      recipient: card.payload.to.join(", "),
      subject: card.payload.subject,
      snippet: card.payload.text.slice(0, 160),
    };
  if (card.kind === "message_draft")
    return {
      kind: card.kind,
      recipient: card.payload.where,
      snippet: card.payload.text.slice(0, 160),
    };
  return undefined;
}
export function DecisionDraft({ draft }: { draft: NonNullable<MatterDecision["draftPreview"]> }) {
  return (
    <span className="mt-2 block rounded-md bg-muted/60 px-3 py-2 text-xs">
      <span className="block truncate font-medium">{draft.recipient}</span>
      {draft.subject ? <span className="block truncate">{draft.subject}</span> : null}
      <span className="block truncate text-muted-foreground">{draft.snippet}</span>
    </span>
  );
}

export function DecisionVisuals({
  item,
  environmentId,
}: {
  item: MatterDecision;
  environmentId: EnvironmentId;
}) {
  const gt = useGT();
  const plan = item.planPreview;
  const approval = item.approvalPreview;
  return (
    <>
      {item.media?.length ? <DecisionMedia item={item} environmentId={environmentId} /> : null}
      {plan?.steps.length ? (
        <ol className="mt-2 space-y-1 text-xs">
          {keyedLines(plan.steps).map(({ text: step, key }, index) => (
            <li key={key} className="flex items-center gap-2">
              <span className="grid size-4 shrink-0 place-items-center rounded border border-border bg-muted text-2xs font-medium text-foreground tabular-nums">
                {index + 1}
              </span>
              <span className="truncate">{step}</span>
            </li>
          ))}
          {plan.totalSteps > plan.steps.length ? (
            <li className="ps-6 text-muted-foreground">{gt`+${{ count: String(plan.totalSteps - plan.steps.length) }} more`}</li>
          ) : null}
        </ol>
      ) : null}
      {approval?.risk === "elevated" ? (
        <span className="mt-2 inline-flex rounded-md border border-warning/70 bg-warning-surface px-2 py-0.5 text-xs font-semibold text-warning-foreground">{gt`Elevated access`}</span>
      ) : null}
      {approval ? (
        <code className="mt-2 block w-fit max-w-full rounded-md bg-muted px-2 py-1 text-xs whitespace-pre-wrap wrap-anywhere">
          {approval.commandOrTool}
          {approval.target ? " · " + approval.target : ""}
        </code>
      ) : null}
      {item.draftPreview ? <DecisionDraft draft={item.draftPreview} /> : null}
      {item.diffSummary ? <DecisionDiff diff={item.diffSummary} /> : null}
    </>
  );
}
