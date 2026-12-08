import {
  secretRequestAnswerInput,
  secretRequestInputs,
  type SecretRequestInput,
  type SecretRequestItem,
} from "@t3tools/client-runtime/secret-request";

type Resolve = Parameters<typeof secretRequestInputs>[1];
type CardItem = Pick<SecretRequestItem, "id" | "threadId" | "label" | "placeholder" | "fields">;

export interface SecretCardField extends SecretRequestInput {
  readonly accessibilityLabel: string;
  /** A single input is labelled by the card's title, so only a card with fields shows labels. */
  readonly showsLabel: boolean;
  /** "next" moves to the following field with the keyboard up; the last one saves. */
  readonly returnKeyType: "next" | "done";
}

/** One input per field (or one for a plain request), masked unless the field says `secret: false`. */
export function secretCardFields(
  item: Pick<SecretRequestItem, "label" | "placeholder" | "fields">,
  resolve?: Resolve,
): ReadonlyArray<SecretCardField> {
  const multiple = item.fields !== undefined;
  const inputs = secretRequestInputs(item, resolve);
  return inputs.map((input, index) => ({
    ...input,
    accessibilityLabel: multiple ? input.label : item.label,
    showsLabel: multiple,
    returnKeyType: index === inputs.length - 1 ? "done" : "next",
  }));
}

/** The keys holding text, updated for one field; the same set when nothing changed. */
export function secretCardFilled(
  filled: ReadonlySet<string>,
  key: string,
  text: string,
): ReadonlySet<string> {
  const has = text.trim().length > 0;
  if (has === filled.has(key)) return filled;
  const next = new Set(filled);
  if (has) next.add(key);
  else next.delete(key);
  return next;
}

export function secretCardCanSave(
  fields: ReadonlyArray<SecretCardField>,
  filled: ReadonlySet<string>,
): boolean {
  return fields.length > 0 && fields.every((field) => filled.has(field.key));
}

/** The save answer for the typed values, or null until every field has a value. */
export function secretCardSaveInput(item: CardItem, values: ReadonlyMap<string, string>) {
  return secretRequestAnswerInput(item, { type: "save", values: Object.fromEntries(values) });
}

/**
 * Masked fields are emptied as the answer goes out: iOS offers to save a masked field that leaves
 * the screen with text in it as a login password. Plain fields (an email) keep their text, so a
 * failed answer only asks for the secrets again.
 */
export function secretCardKeysToClear(fields: ReadonlyArray<SecretCardField>): ReadonlySet<string> {
  return new Set(fields.flatMap((field) => (field.secret ? [field.key] : [])));
}
