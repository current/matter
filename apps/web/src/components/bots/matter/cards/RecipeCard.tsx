/* oxlint-disable shadcn/no-unknown-classes -- `mk-chip` comes from the Matter kit stylesheet (matter/kit.css), which loads outside Tailwind. */
import { recipeIngredientsText } from "@t3tools/client-runtime/matter/bot-cards";
import { useGT } from "gt-react";
import { CookingPotIcon } from "lucide-react";
import { useState } from "react";

import { useCopyToClipboard } from "../../../../hooks/useCopyToClipboard";
import { Checkbox } from "../../../ui/checkbox";
import { CardButton, CardFooter, type BotCardViewProps } from "./botCardParts";
import { CardLinkButton, RemoteImage } from "./botResultParts";

const INGREDIENTS_SHOWN = 8;
const STEPS_SHOWN = 3;

/**
 * A recipe: picture, timings, ingredients the user ticks off on this device and numbered steps.
 * Long lists fold; the ticks live only here and reach nobody.
 */
export function RecipeCard({ card }: BotCardViewProps<"recipe">) {
  const gt = useGT();
  const r = card.payload;
  const [have, setHave] = useState<ReadonlySet<number>>(() => new Set());
  const [allIngredients, setAllIngredients] = useState(false);
  const [allSteps, setAllSteps] = useState(false);
  const { copyToClipboard, isCopied } = useCopyToClipboard();
  const ingredients = r.ingredients.map((item, index) => ({
    ...item,
    index,
    heading: item.group && item.group !== r.ingredients[index - 1]?.group ? item.group : null,
  }));
  const shownIngredients = allIngredients ? ingredients : ingredients.slice(0, INGREDIENTS_SHOWN);
  const steps = allSteps ? r.steps : r.steps.slice(0, STEPS_SHOWN);
  const facts = [r.servings, ...(r.times ?? []).map((row) => `${row.label} ${row.value}`)].filter(
    (fact): fact is string => Boolean(fact && fact.trim()),
  );
  const toggle = (index: number, on: boolean) =>
    setHave((current) => {
      const next = new Set(current);
      if (on) next.add(index);
      else next.delete(index);
      return next;
    });
  return (
    <>
      <div data-mbc-body="">
        {r.imageUrl ? (
          <RemoteImage
            src={r.imageUrl}
            ratio="2 / 1"
            label={r.name}
            fallback={<CookingPotIcon aria-hidden />}
          />
        ) : null}
        {r.description ? (
          <p data-mbc-text="" dir="auto">
            {r.description}
          </p>
        ) : null}
        {facts.length > 0 ? (
          <span data-mbc-chips="">
            {facts.map((fact) => (
              <span key={fact} className="mk-chip" dir="auto">
                {fact}
              </span>
            ))}
          </span>
        ) : null}
        <section data-mbc-recipe-section="">
          <h4 data-mbc-detail-heading="">
            {gt({ context: "heading over a recipe's ingredients" })`Ingredients`}
            <span data-mbc-subtle="">
              {have.size > 0
                ? gt`${{ done: have.size }} of ${{ count: r.ingredients.length }}`
                : null}
            </span>
          </h4>
          <ul data-mbc-ingredients="">
            {shownIngredients.map((item) => {
              const id = `${card.id}-ingredient-${item.index}`;
              return (
                <li key={item.index} data-checked={have.has(item.index) ? "" : undefined}>
                  {item.heading ? (
                    <span data-mbc-ingredient-group="" dir="auto">
                      {item.heading}
                    </span>
                  ) : null}
                  <label data-mbc-ingredient="" htmlFor={id}>
                    <Checkbox
                      id={id}
                      variant="contrast"
                      checked={have.has(item.index)}
                      onCheckedChange={(checked) => toggle(item.index, checked === true)}
                    />
                    <span dir="auto">{item.text}</span>
                  </label>
                </li>
              );
            })}
          </ul>
          {r.ingredients.length > INGREDIENTS_SHOWN ? (
            <button
              type="button"
              data-mbc-more=""
              data-scroll-anchor-ignore
              aria-expanded={allIngredients}
              onClick={() => setAllIngredients((value) => !value)}
            >
              {allIngredients
                ? gt`Fewer ingredients`
                : gt`All ${{ count: r.ingredients.length }} ingredients`}
            </button>
          ) : null}
        </section>
        <section data-mbc-recipe-section="">
          <h4 data-mbc-detail-heading="">
            {gt({ context: "heading over a recipe's method" })`Steps`}
          </h4>
          <ol data-mbc-steps="">
            {steps.map((step, index) => (
              // oxlint-disable-next-line react/no-array-index-key -- steps are ordered text with no id
              <li key={index} dir="auto">
                {step}
              </li>
            ))}
          </ol>
          {r.steps.length > STEPS_SHOWN ? (
            <button
              type="button"
              data-mbc-more=""
              data-scroll-anchor-ignore
              aria-expanded={allSteps}
              onClick={() => setAllSteps((value) => !value)}
            >
              {allSteps ? gt`Fewer steps` : gt`All ${{ count: r.steps.length }} steps`}
            </button>
          ) : null}
        </section>
      </div>
      <CardFooter
        leading={
          r.source ? (
            <span data-mbc-subtle="" dir="auto">
              {r.source}
            </span>
          ) : undefined
        }
      >
        <CardButton onClick={() => copyToClipboard(recipeIngredientsText(r), undefined)}>
          {isCopied ? gt`Copied` : gt`Copy ingredients`}
        </CardButton>
        {r.sourceUrl ? (
          <CardLinkButton href={r.sourceUrl}>
            {gt({ context: "button that opens a recipe's web page" })`Open recipe`}
          </CardLinkButton>
        ) : null}
      </CardFooter>
    </>
  );
}
