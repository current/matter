import type { DesktopUpdateReleaseNote } from "@t3tools/contracts/ipc";
import { parseMatterWhatsNew } from "@t3tools/shared/matterWhatsNew";

/**
 * Adds what each release says is new. The dialog merges every release an update skips, so entries
 * of releases left out of `notes` (the list is capped) go with the oldest one that is in it.
 */
export function withMatterWhatsNew(
  notes: ReadonlyArray<DesktopUpdateReleaseNote>,
  releases: ReadonlyArray<{ readonly version: string; readonly note: string | null | undefined }>,
): ReadonlyArray<DesktopUpdateReleaseNote> {
  const last = notes.length - 1;
  const listed = new Set(notes.map((note) => note.version));
  const entries = releases.map((release) => ({
    version: release.version,
    whatsNew: parseMatterWhatsNew(release.note, release.version),
  }));
  return notes.map((note, index) => {
    const whatsNew = entries
      .filter(({ version }) => version === note.version || (index === last && !listed.has(version)))
      .flatMap((entry) => entry.whatsNew);
    return whatsNew.length === 0 ? note : { ...note, whatsNew };
  });
}
