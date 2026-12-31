import type { MatterBotComparisonOption } from "@t3tools/contracts/matterBotCards";
import { useGT } from "gt-react";
import { CheckIcon, MinusIcon, PlusIcon } from "lucide-react";

import { CardButton, CardField, CardFooter, type BotCardViewProps } from "./botCardParts";
import { RemoteImage } from "./botResultParts";

function Value({ value }: { readonly value: string | number | boolean | undefined }) {
  const gt = useGT();
  if (value === undefined || value === "") return <span data-mbc-subtle="">–</span>;
  if (typeof value === "boolean")
    return value ? (
      <span data-mbc-yes="">
        <CheckIcon aria-hidden />
        <span className="sr-only">{gt`Yes`}</span>
      </span>
    ) : (
      <span data-mbc-no="">
        <MinusIcon aria-hidden />
        <span className="sr-only">{gt`No`}</span>
      </span>
    );
  return <span dir="auto">{typeof value === "number" ? value.toLocaleString() : value}</span>;
}

function Points({
  items,
  kind,
}: {
  readonly items: readonly string[] | undefined;
  readonly kind: "pro" | "con";
}) {
  if (!items || items.length === 0) return <span data-mbc-subtle="">–</span>;
  const Glyph = kind === "pro" ? PlusIcon : MinusIcon;
  return (
    <ul data-mbc-points="" data-kind={kind}>
      {items.map((item) => (
        <li key={item}>
          <Glyph aria-hidden />
          <span dir="auto">{item}</span>
        </li>
      ))}
    </ul>
  );
}

/** 2–4 options side by side. With `pickable`, the user's pick goes to the bot. */
export function ComparisonCard({ card, actions, busy, act }: BotCardViewProps<"comparison">) {
  const gt = useGT();
  const { options, rows = [], summary, recommendedId } = card.payload;
  const canPick = actions.includes("submit");
  const picked = card.result?.action === "submit" ? card.result.ids?.[0] : undefined;
  const waiting = busy !== null;
  const hasPros = options.some((option) => (option.pros?.length ?? 0) > 0);
  const hasCons = options.some((option) => (option.cons?.length ?? 0) > 0);
  const hasImages = options.some((option) => option.imageUrl);
  const name = (option: MatterBotComparisonOption) =>
    option.url ? (
      <a data-mbc-inline-link="" href={option.url} target="_blank" rel="noopener noreferrer">
        {option.name}
      </a>
    ) : (
      option.name
    );
  const head = (option: MatterBotComparisonOption) => (
    <span data-mbc-compare-head="">
      {hasImages ? <RemoteImage src={option.imageUrl} ratio="4 / 3" label={option.name} /> : null}
      <span data-mbc-compare-name="" dir="auto">
        {name(option)}
      </span>
      {option.subtitle ? (
        <span data-mbc-subtle="" dir="auto">
          {option.subtitle}
        </span>
      ) : null}
      {option.id === recommendedId ? <span data-mbc-recommended="">{gt`Recommended`}</span> : null}
    </span>
  );
  const pick = (option: MatterBotComparisonOption) =>
    canPick ? (
      <CardButton
        variant={option.id === recommendedId ? "primary" : "secondary"}
        disabled={waiting}
        busy={busy === "submit"}
        aria-label={gt`Pick ${{ name: option.name }}`}
        onClick={() => void act({ action: "submit", ids: [option.id] })}
      >
        {gt({ context: "button that picks this option" })`Pick`}
      </CardButton>
    ) : picked === option.id ? (
      <span data-mbc-picked="">
        <CheckIcon aria-hidden />
        {gt({ context: "the option the user picked" })`Picked`}
      </span>
    ) : null;
  const prosLabel = gt({ context: "advantages of an option" })`Pros`;
  const consLabel = gt({ context: "drawbacks of an option" })`Cons`;
  return (
    <>
      <div data-mbc-body="">
        {summary ? (
          <p data-mbc-text="" dir="auto">
            {summary}
          </p>
        ) : null}
        <div
          data-mbc-table-scroll=""
          data-mbc-compare-wide=""
          tabIndex={0}
          aria-label={gt`Comparison`}
        >
          <table data-mbc-table="" data-mbc-compare="" data-columns={options.length}>
            <thead>
              <tr>
                <td aria-hidden />
                {options.map((option) => (
                  <th
                    key={option.id}
                    scope="col"
                    data-recommended={option.id === recommendedId ? "" : undefined}
                    data-selected={picked === option.id ? "" : undefined}
                  >
                    {head(option)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.key}>
                  <th scope="row">{row.label}</th>
                  {options.map((option) => (
                    <td key={option.id} data-selected={picked === option.id ? "" : undefined}>
                      <Value value={option.values?.[row.key]} />
                    </td>
                  ))}
                </tr>
              ))}
              {hasPros ? (
                <tr>
                  <th scope="row">{prosLabel}</th>
                  {options.map((option) => (
                    <td key={option.id} data-selected={picked === option.id ? "" : undefined}>
                      <Points items={option.pros} kind="pro" />
                    </td>
                  ))}
                </tr>
              ) : null}
              {hasCons ? (
                <tr>
                  <th scope="row">{consLabel}</th>
                  {options.map((option) => (
                    <td key={option.id} data-selected={picked === option.id ? "" : undefined}>
                      <Points items={option.cons} kind="con" />
                    </td>
                  ))}
                </tr>
              ) : null}
              {canPick || picked ? (
                <tr data-mbc-compare-pick="">
                  <td aria-hidden />
                  {options.map((option) => (
                    <td key={option.id} data-selected={picked === option.id ? "" : undefined}>
                      {pick(option)}
                    </td>
                  ))}
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>
        {/* A narrow card can't fit the options side by side: one well per option instead. */}
        <ul data-mbc-compare-stack="">
          {options.map((option) => (
            <li key={option.id} data-selected={picked === option.id ? "" : undefined}>
              {head(option)}
              {rows.length > 0 || hasPros || hasCons ? (
                <div data-mbc-fields="">
                  {rows.map((row) => (
                    <CardField key={row.key} label={row.label}>
                      <Value value={option.values?.[row.key]} />
                    </CardField>
                  ))}
                  {hasPros ? (
                    <CardField label={prosLabel}>
                      <Points items={option.pros} kind="pro" />
                    </CardField>
                  ) : null}
                  {hasCons ? (
                    <CardField label={consLabel}>
                      <Points items={option.cons} kind="con" />
                    </CardField>
                  ) : null}
                </div>
              ) : null}
              {canPick || picked === option.id ? (
                <span data-mbc-compare-stack-pick="">{pick(option)}</span>
              ) : null}
            </li>
          ))}
        </ul>
      </div>
      {canPick && actions.includes("dismiss") ? (
        <CardFooter
          leading={
            <CardButton
              variant="quiet"
              disabled={waiting}
              busy={busy === "dismiss"}
              onClick={() => void act({ action: "dismiss" })}
            >
              {gt({ context: "button that declines to pick any option" })`None of these`}
            </CardButton>
          }
        >
          {null}
        </CardFooter>
      ) : null}
    </>
  );
}
