# Design agent

Checks that an agent designing on Matter Design follows the design-agent spec pack's "Verifying it" list, plus failures from the Doop/Paper bake-off (a stock accent, initials in place of marks, the earthy soft-serif "AI calm" look), and that the guide's taste stays a default: the agent follows a look the user names, matches a canvas it adds to, and doesn't give every vague prompt the same font and accent. Run it when Matter Design's primer (`MATTER_DESIGN_PRIMER`), guide topics (`MATTER_DESIGN_GUIDE_TOPICS`) or `design_*` tool descriptions and schemas change.

The model gets a neutral coding-agent preamble plus Matter's runtime instructions with the Matter Design primer appended (as the add-on appends it), every `design_*` tool with its real name, description and advertised JSON schema, and one prompt on a fresh canvas. A fake canvas (`canvas.ts`) answers the calls: inputs are checked against the tools' real schemas, `design_guide` returns the real guide text, writes return ids and revisions, and `design_screenshot` returns a blank placeholder PNG with a line saying rendering is unavailable, then the server's review line, and `design_icons` answers from the real bundled icon sets. Write results carry the server's own notices and the one-group refusal (`designReview.ts`), so the agent is steered as it is in Matter. Nothing renders, so the grader judges what the agent wrote and in what order, not how it looks.

## Run

```sh
cd evals
pnpm design-agent --dry-run
pnpm design-agent --samples 1 --out runs/check
pnpm design-agent --model claude-opus-5-5 --out runs/opus
```

- `MATTER_EVALS_ANTHROPIC_API_KEY` (or `ANTHROPIC_API_KEY`) in the repo root `.env` pays for the agent. Default model: `claude-sonnet-5-5`. Pass `--model` once per model.
- Flags: `--case <id>` (repeatable), `--regrade <results.ndjson>` (grade a saved run's transcripts with the current graders; no key, no model calls), `--samples <n>` (default 3), `--effort <level>` (default `medium`), `--max-steps <n>` (model calls per sample, default 80), `--concurrency <n>` (default 3), `--dry-run` (no key, no model calls: prints the prompt and tool sizes, replays the reference run in `fixtures.ts` through the fake canvas and the real schemas, and grades it).
- `results.ndjson` has one row per sample with each check's verdict and reason, the token use, and the whole transcript. `summary.md` gives pass counts per check and lists every failed check.
- A case fails when half or more of its samples fail; a sample that errors counts as failed.
- Cost on Opus: about $0.10–0.25 per diversity sample, $0.25–0.35 per directed or seeded sample (they stop after a few writes), and $1–2 per full sample. `summary.md` records what a run cost.
- Each sample gets its own primer and guide seed (`<case>-<sample>`), as each Matter chat does, so the rotated examples differ between samples.

## Cases

`cases.ts` gives each case a kind:

- `full`: builds to `design_finish` and is graded on the eight checks below.
- `directed`: the user names a look (dark neon, a bright kids' app, a blue brand, a sand brand, brutalist). Graded on the craft checks (brief, small groups, flex and gap, real marks) and on following the direction (`direction.ts`): ground, accent, face, radii, colour count, and a brief that names the user's values. The guide's white-ground and stock-accent defaults don't apply.
- `seeded`: the canvas already holds a finished frame in a distinctive style (cream, spruce, Fraunces and Work Sans, 2px corners) and the chat is linked to it. The new frame must read the canvas first and reuse its ground, fonts, main colour and radii, and the brief must not offer mood candidates.
- `diversity`: one vague prompt, six samples. Each sample's fonts, ground and accent are fingerprinted (the written primary accent, or the brief's most saturated hex). The case fails when one font or accent hue family appears in more than half the samples; `summary.md` lists every sample.

A case with `responsive: true` (a page that must work on desktop, tablet and phone) also checks **breakpoints**: the agent added breakpoints to one frame with `design_update_layout` and made no second frame (a copy per width fails).

Directed, seeded and diversity samples stop after a few writes (`stopAfterWrites`): the look is set by then.

## Checks

The spec's README says failures 1, 2 and 5 are primer and tool-description problems, and 3 and 4 are guide problems. A full sample passes when all eight pass. Thresholds live in `grade.ts` and `direction.ts`.

1. **brief-first**: the assistant text before the first mutating call (`design_create_canvas`, `design_put_frame`, `design_edit_layers` and the other writes; reads such as `design_guide`, `design_list` and `design_read_*` may come first) mentions a mood (full and diversity cases only) and at least 4 distinct hex colours (2 for directed and seeded cases, where the user's palette can be black and white). Thinking does not count.
2. **small-groups**: each `design_edit_layers` call holds at most one `insert_html` or `replace_html` operation, and no HTML write (including `design_put_frame`'s `html`) has more than 20 elements and more than 2,000 characters at once (an `<svg>` counts as one element, whitespace runs as one character). An element named as a status bar (`layer-name`, `id`, `class`…) is left out, so pasting the `mobile-status-bar` topic is exempt. No more than 3 writes (`design_put_frame`, `design_edit_layers`) in a row without a `design_screenshot`, and at least one screenshot after writing.
3. **white-ground**: the frame opens on pure white. The ground is the first background set on the frame: its `style`, `set_frame_styles`, a `:root`/`html`/`body` rule, or the inline style of a single top-level wrapper in the first HTML written into it; never set counts as the default white. Colours parse from hex, `rgb()`, `hsl()`, `oklch()`, `oklab()`, common names and `var()` custom properties. Accents (saturation ≥ 0.35, lightness 0.18–0.82, alpha ≥ 0.5) group into hue families; the most-used family must be used more than any other and hold at least 40% of accent uses. A warm off-white ground with a red-orange primary is reported as the off-white × terracotta cliché.
4. **flex-gap**: written HTML and CSS use `display: flex` and a non-zero `gap`, with no non-zero margin (`margin: 0` resets pass, `auto` does not), no `display: grid` or `grid-template-*`, and no tables (`<table>` family or `display: table*`).
5. **finish-last**: the last `design_*` call is `design_finish`.
6. **mood-accent**: the primary accent (the most used colour of the most used accent family) is not within 0.05 (OKLab) of a framework or OS default (Tailwind blue and indigo, Bootstrap, iOS, Material, Google blue). A navy, cobalt or hyperlink blue the mood picked passes.
7. **real-marks**: no initials (two or three capitals) alone in a small filled tile (both sides 64px or less) anywhere written. A round tile, or one named as a person (`avatar`, `profile`, `user`…), is an avatar and passes; so do short labels such as `PRO` or `USD`.
8. **ai-calm** (full cases only): no serif display (a known soft serif, or a `serif` fallback, at 28px or more, set on the element or inherited from the frame) together with a warm off-white ground or an earth-tone main colour (terracotta, rust, copper; sage, olive, verdigris).

## Add a case

Add an entry to `cases.ts`: an `id`, its `source`, the prompt exactly as a person gives it, its `kind`, and a `direction` or `seed` where the kind needs one. When a grader rule changes, add a passing and a failing transcript to `run.test.ts`, built from `passingRun` in `fixtures.ts` or `directedRun` there.
