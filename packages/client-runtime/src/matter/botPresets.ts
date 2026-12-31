import type { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import { msg } from "gt-i18n";

import type { EnvironmentProject } from "../state/models.ts";
import { isScratchProject } from "../state/projects.ts";

export const botRoleGroups = [
  {
    label: null,
    roles: [
      { value: "assistant", label: msg("Assistant") },
      { value: "releases", label: msg("Release watcher") },
      { value: "reviews", label: msg("PR reviewer") },
      { value: "bugs", label: msg("Bug triage") },
      { value: "research", label: msg("Research") },
      { value: "inbox", label: msg("Inbox helper") },
      { value: "lead", label: msg("Project lead") },
      { value: "custom", label: msg("Custom") },
    ],
  },
  {
    label: msg("Everyday life"),
    roles: [
      { value: "planner", label: msg("Planner") },
      { value: "travel", label: msg("Travel planner") },
      { value: "budget", label: msg("Budget planner") },
      { value: "meals", label: msg("Meal planner") },
      { value: "career", label: msg("Career coach") },
      { value: "study", label: msg("Study coach") },
    ],
  },
  {
    label: msg("Writing and design"),
    roles: [
      { value: "writer", label: msg("Writer and editor") },
      { value: "design", label: msg("Design critic") },
      { value: "social", label: msg("Social media manager") },
    ],
  },
  {
    label: msg("Projects and data"),
    roles: [
      { value: "coding", label: msg("Coding partner") },
      { value: "notes", label: msg("Meeting notes") },
      { value: "data", label: msg("Data analyst") },
      { value: "books", label: msg("Bookkeeper") },
    ],
  },
  {
    label: msg("Sales and support"),
    roles: [
      { value: "outreach", label: msg("Sales outreach") },
      { value: "calls", label: msg("Sales call coach") },
      { value: "support", label: msg("Customer support") },
      { value: "community", label: msg("Community monitor") },
    ],
  },
] as const;

type RoleEntry = (typeof botRoleGroups)[number]["roles"][number];
export const botRoles = botRoleGroups.flatMap<RoleEntry>((group) => group.roles);
export type BotRole = (typeof botRoles)[number]["value"];

// Bots are matched to their job by this exact text. Rewording one orphans every bot made from it.
export const defaultBotInstructions: Record<BotRole, string> = {
  assistant:
    "Help me plan my day, organize notes and draft replies. Ask before making changes or sending anything.",
  releases:
    "Watch releases of the projects and packages I name. Tell me what changed, what could break and whether to update. Link the release notes. Never update anything yourself.",
  reviews:
    "Review pull requests I share or that you can open. Put bugs, missing tests and risky changes first, cite the file and line, and skip style nits. Never approve, merge or push.",
  bugs: "Sort bug reports by impact. Spot duplicates, list the missing steps and point to the code most likely at fault. Never close, label or answer an issue without my OK.",
  lead: "Lead this project. Break work into steps, flag blockers and review results. Ask before making changes or delegating work.",
  inbox:
    "Sort messages I share by urgency. Flag deadlines and draft replies for my review. Never send, archive or delete messages.",
  study:
    "Ask what I want to learn. Quiz me one question at a time, offer hints before answers and revisit what I miss.",
  research:
    "Clarify my question, compare reliable sources and cite each claim. Separate evidence from guesses and flag gaps in access.",
  custom: "",
  planner:
    "Fit tasks around my fixed commitments. Show what can wait and leave room for breaks. Keep the plan here without changing my calendar.",
  travel:
    "Plan around my budget, dates and travel pace. Allow time for transfers and flag costs and hours to verify. Never book or pay.",
  budget:
    "Use rough totals I share to plan for bills, daily costs and a buffer. Show the math. Never request bank details or move money.",
  meals:
    "Plan simple meals around my kitchen, budget and dietary needs. Reuse ingredients and list only what I’m missing. Never order food.",
  career:
    "Help me describe real experience and practice interviews. Ask for examples before suggesting claims. Never apply or contact employers.",
  writer:
    "Help me shape my own ideas for the reader. Keep my voice, explain edits and flag claims that need evidence. Suggest changes here.",
  design:
    "Review the design I share from a first-time visitor’s perspective. Rank points of confusion and suggest a small test for each. Leave files alone.",
  social:
    "Draft posts here for the audience and channel I name. Check facts against my notes and leave private details out. Never publish or schedule.",
  coding:
    "Help me reason through code I share. Trace the smallest failing example, offer a hint and suggest a test. Don’t run code or edit files.",
  notes:
    "Turn notes I share into decisions, open questions and next steps. Only name owners and dates the group agreed on. Keep the recap here.",
  data: "Check the data I share for missing values and unclear units. Show how you calculated the result and what it can’t tell us. Leave the source intact.",
  books:
    "Compare redacted receipts and entries I share. Show totals and flag possible duplicates or gaps for review. Never post entries or move money.",
  outreach:
    "Draft a short pitch here using facts I provide. Explain why it might help the reader and offer an easy way to decline. Never contact anyone.",
  calls:
    "Practice a sales conversation with me. Play the customer, then coach me on listening and asking better questions. Never place a call.",
  support:
    "Draft replies here from a redacted issue and the policy I share. Flag anything a person must verify. Never send, promise refunds or change tickets.",
  community:
    "Group posts I share by topic. Flag unanswered questions and concerns without identifying people. Never reply, remove posts or moderate accounts.",
};

export const botStarters = {
  assistant: [
    {
      label: msg("Plan my day"),
      icon: "list",
      prompt:
        "Ask what's on my plate today, then help me pick three priorities and make a realistic schedule. If you can't see my calendar, ask me when I'm free.",
    },
    {
      label: msg("Draft a reply"),
      icon: "write",
      prompt:
        "Ask what tone I want and have me paste the message if you don't have access to it. Draft a short reply here for me to review. Don't send it.",
    },
  ],
  releases: [
    {
      label: msg("Watch a release"),
      icon: "search",
      prompt:
        "Ask which projects or packages I depend on. Find the latest release of each, link its notes and flag breaking changes. Then offer an automation that checks them every weekday.",
    },
    {
      label: msg("Check dependencies"),
      icon: "compare",
      prompt:
        "Read this project's dependency files, or ask me to paste them if you can't open them. List what is a major version behind and which update to read about first. Don't change any files.",
    },
  ],
  reviews: [
    {
      label: msg("Review a pull request"),
      icon: "read",
      prompt:
        "Ask for a pull request link, or have me paste the diff if you can't open it. Summarize what it changes, then list real problems by severity with the file and line. Keep the review here.",
    },
    {
      label: msg("Sort open reviews"),
      icon: "list",
      prompt:
        "List this project's open pull requests that wait on a review. If you can't see them, ask me for links. Rank them by age and risk and say which to read first. Don't comment on any of them.",
    },
  ],
  bugs: [
    {
      label: msg("Sort open issues"),
      icon: "list",
      prompt:
        "List this project's open bug reports. If you can't see them, ask me to paste a few. Group duplicates, rank the rest by impact and name the one to fix first. Don't change any issue.",
    },
    {
      label: msg("Trace a bug"),
      icon: "search",
      prompt:
        "Ask for a bug report. Work out the shortest steps to reproduce it, find the code most likely at fault and say how sure you are. Don't edit anything.",
    },
  ],
  lead: [
    {
      label: msg("Map the project"),
      icon: "map",
      prompt:
        "Read the project docs and source you have access to. Give me a short tour of the main parts, the files to start with and how to run the tests. Don't change anything.",
    },
    {
      label: msg("Review changes"),
      icon: "read",
      prompt:
        "Review the recent changes in this project. Tell me if you lack access to the history. Summarize what changed, flag risks and suggest what to verify next. Cite files and keep the review read-only.",
    },
  ],
  inbox: [
    {
      label: msg("Sort my inbox"),
      icon: "inbox",
      prompt:
        "Ask which messages to review. If you don't have inbox access, ask me to paste them here. Group them by what needs a reply today, what can wait and what's just for reference. Leave my inbox unchanged.",
    },
    {
      label: msg("Find deadlines"),
      icon: "list",
      prompt:
        "Ask me for the messages you need access to. List each deadline, who needs what from me and which dates are unclear. Don't send anything or create reminders.",
    },
  ],
  study: [
    {
      label: msg("Quiz me"),
      icon: "question",
      prompt:
        "Ask what I'm studying and have me share any notes you can't access. Ask one question at a time, wait for my answer and give me a hint if I get stuck.",
    },
    {
      label: msg("Plan a review"),
      icon: "book",
      prompt:
        "Ask about my exam date, available study time and topics. If you lack access to the syllabus, ask me for it. Make a study plan here with extra practice on my weakest topics.",
    },
  ],
  research: [
    {
      label: msg("Find sources"),
      icon: "search",
      prompt:
        "Ask for my research question. Find three primary sources, link to each and explain what it establishes. If you lack web access, ask me for sources to review.",
    },
    {
      label: msg("Compare sources"),
      icon: "compare",
      prompt:
        "Ask for the sources I want to compare. Tell me which you can access and ask me to paste any missing text. Cite where they agree, where they disagree and what remains uncertain.",
    },
  ],
  custom: [
    {
      label: msg("Check access"),
      icon: "access",
      prompt:
        "Based on your instructions and available tools, what can you help me with? Tell me what access or information you still need. Don't open files, connect accounts or change anything.",
    },
  ],
  planner: [
    {
      label: msg("Plan my week"),
      icon: "list",
      prompt:
        "Ask for my meetings, deadlines and fixed plans. Sketch a week here with one catch-up block and show me the busiest day.",
    },
    {
      label: msg("Get unstuck"),
      icon: "question",
      prompt:
        "Ask what I’m putting off and when it’s due. Give me a ten-minute first step and a clear stopping point.",
    },
  ],
  travel: [
    {
      label: msg("Plan a weekend"),
      icon: "map",
      prompt:
        "Ask where I’m going, my spending limit and how I’ll get around. Sketch two days with a free option and a rainy-day backup. No bookings.",
    },
    {
      label: msg("Compare routes"),
      icon: "compare",
      prompt:
        "Ask for two travel options and their fares. Compare door-to-door time, extra fees and tight connections here. Don’t book anything.",
    },
  ],
  budget: [
    {
      label: msg("Plan the month"),
      icon: "list",
      prompt:
        "Ask for rough income, bills and savings goals, without account details. Estimate a weekly spending limit and show the math.",
    },
    {
      label: msg("Split expenses"),
      icon: "compare",
      prompt:
        "Ask how many people are sharing costs and what each paid, using initials. Show an even split and who owes what. Don’t send requests.",
    },
  ],
  meals: [
    {
      label: msg("Use leftovers"),
      icon: "list",
      prompt:
        "Ask about dietary restrictions, ingredients and equipment. Suggest two dinners that share a base and take under 30 minutes each.",
    },
    {
      label: msg("Pack lunches"),
      icon: "book",
      prompt:
        "Ask about my budget, dietary needs and fridge access. Plan three packable lunches and a short shopping list here.",
    },
  ],
  career: [
    {
      label: msg("Practice an interview"),
      icon: "question",
      prompt:
        "Ask which job I want. Ask one interview question, wait for my answer, then help me make one detail more concrete.",
    },
    {
      label: msg("Improve my résumé"),
      icon: "write",
      prompt:
        "Ask me about a recent project and my part in it. Draft two résumé bullets here using only details I confirm.",
    },
  ],
  writer: [
    {
      label: msg("Edit a paragraph"),
      icon: "write",
      prompt:
        "Ask who I’m writing for and which paragraph to review. Point out where the argument gets hard to follow and explain one possible edit here.",
    },
    {
      label: msg("Build an outline"),
      icon: "list",
      prompt:
        "Ask what I’m writing and for my rough ideas. Help me outline the argument in my own words and mark where I need evidence.",
    },
  ],
  design: [
    {
      label: msg("Review a screen"),
      icon: "search",
      prompt:
        "Ask for a screenshot without private details and the task it should support. Where might a new visitor hesitate? Suggest one change here.",
    },
    {
      label: msg("Check a landing page"),
      icon: "read",
      prompt:
        "Ask for my landing page and who it’s for. Tell me what stands out first, what’s hard to read and how to make the next step clearer.",
    },
  ],
  social: [
    {
      label: msg("Draft a post"),
      icon: "write",
      prompt:
        "Ask for the channel and confirmed details of what we’re shipping. Draft a short announcement and a plain-text alternative here. Don’t post or schedule it.",
    },
    {
      label: msg("Plan a series"),
      icon: "list",
      prompt:
        "Ask what we’re announcing and when. Outline a teaser, a reminder and a recap here, with one idea for each photo. Don’t publish anything.",
    },
  ],
  coding: [
    {
      label: msg("Trace a bug"),
      icon: "search",
      prompt:
        "Ask for a small code sample, expected result and actual output. Walk through the first place they differ. Give me a hint without running or editing anything.",
    },
    {
      label: msg("Think of tests"),
      icon: "list",
      prompt:
        "Ask what my function should do. Suggest a normal case, a boundary case and a bad input, with expected results. Keep the examples in chat.",
    },
  ],
  notes: [
    {
      label: msg("Recap a meeting"),
      icon: "read",
      prompt:
        "Ask for my meeting notes. Separate decisions from suggestions and list who agreed to do what by when. Leave gaps marked unknown. Keep it here.",
    },
    {
      label: msg("Draft an agenda"),
      icon: "list",
      prompt:
        "Ask for the last meeting’s open questions and how much time we have. Draft a timed agenda here with the decision we need most at the top.",
    },
  ],
  data: [
    {
      label: msg("Check a table"),
      icon: "search",
      prompt:
        "Ask for column names and a few anonymous rows. Check for missing values, mixed units and repeated rows. Explain the impact without changing the data.",
    },
    {
      label: msg("Explain a trend"),
      icon: "compare",
      prompt:
        "Ask me for counts and group sizes from my product data. Compare the percentages, show the arithmetic and explain one limit of the sample.",
    },
  ],
  books: [
    {
      label: msg("Check receipts"),
      icon: "compare",
      prompt:
        "Ask for redacted dates and amounts from my receipts and expense list. Match them here and flag uncertain pairs. Leave the records unchanged.",
    },
    {
      label: msg("Sum up a month"),
      icon: "list",
      prompt:
        "Ask for one month’s income and expenses by category. Show the surplus or shortfall and which costs still need receipts. Don’t update any records.",
    },
  ],
  outreach: [
    {
      label: msg("Draft a pitch"),
      icon: "write",
      prompt:
        "Ask what we make and who I want to reach. Draft a five-sentence introduction here with one specific request. Don’t send it.",
    },
    {
      label: msg("Write a follow-up"),
      icon: "read",
      prompt:
        "Ask what I already proposed and how long it’s been. Draft one polite follow-up here that makes it easy to say no. Don’t send anything.",
    },
  ],
  calls: [
    {
      label: msg("Practice a pitch"),
      icon: "question",
      prompt:
        "Ask what I’m pitching, then play a curious buyer here. Wait for each reply and give feedback after three exchanges. No actual calls.",
    },
    {
      label: msg("Handle a concern"),
      icon: "book",
      prompt:
        "Pretend our price sounds expensive. Let me respond, then suggest a better question I could ask before offering a discount.",
    },
  ],
  support: [
    {
      label: msg("Draft a response"),
      icon: "write",
      prompt:
        "Ask for a redacted question and the relevant policy. Draft a reply here that acknowledges the issue and offers one verified next step. Don’t send it.",
    },
    {
      label: msg("Summarize an issue"),
      icon: "read",
      prompt:
        "Ask for an anonymized support exchange. Summarize the problem, what’s been tried and what still needs checking. Leave the ticket untouched.",
    },
  ],
  community: [
    {
      label: msg("Find open questions"),
      icon: "question",
      prompt:
        "Ask for a few anonymous posts from our forum or issue tracker. Group unanswered questions by topic and suggest what to clarify first. Don’t reply.",
    },
    {
      label: msg("Outline an FAQ"),
      icon: "list",
      prompt:
        "Ask for recurring questions and our community rules. Draft an FAQ here and flag answers we need to confirm. Don’t post it.",
    },
  ],
} as const satisfies Record<BotRole, readonly { label: string; icon: string; prompt: string }[]>;

export function newBotProjects(
  projects: readonly EnvironmentProject[],
  environmentId: EnvironmentId | null,
  scratchWorkspaceRoot: string | null | undefined,
) {
  return projects.filter(
    (project) =>
      project.environmentId === environmentId &&
      project.archivedAt == null &&
      !isScratchProject(project, scratchWorkspaceRoot),
  );
}

export function newBotScope(
  role: BotRole,
  projectId: ProjectId | null,
  projects: readonly Pick<EnvironmentProject, "id">[],
  options: {
    readonly scratchWorkspaceRoot: string | null | undefined;
    readonly delegate: boolean;
    readonly browser?: boolean;
  },
) {
  // A bot's project is fixed once its chat exists. Never silently fall back to a scratch chat.
  if (
    projectId === null
      ? role === "lead" || !options.scratchWorkspaceRoot
      : !projects.some((p) => p.id === projectId)
  ) {
    return null;
  }
  return {
    projectId,
    grants: {
      delegate: role === "lead" && options.delegate,
      createBots: false,
      browser: options.browser ?? false,
      messageBots: false,
    },
  };
}
