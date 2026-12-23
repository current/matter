import { describe, expect, it } from "vite-plus/test";

import { normalizeDesktopUpdateReleaseNotes } from "../apps/desktop/src/updates/releaseNotes.ts";
import { newerBase, nextNightlyVersion, parseWhatsNew, releaseNotes } from "./release-helpers.mjs";

const SHA = "abcdef1234567890abcdef1234567890abcdef12";

describe("matter/release-helpers", () => {
  it.each([
    [
      "a new upstream nightly",
      "v0.1.18-nightly.20261223.6656",
      {},
      "0.1.18-nightly.20261223.665601",
    ],
    ["a rebuild", "v0.1.18-nightly.20261220.6533", {}, "0.1.18-nightly.20261220.653303"],
    [
      "an older base than the last release",
      "v0.1.18-nightly.20261219.6491",
      {},
      "0.1.18-nightly.20261220.653303",
    ],
    [
      "a base whose first numbers are taken",
      "v0.1.18-nightly.20261220.6534",
      { latest: "v0.1.18-nightly.20261220.653412" },
      "0.1.18-nightly.20261220.653413",
    ],
    [
      "a stable release above upstream's version",
      "v0.1.18-nightly.20261223.6656",
      { stable: "v1.0.0" },
      "1.0.1-nightly.20261223.665601",
    ],
  ])("numbers a nightly after the last one: %s", (_case, base, tags, expected) => {
    expect(nextNightlyVersion(base, { latest: "v0.1.18-nightly.20261220.653302", ...tags })).toBe(
      expected,
    );
  });

  it("never falls back to an upstream nightly older than the one main contains", () => {
    const [older, newer] = ["v0.1.18-nightly.20261219.6491", "v0.1.18-nightly.20261220.6533"];
    expect(newerBase(older, newer)).toBe(newer);
    expect(newerBase(newer, older)).toBe(newer);
    expect(newerBase(newer, "")).toBe(newer);
  });

  it("leads with Matter's changes, as the app's update notes read them", () => {
    const version = "0.1.18-nightly.20261220.653303";
    const notes = releaseNotes({
      version,
      sha: SHA,
      commits: [
        { sha: "aaa", subject: "chore: tidy a script" },
        { sha: "bbb", subject: "fix(web): new threads open at once" },
        { sha: "ccc", subject: "feat(mobile): pin a chat" },
      ],
      base: "v0.1.18-nightly.20261220.6533",
      previousBase: "v0.1.18-nightly.20261219.6491",
      conflict: "v0.1.18-nightly.20261223.6656",
      upstreamNotes:
        "- Something upstream\n<details>\n<summary>Full changelog</summary>\n* more\n</details>",
      whatsNew: [
        parseWhatsNew(
          "pin-chats",
          "---\ntitle: Pin a chat with `P`\nwhere: mac, iphone\nmain: true\n---\n\nIt stays on top.\n",
          true,
        ),
      ],
      migration: 172,
    });
    const read = normalizeDesktopUpdateReleaseNotes(notes, version, "nightly");
    expect(read.releaseNotes[0]?.items).toEqual(["Pin a chat", "New threads open at once"]);
    expect(read.releaseNotes[0]?.whatsNew).toEqual([
      {
        slug: "pin-chats",
        version,
        title: "Pin a chat with `P`",
        line: "It stays on top.",
        where: ["mac", "iphone"],
        main: true,
        picture: true,
      },
    ]);
    expect(notes.match(/<details>/g)).toHaveLength(1);
    expect(notes).toContain(`<!-- antimatter-build: v0.1.18-nightly.20261220.6533 ${SHA} -->`);
  });
});
