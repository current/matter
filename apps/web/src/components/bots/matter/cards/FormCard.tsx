import type { MatterBotFormField } from "@t3tools/contracts/matterBotCards";
import { useGT } from "gt-react";
import { useState } from "react";

import { Checkbox } from "../../../ui/checkbox";
import { Input } from "../../../ui/input";
import { Textarea } from "../../../ui/textarea";
import { CardButton, CardField, CardFooter, type BotCardViewProps } from "./botCardParts";

type FormValue = string | number | boolean;

const INPUT_TYPE: Partial<Record<MatterBotFormField["kind"], string>> = {
  text: "text",
  email: "email",
  url: "url",
  phone: "tel",
  number: "number",
  date: "date",
  time: "time",
  datetime: "datetime-local",
};

function initialValues(fields: readonly MatterBotFormField[]) {
  const values: Record<string, FormValue> = {};
  for (const field of fields) {
    if (field.default !== undefined) values[field.name] = field.default;
    else if (field.kind === "checkbox") values[field.name] = false;
  }
  return values;
}

const isFilled = (field: MatterBotFormField, value: FormValue | undefined) =>
  field.kind === "checkbox"
    ? value === true || !field.required
    : value !== undefined && String(value).trim().length > 0;

/** What the form sends: empty optional fields are left out, numbers go as numbers. */
function formValuesToSend(
  fields: readonly MatterBotFormField[],
  values: Readonly<Record<string, FormValue>>,
) {
  const out: Record<string, FormValue> = {};
  for (const field of fields) {
    const value = values[field.name];
    if (value === undefined || (typeof value === "string" && value.trim() === "")) continue;
    if (field.kind === "number" && typeof value === "string") {
      const number = Number(value);
      if (Number.isFinite(number)) out[field.name] = number;
    } else out[field.name] = value;
  }
  return out;
}

/** A few fields the bot asks for; never secrets (those go through request_secret). */
export function FormCard({ card, actions, busy, act }: BotCardViewProps<"form">) {
  const gt = useGT();
  const { fields } = card.payload;
  const [values, setValues] = useState<Record<string, FormValue>>(() => initialValues(fields));
  const answered = card.result?.action === "submit" ? (card.result.values ?? {}) : null;
  const open = actions.includes("submit");
  const waiting = busy !== null;
  const ready = fields.every((field) => !field.required || isFilled(field, values[field.name]));
  const set = (name: string, value: FormValue) => setValues((prev) => ({ ...prev, [name]: value }));

  if (answered || !open) {
    const shown = answered ?? {};
    return (
      <div data-mbc-body="" data-mbc-form="">
        {fields.map((field) => {
          const value = shown[field.name];
          return (
            <CardField key={field.name} label={field.label}>
              <span dir="auto">
                {value === undefined
                  ? gt`Not set`
                  : typeof value === "boolean"
                    ? value
                      ? gt({ context: "a checked form box" })`Yes`
                      : gt({ context: "an unchecked form box" })`No`
                    : String(value)}
              </span>
            </CardField>
          );
        })}
      </div>
    );
  }

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        if (!ready || waiting) return;
        void act({ action: "submit", values: formValuesToSend(fields, values) });
      }}
    >
      <div data-mbc-body="" data-mbc-form="">
        {fields.map((field) => {
          const id = `${card.id}-${field.name}`;
          const value = values[field.name];
          const label = (
            <span data-mbc-field-label="">
              {field.label}
              {field.required ? <span data-mbc-required="">{gt`required`}</span> : null}
            </span>
          );
          if (field.kind === "checkbox")
            return (
              <label key={field.name} data-mbc-check-row="">
                <Checkbox
                  checked={value === true}
                  disabled={waiting}
                  onCheckedChange={(checked) => set(field.name, checked === true)}
                />
                {label}
                {field.help ? <span data-mbc-help="">{field.help}</span> : null}
              </label>
            );
          return (
            <label key={field.name} data-mbc-input-row="" data-stacked="" htmlFor={id}>
              {label}
              {field.kind === "textarea" ? (
                <Textarea
                  id={id}
                  value={String(value ?? "")}
                  disabled={waiting}
                  rows={3}
                  dir="auto"
                  onChange={(event) => set(field.name, event.target.value)}
                />
              ) : field.kind === "select" ? (
                <span data-mbc-select="">
                  <select
                    id={id}
                    value={String(value ?? "")}
                    disabled={waiting}
                    onChange={(event) => set(field.name, event.target.value)}
                  >
                    <option value="" disabled={field.required}>
                      {gt`Choose…`}
                    </option>
                    {(field.options ?? []).map((option) => (
                      <option key={option} value={option}>
                        {option}
                      </option>
                    ))}
                  </select>
                </span>
              ) : (
                <Input
                  nativeInput
                  size="sm"
                  id={id}
                  type={INPUT_TYPE[field.kind] ?? "text"}
                  value={String(value ?? "")}
                  disabled={waiting}
                  dir="auto"
                  onChange={(event) => set(field.name, event.target.value)}
                />
              )}
              {field.help ? <span data-mbc-help="">{field.help}</span> : null}
            </label>
          );
        })}
      </div>
      <CardFooter
        leading={
          actions.includes("dismiss") ? (
            <CardButton
              variant="quiet"
              disabled={waiting}
              busy={busy === "dismiss"}
              onClick={() => void act({ action: "dismiss" })}
            >
              {gt({ context: "button that dismisses the bot's form" })`Skip`}
            </CardButton>
          ) : null
        }
      >
        <button
          type="submit"
          data-mbc-button="primary"
          disabled={waiting || !ready}
          aria-busy={busy === "submit" || undefined}
        >
          {card.payload.submitLabel ?? gt({ context: "button that sends a form" })`Submit`}
        </button>
      </CardFooter>
    </form>
  );
}
