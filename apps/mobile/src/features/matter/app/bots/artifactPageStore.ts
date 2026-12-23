import {
  parseStoredArtifactPage,
  type ArtifactPageValues,
} from "@t3tools/shared/matterArtifactPage";

import { writeFileAtomically } from "../../../../lib/atomic-file";

// What someone picked and typed in artifact pages, on this device only.
const FILE_NAME = "matter-artifact-pages.json";
const STORAGE_KEY = "mattr:artifact-state:v1";
const MAX_PAGES = 50;

type Pages = Map<string, NonNullable<ReturnType<typeof parseStoredArtifactPage>>>;
let loading: Promise<Pages> | null = null;
let writing: Promise<void> | null = null;

async function storeFile() {
  const { File, Paths } = await import("expo-file-system");
  return new File(Paths.document, FILE_NAME);
}

function load(): Promise<Pages> {
  loading ??= storeFile()
    .then(async (file) => {
      const stored = file.exists ? JSON.parse(await file.text())?.[STORAGE_KEY] : null;
      const pages: Pages = new Map();
      for (const [id, page] of Object.entries(stored ?? {})) {
        const kept = parseStoredArtifactPage(JSON.stringify(page));
        if (kept) pages.set(id, kept);
      }
      return pages;
    })
    .catch(() => new Map());
  return loading;
}

export async function readArtifactPage(id: string): Promise<ArtifactPageValues> {
  return (await load()).get(id)?.values ?? {};
}

export async function saveArtifactPage(id: string, values: ArtifactPageValues): Promise<void> {
  const pages = await load();
  if (Object.keys(values).length === 0) {
    if (!pages.delete(id)) return;
  } else pages.set(id, { at: Date.now(), values });
  const oldest = [...pages].sort(([, left], [, right]) => left.at - right.at);
  for (const [other] of oldest.slice(0, Math.max(0, pages.size - MAX_PAGES))) pages.delete(other);
  // Typing saves often. A write that is still waiting takes the newest values along.
  writing ??= Promise.resolve()
    .then(storeFile)
    .then((file) => {
      writing = null;
      return writeFileAtomically(
        file,
        JSON.stringify({ [STORAGE_KEY]: Object.fromEntries(pages) }),
      );
    })
    .catch(() => {
      writing = null;
    });
  await writing;
}
