# Matter

Matter is a fork of [T3 Code](https://github.com/pingdotgg/t3code) that tracks its nightly channel.

## How updates work

`.github/workflows/matter-nightly.yml` checks for a new T3 Code nightly every 30 minutes, and also runs on every push to `main`. When either one has changed, it:

1. merges the newest upstream nightly tag into `main` (in CI only, nothing is pushed back). When that conflicts, it opens an issue and builds on the upstream nightly the last release had, or else on the one `main` contains;
2. builds the macOS arm64 app;
3. re-signs the app with the fork's self-signed certificate (`matter/sign-mac-release.mjs`);
4. publishes a prerelease whose notes lead with Matter's own changes (`matter/release-helpers.mjs`). Apps on the Nightly track update to it;
5. points the Homebrew cask in `current/homebrew-tap` at the new release (`matter/update-cask.sh`), if the `HOMEBREW_TAP_TOKEN` secret exists: a fine-grained token with contents write on that repository only. From the first stable release on, the cask installs Stable.

Matter versions are upstream's version with two extra digits on the run number. For example, upstream `0.1.12-nightly.20261124.5209` becomes `...520901`, and the next rebuild of the same upstream nightly becomes `...520902`.

A build always sorts after the one before it, also when it had to go back to an older upstream nightly. Once there is a stable release, nightlies count from the version after it (`1.0.1-nightly…` after `1.0.0`).

To resolve a merge conflict, run `git fetch upstream --tags` and `node matter/upstream-merge.mjs <tag> --resolve`, fix and `git add` the files, run `node matter/upstream-merge.mjs --continue`, then push. Until then nightlies keep shipping Matter's own changes. The one exception is when `main` has an older database than the last release. An app that took that update could not open its own data, so nothing ships and the issue says so.

### Stable releases

A person starts these. Write what changed as a short list in `matter/release-notes/<version>.md` (without it, the notes list the commits since the last stable release). Then run "Matter nightly" from the Actions tab with that number in `stable_version`, such as `1.0.0`. It releases `main` as it is, without merging upstream, and apps on the Stable track update to it.

## Making changes

Edit on `main` and push. Keep the changes small and in their own files where possible, so upstream merges stay clean.

Agents read `matter/CONTEXT.md` (linked from the top of `AGENTS.md`) for the fork's rules, branding, testing and parallel-work conventions, and the guide in `matter/guide/` for the feature they work on. Keep both current.

Fork-only files:

- `matter/` (including `rebrand.ts`, the build-time "T3 Code" → "Matter" rename)
- `.github/workflows/matter-nightly.yml`
- the branding in `assets/nightly/*` and the files listed under Branding in `matter/CONTEXT.md`
- the separate data folders in `apps/desktop/src/app/DesktopStatePaths.ts` and `DesktopUserData.ts`
- one line at the top of `AGENTS.md`

## Signing

The certificate and its private key live in `~/.antimatter-signing` on the Mac that set this up. They are also stored as the repository secrets `ANTIMATTER_SIGNING_P12` and `ANTIMATTER_SIGNING_P12_PASSWORD`.

Keep the same certificate. The updater only accepts a new build if it is signed by the same certificate as the installed app. If the certificate changes, you have to reinstall the app by hand once.
