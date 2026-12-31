// Adapted from Rakazo for Matter. Apache-2.0, see matter/NOTICE.
import type { MatterBotCardPreviewRow } from "@t3tools/contracts/matterBotCards";

export function RoutineApprovalDetail({ rows }: { rows: readonly MatterBotCardPreviewRow[] }) {
  return (
    <dl className="min-w-0 divide-y divide-border">
      {rows.map(({ label, value }) => (
        <div key={JSON.stringify([label, value])} className="space-y-1 py-3 first:pt-0 last:pb-0">
          <dt className="text-sm font-medium wrap-anywhere" dir="auto">
            {label}
          </dt>
          <dd
            className="text-sm whitespace-pre-wrap wrap-anywhere text-muted-foreground"
            dir="auto"
          >
            {value}
          </dd>
        </div>
      ))}
    </dl>
  );
}
