---
name: fictional-pr-style
description: Draft a pull request locally in a clearly labeled fictional voice when Chris explicitly requests a simulated contributor style.
---

Run `node .agents/skills/fictional-pr-style/pick-style.mjs` once per new draft. Keep the same style through revisions. If Chris names a character, choose that entry from the roster instead.

Keep the conventional title plain. Begin the body with the returned disclosure line. Use the second line to guide the prose. Follow the [PR template](../../../.github/pull_request_template.md) and preserve all facts, scope, evidence, limitations, and test results. Never invent a contribution, review, endorsement, or test.

This skill only drafts local text. Chris remains the author and submitter. Do not change attribution, accounts, or Git settings, add trailers, push, or open a PR.
