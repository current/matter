import type { MatterBotShipmentStage } from "@t3tools/contracts/matterBotCards";
import {
  parseCardDate,
  shipmentSteps,
  type ShipmentStep,
} from "@t3tools/client-runtime/matter/bot-cards";
import { useGT } from "gt-react";

import { CardField, CardFooter, type BotCardViewProps } from "./botCardParts";
import { CardLinkButton, CopyButton } from "./botResultParts";

type Gt = ReturnType<typeof useGT>;

function stageLabel(stage: MatterBotShipmentStage | ShipmentStep, gt: Gt): string {
  switch (stage) {
    case "ordered":
      return gt({ context: "a package's delivery stage" })`Ordered`;
    case "shipped":
      return gt({ context: "a package's delivery stage" })`Shipped`;
    case "out_for_delivery":
      return gt({ context: "a package's delivery stage" })`Out for delivery`;
    case "delivered":
      return gt({ context: "a package's delivery stage" })`Delivered`;
    case "exception":
      return gt({ context: "a package's delivery stage" })`Problem with delivery`;
  }
}

function sameAsStage(text: string, stage: string): boolean {
  return text.trim().toLowerCase() === stage.trim().toLowerCase();
}

/** "Tue, Dec 15" for a date, with the time for an instant. */
function formatCardDate(value: string, withWeekday = true): string {
  const parsed = parseCardDate(value);
  if (!parsed) return value;
  return new Intl.DateTimeFormat(undefined, {
    ...(withWeekday ? { weekday: "short" } : {}),
    month: "short",
    day: "numeric",
    ...(parsed.dateOnly ? {} : { hour: "numeric", minute: "2-digit" }),
  }).format(parsed.date);
}

/** A package on its way: a stage stepper, the ETA and the latest scan. */
export function ShipmentCard({ card }: BotCardViewProps<"shipment">) {
  const gt = useGT();
  const p = card.payload;
  const steps = shipmentSteps(p);
  const delivered = p.stage === "delivered";
  const latest = p.lastEvent ?? p.stops?.at(-1);
  const repeatsStage = latest ? sameAsStage(latest.text, stageLabel(p.stage, gt)) : false;
  return (
    <>
      <div data-mbc-body="">
        <div data-mbc-shipment-head="" data-stage={p.stage}>
          <span data-mbc-shipment-stage="">{stageLabel(p.stage, gt)}</span>
          {p.eta && !delivered ? (
            <span data-mbc-shipment-eta="">
              {gt({
                context: "when a package is expected",
              })`Arrives ${{ date: formatCardDate(p.eta) }}`}
            </span>
          ) : null}
        </div>
        <ol data-mbc-stepper="" aria-label={gt`Delivery progress`}>
          {steps.map((step) => (
            <li
              key={step.stage}
              data-mbc-step-state={step.state}
              aria-current={step.state === "current" ? "step" : undefined}
            >
              <span data-mbc-stepper-dot="" aria-hidden />
              <span data-mbc-stepper-label="">{stageLabel(step.stage, gt)}</span>
            </li>
          ))}
        </ol>
        <div data-mbc-fields="">
          {latest ? (
            <CardField label={gt({ context: "the latest tracking scan" })`Latest`}>
              <span data-mbc-stack="">
                {repeatsStage ? null : <span dir="auto">{latest.text}</span>}
                {latest.location || latest.at ? (
                  <span data-mbc-subtle={repeatsStage ? undefined : ""} dir="auto">
                    {[latest.location, latest.at ? formatCardDate(latest.at) : null]
                      .filter(Boolean)
                      .join(" · ")}
                  </span>
                ) : null}
              </span>
            </CardField>
          ) : null}
          {p.carrier ? (
            <CardField label={gt({ context: "the company delivering a package" })`Carrier`}>
              <span dir="auto">{p.carrier}</span>
            </CardField>
          ) : null}
          {p.trackingNumber ? (
            <CardField label={gt({ context: "a package's tracking number" })`Tracking`}>
              <span data-mbc-copy-row="">
                <span data-mbc-mono="" dir="ltr">
                  {p.trackingNumber}
                </span>
                <CopyButton value={p.trackingNumber} label={gt`Copy tracking number`} />
              </span>
            </CardField>
          ) : null}
        </div>
      </div>
      {p.trackingUrl ? (
        <CardFooter>
          <CardLinkButton href={p.trackingUrl}>
            {gt({ context: "button that opens the carrier's tracking page" })`Track`}
          </CardLinkButton>
        </CardFooter>
      ) : null}
    </>
  );
}
