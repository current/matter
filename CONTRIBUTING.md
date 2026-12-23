# Contributing to Matter

Matter is a fork of [T3 Code](https://github.com/pingdotgg/t3code), maintained independently at [current/matter](https://github.com/current/matter).

> **[TODO: owner]** Fill in or confirm the sections marked `[TODO: owner]` below before launch: contribution scope, discussion channel, AI-assisted PR policy, and any review expectations.

## Ways to help

- **Report bugs.** Search [open issues](https://github.com/current/matter/issues) first, then file a report using the bug report form. Include steps to reproduce, your version, and your OS.
- **Suggest ideas or ask questions.** `[TODO: owner: link GitHub Discussions on current/matter once enabled, or name the preferred place for feature requests]`
- **Submit pull requests.** `[TODO: owner: state what kinds of PRs you welcome, such as bug fixes, docs, or small improvements, and whether larger features need an issue first]`
- **Report upstream issues upstream.** If a bug exists in unmodified T3 Code and is not specific to Matter, check [pingdotgg/t3code](https://github.com/pingdotgg/t3code/issues) as well.

## Local setup

See [Building from source](./docs/build-from-source.md) for prerequisites, dev commands, and Mac / iPhone build steps.

## Pull request guidelines

- **Keep changes focused.** Solve one problem per pull request.
- **Keep fork changes easy to merge.** Matter merges upstream T3 Code nightlies regularly. Put Matter-specific code in `matter/` or separate files when practical, and keep edits to upstream files minimal.
- **Run checks before opening a PR.**
  - Focused tests for files you changed: `vp test run <files>`
  - Lint, format, and type check on changed paths: `vp run check <paths>`
  - Full branch check before pushing: `vp run check:changed`
  - If you changed user-facing copy, check translations with `vp run i18n:check` (and regenerate per-app catalogs with `vp run --filter @t3tools/web i18n:generate` or `vp run --filter @t3tools/mobile i18n:generate`).
- **Show how you verified the change.** Describe what you tested and what you observed. For UI changes, attach before and after screenshots to the PR (do not commit screenshots to the repo).
- **AI-assisted contributions.** `[TODO: owner: state any policy or disclosure rules for AI-assisted PRs, or remove this bullet if none]`
- **Review expectations.** `[TODO: owner: add a brief note on maintainer review expectations if desired, without over-promising timelines]`

## Security

Do not open public issues for security vulnerabilities. See [SECURITY.md](./.github/SECURITY.md).

## License and trademarks

Source code is licensed under the [MIT License](./LICENSE). That license covers source code only, not T3 Code trademarks or branding (see [TRADEMARK.md](./TRADEMARK.md)).
