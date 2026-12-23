# Matter

Matter is a personal fork of [T3 Code](https://github.com/pingdotgg/t3code) that tracks its nightly channel.

## How updates work

`.github/workflows/matter-nightly.yml` checks for a new T3 Code nightly every 30 minutes, and also runs on every push to `main`. When either one has changed, it:

1. merges the newest upstream nightly tag into `main` (in CI only, nothing is pushed back); if upstream conflicts, it still opens/updates the conflict issue and builds `main` on the last upstream nightly `main` already contains;
2. builds the macOS arm64 app;
3. re-signs the app with the fork's self-signed certificate (`matter/sign-mac-release.mjs`);
4. publishes a prerelease whose notes lead with Matter's own changes (`matter/release-helpers.mjs`). The app's update button reads these prereleases;
5. points the Homebrew cask in `current/homebrew-tap` at the new release (`matter/update-cask.sh`) when no stable release exists yet and the `HOMEBREW_TAP_TOKEN` secret is set.

For a stable release, push a `vX.Y.Z` tag or run `.github/workflows/matter-release.yml` manually with `version` (e.g. `1.0.0`). It builds that exact ref as `Matter.app`, publishes a non-prerelease `--latest` release with `latest-mac.yml`, and updates the Homebrew cask.

Matter nightly versions are upstream's version with two extra digits on the run number. For example, upstream `0.1.12-nightly.20261124.5209` becomes `...520901`, and the next rebuild of the same upstream nightly becomes `...520902`.

If upstream changes conflict with yours, the workflow opens an issue and continues shipping `main` on its previous upstream base. To catch up with upstream, run `git fetch upstream --tags && node matter/upstream-merge.mjs <tag> --resolve`, fix and `git add` the files, run `node matter/upstream-merge.mjs --continue`, and push.

## Making changes

Edit on `main` and push. Keep the changes small and in their own files where possible, so upstream merges stay clean.

Agents read `matter/CONTEXT.md` (linked from the top of `AGENTS.md`) for the fork's rules, branding, testing and parallel-work conventions. Keep it current.

Fork-only files:

- `matter/` (including `rebrand.ts`, the build-time "T3 Code" → "Matter" rename)
- `.github/workflows/matter-nightly.yml` and `.github/workflows/matter-release.yml`
- the branding in `assets/nightly/*` and the files listed under Branding in `matter/CONTEXT.md`
- the separate data folders in `apps/desktop/src/app/DesktopStatePaths.ts` and `DesktopUserData.ts`
- one line at the top of `AGENTS.md`

## Signing

The certificate and its private key live in `~/.antimatter-signing` on the Mac that set this up. They are also stored as the repository secrets `ANTIMATTER_SIGNING_P12` and `ANTIMATTER_SIGNING_P12_PASSWORD`.

Keep the same certificate. The updater only accepts a new build if it is signed by the same certificate as the installed app. If the certificate changes, you have to reinstall the app by hand once.
