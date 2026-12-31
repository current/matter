import type { MatterGlobalVoiceDestination } from "@t3tools/contracts/matterGlobalVoice";

export interface VoiceCandidate extends MatterGlobalVoiceDestination {
  readonly aliases?: readonly string[];
  readonly updated?: number;
  readonly project?: string;
  readonly machine?: string;
}

export function voiceName(text: string) {
  return text
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

function title(text: string) {
  return voiceName(text).replace(/ thread$/, "");
}

function similarity(a: string, b: string) {
  const row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let diagonal = i - 1;
    row[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const prior = row[j]!;
      row[j] = Math.min(prior + 1, row[j - 1]! + 1, diagonal + Number(a[i - 1] !== b[j - 1]));
      diagonal = prior;
    }
  }
  return 1 - row[b.length]! / Math.max(a.length, b.length);
}

export function rankVoiceTargets(query: string, targets: readonly VoiceCandidate[]) {
  let name = title(query);
  let pool = targets;
  for (let remaining = 2; remaining > 0; remaining--) {
    if (
      pool.some((t) => [t.displayName, ...(t.aliases ?? [])].some((s) => title(s).includes(name)))
    )
      break;
    const on = name.lastIndexOf(" on ");
    const inProject = name.lastIndexOf(" in ");
    const i = Math.max(on, inProject);
    if (i < 0) break;
    const qualifier = name.slice(i + 4).replace(/ project$/, "");
    const matches = pool.filter((t) =>
      i === on
        ? [t.machine, t.hostLabel].some((label) => label && voiceName(label) === qualifier)
        : t.project && voiceName(t.project) === qualifier,
    );
    if (!matches.length) break;
    pool = matches;
    name = title(name.slice(0, i));
  }
  const exact = pool.filter((t) =>
    [t.displayName, ...(t.aliases ?? [])].some((s) => title(s) === name),
  );
  const words = new Set(name.split(" "));
  const ranked = (exact.length ? exact : pool)
    .flatMap((target) => {
      if (exact.length) return [{ target, overlap: 1, score: 1 }];
      const candidate = title(target.displayName);
      const tokens = new Set(candidate.split(" "));
      const overlap =
        [...tokens].filter((t) => words.has(t)).length / new Set([...tokens, ...words]).size;
      const score = similarity(name.slice(0, 128), candidate.slice(0, 128));
      return overlap || score >= 0.65 ? [{ target, overlap, score }] : [];
    })
    .sort(
      (a, b) =>
        b.overlap - a.overlap ||
        b.score - a.score ||
        (b.target.updated ?? 0) - (a.target.updated ?? 0),
    );
  return {
    unique: exact.length === 1,
    candidates: name ? ranked.slice(0, 2).map((r) => r.target) : [],
  };
}
