// A computer running Matter's server is a "machine" in Matter's copy where upstream says
// "environment". matter/rebrand.ts and matter/mobile-rebrand-babel.cjs apply these rules to
// translated copy, and client bundles import this file to reword server errors as they are shown.
// matter/machineTerms.ts holds the other languages and the sentences with their own wording.

/** "Environment" in its other senses: variables, a process's or a product's own environment. */
export const OTHER_ENVIRONMENT =
  /\benvironment\s+variables?\b|\benvironment['’]s\s+variables\b|\bprovider['’]s\s+environment\b|\barguments\s+and\s+environment\b|\b(?:dev|development|sandbox|deployment|GitHub|Vercel|user|shell)\s+environments?\b|\bfrom\s+the\s+server\s+environment;/gi;

const WHICH = "(?:this|that|the|an|any|another|each|every|its|your|either|some)\\s+";
const KIND =
  "(?:(?:selected|connected|remote|linked|other|current|same|primary|source|saved|trusted)\\s+)*";
const WHOLE_NAME = "(?!['’]|\\s+(?:pickers?|settings|preferences)\\b)";

const RULES: ReadonlyArray<readonly [RegExp, string]> = [
  // "On the environment's machine" would name the machine twice.
  [/\b(environment)['’]s\s+(?:own\s+)?machine\b/gi, "$1"],
  [/\b(an|the|connected)\s+(?:execution|coding)\s+(environments?)\b/gi, "$1 $2"],
  [/\b(?:execution|coding)\s+(environments?)\b/g, "$1"],
  // One works in an environment but on a machine. "In Environments" is the Settings page.
  [new RegExp(`\\bin(\\s+(?:${WHICH})?${KIND}environments?\\b)${WHOLE_NAME}`, "g"), "on$1"],
  [new RegExp(`\\bIn(\\s+(?:${WHICH})?${KIND}environments?\\b)${WHOLE_NAME}`, "g"), "On$1"],
  [/\b(a)n(\s+environment)/gi, "$1$2"],
  [/(?<!\{)\bEnvironment(s?)\b(?!\})/g, "Machine$1"],
  [/(?<!\{)\benvironment(s?)\b(?!\})/g, "machine$1"],
];

/** Rewrites one piece of English copy, leaving the other senses alone. */
export function rebrandMachineWords(text: string): string {
  if (!/environment/i.test(text)) return text;
  const kept: string[] = [];
  const marked = text.replace(OTHER_ENVIRONMENT, (match) => `\uE000${kept.push(match) - 1}\uE001`);
  return RULES.reduce(
    (result, [pattern, replacement]) => result.replace(pattern, replacement),
    marked,
  ).replace(/\uE000(\d+)\uE001/g, (_match, index) => kept[Number(index)]!);
}

// A server error can carry a tool's own words ("conda environment"), so only phrases that can mean
// one of the user's machines change.
const SERVER_PHRASE =
  /\b(?:(?:in|on)\s+)?(?:this|that|another|the\s+other|both|(?:(?:a|the|this|that)\s+)?(?:linked|selected|connected|remote|saved|read-aloud)|T3(?:\s+Code)?|Matter)\s+environments?\b(?:['’]s(?:\s+(?:variables|machine)\b)?|\s+variables?\b)?|^(?:the\s+)?environment(?=\s+(?:is\s+not\s+connected|rejected|refused|failed\s+to|could\s+not|did\s+not|does\s+not)\b)/gi;

/** Rewrites text the server sent, at the moment a person sees it. Agents read the original. */
export function rebrandMachineServerText(text: string): string {
  return text.replace(SERVER_PHRASE, (phrase) => rebrandMachineWords(phrase));
}
