import { useGT } from "gt-react";
import { CheckIcon } from "lucide-react";
import { useState, type KeyboardEvent } from "react";

import {
  CardButton,
  CardFooter,
  OptionKey,
  optionIndexForKey,
  type BotCardViewProps,
} from "./botCardParts";

/** Lettered options in the Questions card's look; a letter key picks one while the card has focus. */
export function ChoiceCard({ card, actions, busy, act }: BotCardViewProps<"choice">) {
  const gt = useGT();
  const { payload } = card;
  const answered = card.result?.action === "submit" ? card.result : null;
  const [picked, setPicked] = useState<readonly string[]>([]);
  const [other, setOther] = useState("");
  const open = actions.includes("submit");
  const waiting = busy !== null;
  const disabled = !open || waiting;
  const shown = answered ? (answered.ids ?? []) : picked;
  const shownOther = answered ? (answered.other ?? "") : other;
  const ready = picked.length > 0 || other.trim().length > 0;

  const pick = (id: string) => {
    if (disabled) return;
    if (payload.multi)
      setPicked((ids) => (ids.includes(id) ? ids.filter((value) => value !== id) : [...ids, id]));
    else {
      setPicked((ids) => (ids[0] === id ? [] : [id]));
      setOther("");
    }
  };
  const submit = () => {
    if (!ready || disabled) return;
    void act({
      action: "submit",
      ids: picked,
      ...(other.trim() ? { other: other.trim() } : {}),
    });
  };
  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.target instanceof HTMLInputElement || event.metaKey || event.ctrlKey || event.altKey)
      return;
    const index = optionIndexForKey(event.key, payload.options.length);
    if (index !== null) {
      event.preventDefault();
      pick(payload.options[index]!.id);
    } else if (event.key === "Enter" && ready) {
      event.preventDefault();
      submit();
    }
  };

  return (
    <>
      <div data-mbc-body="" onKeyDown={onKeyDown}>
        <p data-mbc-question="" dir="auto" data-thread-find-text="true">
          {payload.question}
        </p>
        {payload.multi && open ? <p data-mbc-meta="">{gt`Select all that apply`}</p> : null}
        <div
          data-matter-qp-options=""
          role="group"
          aria-label={payload.question}
          data-multi-select={payload.multi ? "" : undefined}
        >
          {payload.options.map((option, index) => {
            const selected = shown.includes(option.id);
            return (
              <button
                key={option.id}
                type="button"
                data-matter-qp-option=""
                data-selected={selected ? "" : undefined}
                aria-pressed={selected}
                disabled={disabled}
                onClick={() => pick(option.id)}
              >
                <OptionKey index={index} />
                <span data-matter-qp-option-text="">
                  <span dir="auto">
                    {option.label}
                    {option.id === payload.recommendedId ? (
                      <span data-mbc-recommended="">{gt`Recommended`}</span>
                    ) : null}
                  </span>
                  {option.detail ? (
                    <span data-matter-qp-option-description="">{option.detail}</span>
                  ) : null}
                </span>
                {payload.multi && selected ? (
                  <CheckIcon data-matter-qp-check="" aria-hidden />
                ) : null}
              </button>
            );
          })}
          {payload.allowOther && (open || shownOther) ? (
            <label
              data-matter-qp-option=""
              data-matter-qp-custom=""
              data-selected={shownOther.trim() ? "" : undefined}
              data-disabled={disabled ? "" : undefined}
            >
              <OptionKey index={payload.options.length} />
              <input
                type="text"
                value={shownOther}
                disabled={disabled}
                placeholder={gt`Something else…`}
                aria-label={gt`Your own answer`}
                dir="auto"
                autoComplete="off"
                onChange={(event) => {
                  setOther(event.target.value);
                  if (!payload.multi) setPicked([]);
                }}
                onKeyDown={(event) => {
                  if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
                  event.preventDefault();
                  submit();
                }}
              />
            </label>
          ) : null}
        </div>
      </div>
      {open ? (
        <CardFooter
          leading={
            actions.includes("dismiss") ? (
              <CardButton
                variant="quiet"
                disabled={waiting}
                busy={busy === "dismiss"}
                onClick={() => void act({ action: "dismiss" })}
              >
                {gt({ context: "button that dismisses the bot's question" })`Skip`}
              </CardButton>
            ) : null
          }
        >
          <CardButton
            variant="primary"
            disabled={waiting || !ready}
            busy={busy === "submit"}
            onClick={submit}
          >
            {gt({ context: "button that sends the answer to the bot's question" })`Submit`}
            <span data-mbc-enter="" aria-hidden>
              ↵
            </span>
          </CardButton>
        </CardFooter>
      ) : null}
    </>
  );
}
