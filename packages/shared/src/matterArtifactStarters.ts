import type { MatterBotArtifactCreateRequest } from "@t3tools/contracts/matterBotArtifacts";
import { mSource, msg, type M } from "gt-i18n";

// Only the gallery copy is translated. Each body is editable example content.
const starters = [
  {
    id: "brief",
    kind: "doc",
    title: msg("Project brief"),
    description: msg("Define the goal, agree on scope and assign milestones."),
    content: `# Project brief · CSV import

Let new customers bring their contacts over in **under five minutes**, without writing to support.

## What we’ll deliver

An upload page that reads a CSV, shows the first rows and lets people match columns before anything is saved. Leave Excel files and scheduled imports for a later version.

| Milestone | Owner | When | Ready when |
| --- | --- | --- | --- |
| Parse real files | Engineer | Week 1 | Ten customer files load without edits |
| Column matching | Designer | Week 2 | A first-time user finishes alone |
| Beta | Product lead | Week 3 | Five customers imported their data |
| Release | Engineer | Week 4 | Errors and import times are measured |

## Decision to make

If a file has bad rows, should we import the good ones or stop? Decide before the beta.`,
  },
  {
    id: "bugs",
    kind: "doc",
    title: msg("Bug tracker"),
    description: msg("List open bugs by impact, with their status and the next step."),
    content: `# Open bugs

**This week’s priority** is the sign-in loop, because nobody can work around it.

| Bug | Impact | Status | Next step |
| --- | --- | --- | --- |
| Sign-in loops after a password change | High | In progress | Clear the old session on save |
| Export skips the last row | High | Reproduced | Add a failing test with one row |
| Search ignores accents | Medium | To do | Agree on the matching rule |
| Tooltip covers the button | Low | To do | Check it at 200% zoom |

## Before closing a bug

- [ ] A test fails without the fix and passes with it.
- [ ] The person who reported it has the version number.
- [ ] The release notes mention it.`,
  },
  {
    id: "review",
    kind: "doc",
    title: msg("Pull request review"),
    description: msg("Sum up a change, list what must be fixed and what was tested."),
    content: `# Review · [pull request title]

**What it changes, in one sentence:** [change] so that [person] can [result].

| Finding | Where | Severity | Fix |
| --- | --- | --- | --- |
| Error is swallowed when the request times out | client.ts:42 | Must fix | Return it to the caller |
| Empty list isn’t tested | list.test.ts | Should fix | Add one case |

## Checked

- [ ] I ran it and tried the main path.
- [ ] I tried an empty, a very long and a wrong input.
- [ ] Old data still loads.
- [ ] It can be undone if it goes wrong.

## Open questions

- What happens to people who are using the old behavior?
- Which part would you look at first if this broke?`,
  },
  {
    id: "release",
    kind: "html",
    title: msg("Release checklist"),
    description: msg("Adjust the steps for your release and check them off in preview."),
    content: `<style>
  body { margin: 0; color: #233b35; background: #f8f7f0; font: 1rem/1.5 system-ui }
  main { padding: 1.5rem; max-width: 32rem; margin: auto }
  h1 { font: bold 2.2rem Georgia, serif; margin: 0 }
  h2 { font-size: 1.125rem; margin: 1.6rem 0 .25rem }
  label { display: flex; align-items: center; gap: .75rem; min-height: 2.8rem;
          border-bottom: 1px solid #d6dcd3; cursor: pointer }
  input { width: 1.2rem; height: 1.2rem; accent-color: #14634d }
  input:checked + span { text-decoration: line-through; color: #56665e }
</style>
<main>
  <h1>Release day</h1>
  <p>Work from top to bottom. Checks reset when you reopen the preview.</p>
  <h2>Before</h2>
  <label><input type="checkbox"><span>All checks pass on the release commit</span></label>
  <label><input type="checkbox"><span>Version number and changelog updated</span></label>
  <label><input type="checkbox"><span>Data changes tried on a copy</span></label>
  <label><input type="checkbox"><span>Way back written down and tested</span></label>
  <h2>After</h2>
  <label><input type="checkbox"><span>Install it fresh and open it</span></label>
  <label><input type="checkbox"><span>Update from the previous version</span></label>
  <label><input type="checkbox"><span>Error rate compared with yesterday</span></label>
  <label><input type="checkbox"><span>Release notes sent to the people who asked</span></label>
</main>`,
  },
  {
    id: "lookup",
    kind: "react",
    title: msg("Status code lookup"),
    description: msg("Search common HTTP status codes and what to do about each."),
    content: `import React from "react";

const codes = [
  { group: "Success", code: "200", meaning: "OK. The request worked and the body holds the result." },
  { group: "Success", code: "201", meaning: "Created. The Location header says where the new item is." },
  { group: "Redirect", code: "304", meaning: "Not modified. The cached copy is still good." },
  { group: "Client error", code: "401", meaning: "Not signed in. Send credentials or get a new token." },
  { group: "Client error", code: "403", meaning: "Signed in, but not allowed. A new token won't help." },
  { group: "Client error", code: "409", meaning: "Conflict. Someone else changed the item first." },
  { group: "Client error", code: "429", meaning: "Too many requests. Wait as long as Retry-After says." },
  { group: "Server error", code: "500", meaning: "The server failed. Look in its logs, not in the request." },
  { group: "Server error", code: "503", meaning: "Overloaded or down for work. Try again later." }
];

export default function StatusCodes() {
  const [query, setQuery] = React.useState("");
  const shown = codes.filter(item =>
    item.code.toLowerCase().includes(query.toLowerCase()) ||
    item.meaning.toLowerCase().includes(query.toLowerCase())
  );
  return (
    <main>
      <style>{\`
        body { margin: 0; background: #f3f6fb; color: #192843 }
        main { max-width: 36rem; margin: auto; padding: 1.25rem; line-height: 1.45 }
        h1 { margin: 0 0 .25rem; font: bold 2rem Georgia, serif }
        p { margin: .4rem 0 1rem }
        div { display: flex; gap: .5rem }
        input, button { padding: .65rem; border: 1px solid #aab6cd; border-radius: .5rem }
        input { flex: 1; min-width: 0 }
        button { background: #244791; color: white; cursor: pointer }
        article { margin: .75rem 0; padding: 1rem; background: white; border-radius: .75rem }
        article p { margin: 0 }
        h2 { margin: .2rem 0; font-size: 1.25rem }
        small { color: #244791; font-weight: 600 }
      \`}</style>
      <h1>HTTP status codes</h1>
      <p>Add the ones your own API returns.</p>
      <div>
        <input aria-label="Search codes" placeholder="Search by code or meaning"
          value={query} onChange={e => setQuery(e.target.value)} />
        <button onClick={() => setQuery("")}>Clear</button>
      </div>
      <p role="status">{shown.length} of {codes.length} codes</p>
      {shown.map(item => (
        <article key={item.code}>
          <small>{item.group}</small>
          <h2>{item.code}</h2>
          <p>{item.meaning}</p>
        </article>
      ))}
    </main>
  );
}`,
  },
] as const satisfies readonly (MatterBotArtifactCreateRequest & {
  id: string;
  description: string;
})[];

export function matterArtifactStarters(resolve: M = mSource) {
  return starters.map(({ title, description, ...starter }) => ({
    ...starter,
    title: resolve(title),
    description: resolve(description),
  }));
}
