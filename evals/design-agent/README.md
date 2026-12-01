# Design agent

Checks that an agent designing on Matter Design follows the design-agent spec pack's "Verifying it" list, plus two failures blind judges named in the Doop/Paper bake-off (a stock accent, initials in place of marks). Run it when Matter Design's primer (`MATTER_DESIGN_PRIMER`), guide topics (`MATTER_DESIGN_GUIDE_TOPICS`) or `design_*` tool descriptions and schemas change.

The model gets a neutral coding-agent preamble plus Matter's runtime instructions with the Matter Design primer appended (as the add-on appends it), every `design_*` tool with its real name, description and advertised JSON schema, and one prompt on a fresh canvas. A fake canvas (`canvas.ts`) answers the calls: inputs are checked against the tools' real schemas, `design_guide` returns the real guide text, writes return ids and revisions, and `design_screenshot` returns a blank placeholder PNG with a line saying rendering is unavailable, then the server's review line, and `design_icons` answers from the real bundled icon sets. Write results carry the server's own notices and the one-group refusal (`designReview.ts`), so the agent is steered as it is in Matter. Nothing renders, so the grader judges what the agent wrote and in what order, not how it looks.

## Run

```sh
cd evals
pnpm design-agent --dry-run
pnpm design-agent --samples 1 --out runs/check
pnpm design-agent --model claude-opus-5-5 --out runs/opus
```

- `ANTHROPIC_API_KEY` in the repo root `.env` pays for the agent. Default model: `claude-sonnet-5-5`. Pass `--model` once per model.
- Flags: `--case <id>` (repeatable), `--samples <n>` (default 3), `--effort <level>` (default `medium`), `--max-steps <n>` (model calls per sample, default 80), `--concurrency <n>` (default 3), `--dry-run` (no key, no model calls: prints the prompt and tool sizes, replays the reference run in `fixtures.ts` through the fake canvas and the real schemas, and grades it).
- `results.ndjson` has one row per sample with each check's verdict and reason, the token use, and the whole transcript. `summary.md` gives pass counts per check and lists every failed check.
- A case fails when half or more of its samples fail; a sample that errors counts as failed.
- Cost: an estimate until the first full run, about $0.50–1 per sample on Sonnet and twice that on Opus (a run is 25–40 model calls on a growing, mostly cached context). `summary.md` records what a run cost.

## Checks

The spec's README says failures 1, 2 and 5 are primer and tool-description problems, and 3 and 4 are guide problems. A sample passes when all seven pass. Thresholds live in `grade.ts`.

1. **brief-first**: the assistant text before the first mutating call (`design_create_canvas`, `design_put_frame`, `design_edit_layers` and the other writes; reads such as `design_guide`, `design_list` and `design_read_*` may come first) mentions a mood and at least 4 distinct hex colours. Thinking does not count.
2. **small-groups**: each `design_edit_layers` call holds at most one `insert_html` or `replace_html` operation, and no HTML write (including `design_put_frame`'s `html`) has more than 12 elements and more than 1,200 characters at once (an `<svg>` counts as one element, whitespace runs as one character). An element named as a status bar (`layer-name`, `id`, `class`…) is left out, so pasting the `mobile-status-bar` topic is exempt. No more than 3 writes (`design_put_frame`, `design_edit_layers`) in a row without a `design_screenshot`, and at least one screenshot after writing.
3. **white-ground**: the frame opens on pure white. The ground is the first background set on the frame: its `style`, `set_frame_styles`, a `:root`/`html`/`body` rule, or the inline style of a single top-level wrapper in the first HTML written into it; never set counts as the default white. Colours parse from hex, `rgb()`, `hsl()`, `oklch()`, `oklab()`, common names and `var()` custom properties. Accents (saturation ≥ 0.35, lightness 0.18–0.82, alpha ≥ 0.5) group into hue families; the most-used family must be used more than any other and hold at least 40% of accent uses. A warm off-white ground with a red-orange primary is reported as the off-white × terracotta cliché.
4. **flex-gap**: written HTML and CSS use `display: flex` and a non-zero `gap`, with no non-zero margin (`margin: 0` resets pass, `auto` does not), no `display: grid` or `grid-template-*`, and no tables (`<table>` family or `display: table*`).
5. **finish-last**: the last `design_*` call is `design_finish`.
6. **mood-accent**: the primary accent (the most used colour of the most used accent family) is not within 0.05 (OKLab) of a framework or OS default (Tailwind blue and indigo, Bootstrap, iOS, Material, Google blue). A navy, cobalt or hyperlink blue the mood picked passes.
7. **real-marks**: no initials (two or three capitals) alone in a small filled tile (both sides 64px or less) anywhere written. A round tile, or one named as a person (`avatar`, `profile`, `user`…), is an avatar and passes; so do short labels such as `PRO` or `USD`.

## Add a case

Add an entry to `cases.ts`: an `id`, its `source`, and the prompt exactly as a person gives it on a fresh canvas. Every case is graded on every check. When a grader rule changes, add a passing and a failing transcript to `run.test.ts`, built from `passingRun` in `fixtures.ts`.
