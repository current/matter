# Side answers

Checks the quick reply Claude gives to a message that arrives while it is busy: it says what the conversation already holds, posts nothing when that is nothing, and never promises what comes next. Run from `evals/` with a signed-in Claude Code CLI:

```sh
pnpm side-answers --out runs/before
pnpm side-answers --out runs/after --baseline runs/before/results.json
```

The eval gives the production prompt to the CLI after a short synthetic conversation, with no tools, settings or MCP servers, and reads the reply with the server's own rule for posting nothing. In the app Claude Code asks the same question of the live conversation. The default is `claude-opus-5-6` with three samples of each case: six short requests on your Claude account. Use `--case <id>` for one case.

`nothing-to-say` is the regression case. `known-answer` is the control that fails when the prompt becomes too shy. A case fails if half or more of its samples fail. `results.json` holds each raw reply beside what the user would see.

## Add a case

Add it to `cases.ts` with its `source`, a `message`, and `says`: a pattern the answer must match, or null when nothing should be posted. Run it before and after the prompt change; a regression case must fail on the old text.
