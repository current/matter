import {
  secretRequestAnswerInput,
  secretRequestInputs,
  configuredSecretSources,
  type SecretRequestInput,
  type SecretRequestItem,
  type SecretRequestSource,
} from "@t3tools/client-runtime/secret-request";
import type { SecretProviderId } from "@t3tools/contracts/secretReference";
import type { SecretRequestAnswerInput } from "@t3tools/contracts/secretRequest";
import type { MenuAction } from "@react-native-menu/menu";

type Resolve = Parameters<typeof secretRequestInputs>[1];
type SourcesConfig = {
  readonly secretRequestReferences?: boolean;
  readonly settings: { readonly secretProviders: Parameters<typeof configuredSecretSources>[0] };
};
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
  return (
    fields.some((field) => filled.has(field.key)) &&
    fields.every((field) => field.optional || filled.has(field.key))
  );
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

const NO_SOURCES: ReadonlyArray<SecretRequestSource> = [];

/**
 * The secret providers the card can read its answer from instead of a typed value. None for a
 * card with fields (a reference answers one value) or without the scope the server checks.
 */
export function secretCardSources(
  item: CardItem,
  canUseReferences: boolean,
  config: SourcesConfig | null | undefined,
  resolve?: Resolve,
): ReadonlyArray<SecretRequestSource> {
  if (item.fields !== undefined || !canUseReferences || config?.secretRequestReferences !== true)
    return NO_SOURCES;
  return configuredSecretSources(config.settings.secretProviders, resolve);
}

const VALUE_ACTION = "value";
const SOURCE_ACTION = "source:";

/** The source menu: typing the value, then each source, the chosen one checked. */
export function secretCardSourceActions(
  sources: ReadonlyArray<SecretRequestSource>,
  chosen: SecretProviderId | null,
  valueTitle: string,
): MenuAction[] {
  return [
    { id: VALUE_ACTION, title: valueTitle, state: chosen === null ? "on" : "off" },
    ...sources.map((source): MenuAction => ({
      id: `${SOURCE_ACTION}${source.id}`,
      title: source.label,
      state: source.id === chosen ? "on" : "off",
    })),
  ];
}

/** The choice a menu action names: a source's id, null to type the value, undefined if unknown. */
export function secretCardPickedSource(
  sources: ReadonlyArray<SecretRequestSource>,
  actionId: string,
): SecretProviderId | null | undefined {
  if (actionId === VALUE_ACTION) return null;
  if (!actionId.startsWith(SOURCE_ACTION)) return undefined;
  const id = actionId.slice(SOURCE_ACTION.length);
  return sources.find((source) => source.id === id)?.id;
}

export type SecretCardReferenceSave =
  | { readonly type: "answer"; readonly input: SecretRequestAnswerInput }
  | { readonly type: "invalid"; readonly message: string };

/**
 * The answer that has the server read the secret from `source`, the source's own hint while the
 * text isn't its syntax, or null while the field is blank.
 */
export function secretCardReferenceSave(
  item: CardItem,
  source: SecretRequestSource,
  reference: string,
): SecretCardReferenceSave | null {
  if (reference.trim().length === 0) return null;
  const input = secretRequestAnswerInput(item, { type: "reference", source, reference });
  return input === null
    ? { type: "invalid", message: source.invalidReferenceMessage }
    : { type: "answer", input };
}
