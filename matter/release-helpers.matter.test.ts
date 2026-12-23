import { describe, expect, it } from "vite-plus/test";

import { normalizeDesktopUpdateReleaseNotes } from "../apps/desktop/src/updates/releaseNotes.ts";
import {
  buildReleaseNotes,
  latestDatabaseMigrationId,
  nextNightlyVersion,
  parseStableVersion,
  parseUpstreamTagFromSubject,
} from "./release-helpers.mjs";

describe("matter/release-helpers", () => {
  it("computes the next nightly version and handles past-99 rebuilds without colliding with stable tags", () => {
    expect(
      nextNightlyVersion("v0.1.18-nightly.20261220.6533", [
        "v1.0.0",
        "v0.1.18-nightly.20261220.653301",
        "v0.1.18-nightly.20261220.653302",
      ]),
    ).toBe("0.1.18-nightly.20261220.653303");

    expect(
      nextNightlyVersion("v0.1.18-nightly.20261220.6533", ["v0.1.18-nightly.20261220.653399"]),
    ).toBe("0.1.18-nightly.20261220.6533100");

    expect(nextNightlyVersion("v0.1.18-nightly.20261223.6656", ["v1.0.0"])).toBe(
      "0.1.18-nightly.20261223.665601",
    );
  });

  it("validates stable versions strictly without prerelease suffixes", () => {
    expect(parseStableVersion("1.0.0")).toBe("1.0.0");
    expect(parseStableVersion("v0.2.1")).toBe("0.2.1");
    expect(() => parseStableVersion("0.1.18-nightly.20261220.653302")).toThrow();
    expect(() => parseStableVersion("1.0.0-beta.1")).toThrow();
    expect(() => parseStableVersion("1.0")).toThrow();
  });

  it("extracts an upstream nightly tag from a merge commit subject", () => {
    expect(parseUpstreamTagFromSubject("chore: merge upstream v0.1.18-nightly.20261220.6533")).toBe(
      "v0.1.18-nightly.20261220.6533",
    );
    expect(parseUpstreamTagFromSubject("feat: unrelated commit")).toBeNull();
  });

  it("reads the current server database migration head", () => {
    expect(latestDatabaseMigrationId()).toBeGreaterThanOrEqual(170);
  });

  it("builds release notes that lead with Matter changes and parse cleanly in the desktop updater", () => {
    const commits = Array.from({ length: 10 }, (_, index) => ({
      sha: `${index}`.repeat(40),
      shortSha: `${index}`.repeat(10),
      subject: `feat(web): Matter change ${index + 1}`,
    }));
    const body = buildReleaseNotes({
      channel: "nightly",
      version: "0.1.18-nightly.20261220.653303",
      mainSha: "abcdef1234567890abcdef1234567890abcdef12",
      prevTag: "v0.1.18-nightly.20261220.653302",
      prevSha: "1111111111111111111111111111111111111111",
      upstreamTag: "v0.1.18-nightly.20261220.6533",
      prevUpstreamTag: "v0.1.18-nightly.20261219.6491",
      conflictedUpstreamTag: "v0.1.18-nightly.20261223.6656",
      upstreamBody: [
        "- **Upstream feature.** Something upstream changed.",
        "<details>",
        "<summary>Full changelog</summary>",
        "* fix: upstream item",
        "</details>",
      ].join("\n"),
      databaseMigration: 172,
      commits,
    });

    expect(body.startsWith("## What's new in Matter\n")).toBe(true);
    expect(body).toContain(
      "<!-- antimatter-build: v0.1.18-nightly.20261220.6533 abcdef1234567890abcdef1234567890abcdef12 -->",
    );
    expect(body).toContain("<!-- matter-database-migration: 172 -->");
    expect(body).toContain("conflicted");
    // Only one outer <details> wrapper so GitHub renders it without broken nested tags.
    expect(body.match(/<details>/gi)).toHaveLength(1);

    const parsed = normalizeDesktopUpdateReleaseNotes(
      body,
      "0.1.18-nightly.20261220.653303",
      "nightly",
    );
    expect(parsed.releaseNotes).toEqual([
      {
        version: "0.1.18-nightly.20261220.653303",
        releasedAt: "2026-12-20",
        items: commits.slice(0, 8).map((commit) => commit.subject),
        totalItems: 8,
        footer: "Plus 2 more Matter changes.",
      },
    ]);
  });

  it("writes stable release notes with a stable marker and migration head", () => {
    const body = buildReleaseNotes({
      channel: "stable",
      version: "1.0.0",
      mainSha: "abcdef1234567890abcdef1234567890abcdef12",
      upstreamTag: "v0.1.18-nightly.20261220.6533",
      databaseMigration: 172,
      commits: [
        {
          sha: "a".repeat(40),
          shortSha: "a".repeat(10),
          subject: "feat: first stable release of Matter",
        },
      ],
    });

    expect(body).toContain(
      "<!-- matter-release: 1.0.0 abcdef1234567890abcdef1234567890abcdef12 -->",
    );
    expect(body).toContain("<!-- matter-database-migration: 172 -->");
    expect(body).not.toContain("antimatter-build:");

    const parsed = normalizeDesktopUpdateReleaseNotes(body, "1.0.0", "latest");
    expect(parsed.releaseNotes).toEqual([
      {
        version: "1.0.0",
        items: ["feat: first stable release of Matter"],
        totalItems: 1,
      },
    ]);
  });
});
