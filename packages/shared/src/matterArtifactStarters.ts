import type { MatterBotArtifactCreateRequest } from "@t3tools/contracts";
import { mFallback, msg, type M } from "gt-i18n";

// Only the gallery copy is translated. Each body is editable example content.
const starters = [
  {
    id: "assignments",
    kind: "doc",
    title: msg("Assignment tracker"),
    description: msg("Track due dates, progress and the next step for each class."),
    content: `# Assignments this week

**This week’s priority** is to finish the lab graph before drafting the history essay.

| Assignment | Due | Status | Next step |
| --- | --- | --- | --- |
| Physics · Lab report | Tue 4 pm | In progress | Label the axes and add units |
| History · Source analysis | Thu 9 am | Outlined | Pair each claim with a quotation |
| Algebra · Problem set 4 | Fri noon | To do | Try problems 1–5 without notes |
| Studio · Sketchbook | Fri 3 pm | Submitted | Bring the original to critique |

## Before submitting

- [ ] Check the rubric and file format.
- [ ] Open the exported file and read the last page.
- [ ] Confirm the upload and mark it submitted.`,
  },
  {
    id: "rubric",
    kind: "doc",
    title: msg("Essay rubric"),
    description: msg("Score a draft out of 100 and plan the next revision."),
    content: `# Essay review

**Which change had the greatest effect, and why?**

My working claim is that [change] led to [effect] because [reason].

| Criterion | What earns full credit | Possible | Earned |
| --- | --- | ---: | ---: |
| Claim | Take a clear position that answers the question | 20 | |
| Evidence | Cite two specific examples from different sources | 25 | |
| Analysis | Explain how each example supports the claim | 30 | |
| Counterargument | Address the strongest competing explanation | 15 | |
| Clarity | Check paragraph order, citations and grammar | 10 | |
| Total | Add the scores above | 100 | |

## Revision notes

- Which passage works best, and why?
- Where might a reader disagree?
- Which paragraph will I revise first, and what evidence does it need?`,
  },
  {
    id: "brief",
    kind: "doc",
    title: msg("Project brief"),
    description: msg("Define the goal, agree on scope and assign milestones."),
    content: `# Project brief · Campus repair café

Help **20 students** mend a piece of clothing in one afternoon. Plan for first-time visitors who may have no sewing supplies.

## What we’ll deliver

A drop-in event with two guided stations, one for buttons and one for small tears. Bring supplies for 25 repairs. Leave alterations and machine sewing for a later event.

| Milestone | Owner | When | Ready when |
| --- | --- | --- | --- |
| Reserve the room | Coordinator | 3 weeks before | Tables and step-free access confirmed |
| Test both stations | Workshop lead | 1 week before | A beginner can finish in 15 minutes |
| Run the event | Volunteers | Event day | Each visitor gets a turn |
| Review results | Coordinator | Next day | Repairs and wait times counted |

## Decision to make

If more than five people are waiting, should we add a self-guided station or offer return times? Decide at the rehearsal.`,
  },
  {
    id: "cards",
    kind: "react",
    title: msg("Study cards"),
    description: msg("Search a statistics deck and reveal answers as you study."),
    content: `import React from "react";

const cards = [
  { topic: "Center", question: "What is the median of 2, 3, 4, 7 and 24?", answer: "4. It is the middle value in the ordered list." },
  { topic: "Center", question: "What is the mean of 2, 3, 4, 7 and 24?", answer: "8. Divide the sum, 40, by the count, 5." },
  { topic: "Spread", question: "How do you find the range?", answer: "Subtract the smallest value from the largest. For 2 to 24, the range is 22." },
  { topic: "Spread", question: "What does the interquartile range measure?", answer: "The spread of the middle half of the data. Subtract the first quartile from the third." },
  { topic: "Sampling", question: "Why might a survey at a bike rack overestimate cycling?", answer: "Cyclists are more likely to be sampled there. This is selection bias." },
  { topic: "Sampling", question: "Does a larger sample fix selection bias?", answer: "No. A bigger sample from the same biased source can still miss the same groups." }
];

export default function StudyCards() {
  const [query, setQuery] = React.useState("");
  const shown = cards.filter(card =>
    card.topic.toLowerCase().includes(query.toLowerCase()) ||
    card.question.toLowerCase().includes(query.toLowerCase())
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
        small, summary { color: #244791; font-weight: 600 }
        summary { cursor: pointer; padding: .4rem 0 }
      \`}</style>
      <h1>Statistics review</h1>
      <p>Try each question before you reveal the answer.</p>
      <div>
        <input aria-label="Search cards" placeholder="Search by topic or question"
          value={query} onChange={e => setQuery(e.target.value)} />
        <button onClick={() => setQuery("")}>Clear</button>
      </div>
      <p role="status">{shown.length} of {cards.length} cards</p>
      {shown.map(card => (
        <article key={card.question}>
          <small>{card.topic}</small>
          <p>{card.question}</p>
          <details><summary>Answer</summary>{card.answer}</details>
        </article>
      ))}
    </main>
  );
}`,
  },
  {
    id: "packing",
    kind: "html",
    title: msg("Packing checklist"),
    description: msg("Customize a weekend packing list and check items in preview."),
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
  <h1>Weekend away</h1>
  <p>Two nights, one bag. Checks reset when you reopen the preview.</p>
  <h2>Pack tonight</h2>
  <label><input type="checkbox"><span>Two changes of clothes</span></label>
  <label><input type="checkbox"><span>Warm layer and rain shell</span></label>
  <label><input type="checkbox"><span>Sleepwear and toiletries</span></label>
  <label><input type="checkbox"><span>Book and headphones</span></label>
  <h2>At the door</h2>
  <label><input type="checkbox"><span>Phone and charging cable</span></label>
  <label><input type="checkbox"><span>Wallet, ID and tickets</span></label>
  <label><input type="checkbox"><span>Water bottle and snacks</span></label>
  <label><input type="checkbox"><span>Keys and a final window check</span></label>
</main>`,
  },
] as const satisfies readonly (MatterBotArtifactCreateRequest & {
  id: string;
  description: string;
})[];

export function matterArtifactStarters(resolve: M = mFallback) {
  return starters.map(({ title, description, ...starter }) => ({
    ...starter,
    title: resolve(title),
    description: resolve(description),
  }));
}
