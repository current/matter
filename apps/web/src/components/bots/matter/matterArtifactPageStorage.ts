import {
  parseStoredArtifactPage,
  type ArtifactPageValues,
} from "@t3tools/shared/matterArtifactPage";

const PREFIX = "mattr:artifact-state:v1:";
const MAX_PAGES = 100;

function stored(name: string) {
  try {
    return parseStoredArtifactPage(localStorage.getItem(name));
  } catch {
    return null;
  }
}

/** What someone picked and typed in a page on this device. It never leaves the device. */
export function readArtifactPageValues(page: string): ArtifactPageValues {
  return stored(PREFIX + page)?.values ?? {};
}

export function saveArtifactPageValues(page: string, values: ArtifactPageValues) {
  const name = PREFIX + page;
  try {
    if (Object.keys(values).length === 0) {
      localStorage.removeItem(name);
      return;
    }
    if (localStorage.getItem(name) === null) {
      const older = Object.keys(localStorage)
        .filter((key) => key.startsWith(PREFIX))
        .map((key) => ({ key, at: stored(key)?.at ?? 0 }))
        .sort((left, right) => right.at - left.at);
      for (const { key } of older.slice(MAX_PAGES - 1)) localStorage.removeItem(key);
    }
    localStorage.setItem(name, JSON.stringify({ at: Date.now(), values }));
  } catch {
    // Storage that is full or blocked leaves the page working, only forgetful.
  }
}
