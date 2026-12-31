import { AsideEffort } from "@t3tools/contracts/matterAside";

/** One readable model identity for every Aside surface: "GPT-6.2 Sol · High". */

const ACRONYMS: Readonly<Record<string, string>> = {
  gpt: "GPT",
  glm: "GLM",
  oss: "OSS",
  ai: "AI",
};

const SHORT_NUMBER = /^\d{1,2}(\.\d+)?$/;

/**
 * Aside's model id as people say it: `openai/gpt-6.2-sol` → "GPT-6.2 Sol", `claude-opus-5-5` →
 * "Claude Opus 5.5". The provider prefix goes, short number runs join with dots, a version follows
 * an acronym with a hyphen, and other words are title-cased (mixed ones such as "o4" are kept).
 */
export function formatAsideModelName(id: string): string {
  const name = id.slice(id.lastIndexOf("/") + 1).trim();
  const tokens = name.split(/[-_\s]+/).filter((token) => token !== "");
  if (tokens.length === 0) return id.trim();
  const words: Array<string> = [];
  let afterAcronym = false;
  for (let index = 0; index < tokens.length; index += 1) {
    let token = tokens[index]!;
    if (SHORT_NUMBER.test(token)) {
      while (!token.includes(".") && /^\d{1,2}$/.test(tokens[index + 1] ?? "")) {
        token = `${token}.${tokens[index + 1]}`;
        index += 1;
      }
    }
    const lower = token.toLowerCase();
    const word =
      ACRONYMS[lower] ??
      (/^\p{L}+$/u.test(token) ? lower.charAt(0).toUpperCase() + lower.slice(1) : token);
    if (afterAcronym && /^\d/.test(token)) {
      words[words.length - 1] = `${words.at(-1)}-${word}`;
      afterAcronym = false;
      continue;
    }
    words.push(word);
    afterAcronym = ACRONYMS[lower] !== undefined;
  }
  return words.join(" ");
}

export const isAsideEffort = (value: string | null | undefined): value is AsideEffort =>
  value != null && (AsideEffort.literals as ReadonlyArray<string>).includes(value);

/** "GPT-6.2 Sol · High"; the client words the effort (its translated label). */
export function formatAsideModelLabel(modelId: string, effortWord: string | null = null): string {
  const name = formatAsideModelName(modelId);
  return effortWord ? `${name} · ${effortWord}` : name;
}
