# Contributing to Matter

Matter is a fork of [T3 Code](https://github.com/pingdotgg/t3code) and has its own maintainer. Please don't send Matter questions to the T3 Code team.

## What to send

- Found a bug? Search the [open issues](https://github.com/current/matter/issues), then use the [bug report form](https://github.com/current/matter/issues/new?template=bug_report.yml).
- Have an idea or a question? [Open an issue](https://github.com/current/matter/issues/new/choose).
- Bug fixes, docs and small improvements can come straight as a pull request.
- For a larger feature, open an issue first so we can agree on it before you build it.

If a bug also happens in unmodified T3 Code, check [its issues](https://github.com/pingdotgg/t3code/issues) too. Matter picks up upstream fixes with its regular merges.

## Set up

[Building from source](./docs/build-from-source.md) covers the tools you need and how to run Matter on a Mac, in a browser and on an iPhone. If you use a coding agent, it will read [AGENTS.md](./AGENTS.md) and [matter/CONTEXT.md](./matter/CONTEXT.md). They are worth a look for you as well.

<!-- The "Live UI" section goes here. -->

## Pull requests

<a id="one-problem"></a>

Solve one problem per pull request.

Matter merges T3 Code's nightly builds, so edits to upstream files can turn into merge conflicts. Put Matter code in `matter/` or in new files where you can, and keep changes to upstream files small.

<a id="verification"></a>

Automated checks don't run on pull requests in this repo, so run them yourself before you push:

```sh
vp test run <files>      # tests for the files you changed
vp run check <paths>     # format, lint and types for those paths
vp run check:changed     # everything your branch affects
```

If you changed text that people see in the app, regenerate the translation catalogs and check them:

```sh
vp run --filter @t3tools/web i18n:generate
vp run --filter @t3tools/mobile i18n:generate
vp run i18n:check
```

In the description, say what was wrong, what you changed and how you tested it. For interface changes, attach before and after screenshots to the pull request instead of committing them.

### AI-assisted work

AI-assisted pull requests are welcome. Read the change, understand it and test it yourself before you send it, and say in the description that you used AI.

### Reviews

Reviews happen when there is time for them, so a reply may take a while.

## Security

Don't open a public issue for a vulnerability. [Report it privately](https://github.com/current/matter/security/advisories/new). See the [security policy](./.github/SECURITY.md) for what to include.

## License

Matter's source code is under the [MIT License](./LICENSE). The license doesn't cover T3 Code's trademarks or branding ([TRADEMARK.md](./TRADEMARK.md)).
