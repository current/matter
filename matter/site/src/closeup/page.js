// The page's three working parts. Without this script each one is a finished still.

const $ = (selector, from = document) => from.querySelector(selector);
const $$ = (selector, from = document) => [...from.querySelectorAll(selector)];
const still = matchMedia("(prefers-reduced-motion: reduce)");
const open = (fold, yes) => fold.toggleAttribute("data-open", yes);

/** Words that change in place rise a little as they swap. */
function swap(element, words) {
  if (element.textContent === words) return;
  element.textContent = words;
  if (!still.matches)
    element.animate([{ opacity: 0, transform: "translateY(4px)" }, {}], {
      duration: 260,
      easing: "cubic-bezier(0.23, 1, 0.32, 1)",
    });
}

const seen = new Set();
const watcher = new IntersectionObserver((entries) => {
  for (const { target, isIntersecting } of entries) {
    target.toggleAttribute("data-seen", isIntersecting);
    if (isIntersecting) seen.add(target);
    else seen.delete(target);
  }
});

const live = $("[data-live]");
const hero = live.parentElement;
const START = [
  { id: "api", title: "Check the booking API", mark: "codex", age: 242, needs: true },
  { id: "notes", title: "Draft the release notes", mark: "claude", age: 241 },
  { id: "tests", title: "Find the slow tests", mark: "cursor", age: 187 },
  { id: "calendar", title: "Go through the calendar", mark: "claude", age: 48 },
];
const STEPS = {
  api: ["Reading bookings", "Reading rates", "Checking the rate limits", "Running tests"],
  notes: ["Reading changelog", "Reading upgrade notes", "Editing the 2.4 notes"],
  tests: ["Running tests", "Reading clock", "Comparing run times", "Running tests"],
  calendar: ["Checking calendar", "Reading Berth", "Trying the arrow keys", "Editing calendar"],
};
let agents;
let total;
let ticks;
const itemOf = ({ id }) => $(`[data-agent="${id}"]`, live);
const clock = (seconds) => (seconds < 60 ? `${seconds}s` : `${Math.floor(seconds / 60)}m`);

function draw() {
  const waiting = agents.filter((agent) => agent.needs).length;
  const running = agents.length - waiting;
  const count = $("[data-count]", live);
  count.replaceChildren();
  if (waiting > 0) {
    const need = document.createElement("em");
    need.textContent = `${waiting} needs you`;
    count.append(need);
  }
  if (running > 0) count.append(`${waiting > 0 ? " · " : ""}${running} running`);
  const lead = agents.find((agent) => agent.needs) ?? agents[0];
  if (lead) $("[data-now]", live).textContent = lead.title;
  $("[data-marks]", live).replaceChildren(
    ...[...new Set(agents.map((agent) => agent.mark))].map((mark) => {
      const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
      const use = document.createElementNS("http://www.w3.org/2000/svg", "use");
      use.setAttribute("href", `#${mark}`);
      svg.append(use);
      return svg;
    }),
  );
  const idle = agents.length === 0;
  // The same chat's row in the sidebar.
  const group = $("[data-mini-group]");
  group.textContent = waiting > 0 ? "Needs you" : idle ? "Today" : "Active";
  group.classList.toggle("amber", waiting > 0);
  $(".mini .dot").hidden = waiting === 0;
  $(".mini .spin").toggleAttribute("hidden", waiting > 0 || idle);
  const state = $("[data-mini-state]");
  state.classList.toggle("amber", waiting > 0);
  swap(state, waiting > 0 ? "Approval" : idle ? "" : `Working +${running}`);
  open($("[data-row]", live), !idle);
  const send = $("[data-send]", live);
  send.toggleAttribute("data-ready", idle);
  send.setAttribute("aria-label", idle ? "Send" : "Stop");
  const prompt = $("[data-prompt]", live);
  prompt.toggleAttribute("data-typed", idle);
  prompt.textContent = idle
    ? "Split the 2.4 review across a few agents again."
    : "Ask anything. @ files, $ skills, / commands";
}
function leave(agent, words) {
  agents = agents.filter((other) => other !== agent);
  open(itemOf(agent), false);
  if (words) swap($("[data-reply]", live), words);
  draw();
}
/** Turns an agent's line amber with its request, or back. */
function ask(agent, needs) {
  agent.needs = needs;
  const item = itemOf(agent);
  const from = item.offsetHeight;
  $("[data-ask]", item).hidden = !needs;
  $("[data-line]", item).hidden = needs;
  if (!still.matches)
    item.animate([{ height: `${from}px` }, { height: `${item.offsetHeight}px` }], {
      duration: 420,
      easing: getComputedStyle(live).getPropertyValue("--spring"),
    });
  draw();
}
function begin() {
  agents = START.map((agent) => ({ ...agent }));
  total = 242;
  ticks = 0;
  for (const agent of agents) open(itemOf(agent), true);
  ask(agents[0], true);
}
function again() {
  begin();
  // A new run starts from nothing, so nobody asks yet.
  total = 0;
  for (const agent of agents) {
    agent.age = 0;
    $("[data-time]", itemOf(agent)).textContent = "0s";
  }
  ask(agents[0], false);
  swap($("[data-reply]", live), "Four agents are on it. I'll sum up as they finish.");
}

live.addEventListener("click", (event) => {
  const button = event.target.closest("button");
  if (!button) return;
  const item = button.closest("[data-agent]");
  const agent = item && agents.find(({ id }) => id === item.dataset.agent);
  if ("toggle" in button.dataset) {
    const next = button.getAttribute("aria-expanded") !== "true";
    button.setAttribute("aria-expanded", next);
    open($("[data-lines]", live), next);
  } else if (button.dataset.answer && agent) {
    ask(agent, false);
    const yes = button.dataset.answer === "approve";
    agent.held = 6;
    $("[data-step]", item).textContent = yes ? "Running pnpm test:e2e" : "Looking for another way";
    $("[data-toggle]", live).focus({ preventScroll: true, focusVisible: false });
  } else if (button.classList.contains("stop") && agent) leave(agent);
  else if ("stopAll" in button.dataset)
    for (const each of agents) leave(each, "You stopped all of them.");
  else if ("send" in button.dataset) {
    if (agents.length === 0) again();
    else for (const each of agents) leave(each, "You stopped all of them.");
  }
});

setInterval(() => {
  if (!seen.has(hero) || document.hidden || agents.length === 0) return;
  ticks += 1;
  total += 1;
  for (const time of $$("[data-total]")) time.textContent = clock(total);
  for (const agent of agents) {
    agent.age += 1;
    $("[data-time]", itemOf(agent)).textContent = clock(agent.age);
  }
  if (ticks % 3 !== 0 || still.matches) return;
  // One line moves on at a time.
  const agent = agents[(ticks / 3) % agents.length];
  if (agent.needs) return;
  if (agent.held > 0) return void (agent.held -= 3);
  agent.at = (agent.at ?? 0) + 1;
  const steps = STEPS[agent.id];
  // The slow tests are found first; the others keep going.
  if (agent.id === "tests" && agent.at === steps.length)
    return leave(agent, "Two tests wait on a real clock. The other three agents are still at it.");
  swap($("[data-step]", itemOf(agent)), steps[agent.at % steps.length]);
}, 1_000);

const needs = $("[data-needs-demo]");
const lists = { needs: $('[data-list="needs"]', needs), active: $('[data-list="active"]', needs) };
const WAITS = { sessions: "Question", cache: "Approval" };
const rowOf = (id) => $(`[data-row-id="${id}"]`, needs);

function show(view) {
  for (const card of $$("[data-view]", needs)) {
    const now = card.dataset.view === view;
    if (now && card.hidden && !still.matches)
      card.animate([{ opacity: 0, transform: "translateY(6px)" }, {}], {
        duration: 240,
        easing: "cubic-bezier(0.23, 1, 0.32, 1)",
      });
    card.hidden = !now;
  }
  for (const id of Object.keys(WAITS)) {
    rowOf(id).toggleAttribute("data-on", id === view);
    $("button", rowOf(id)).setAttribute("aria-pressed", id === view);
  }
}
/** Moves rows between the sidebar's groups, each gliding from where it was. */
function file(change) {
  const rows = $$("li, h3", needs);
  const from = new Map(rows.map((row) => [row, row.getBoundingClientRect().top]));
  change();
  const waiting = lists.needs.children.length;
  $('[data-group="needs"]', needs).hidden = waiting === 0;
  $("[data-active-count]", needs).textContent = lists.active.children.length;
  if (still.matches) return;
  for (const row of rows) {
    const by = from.get(row) - row.getBoundingClientRect().top;
    if (by !== 0)
      row.animate([{ transform: `translateY(${by}px)` }, {}], {
        duration: 420,
        easing: getComputedStyle(needs).getPropertyValue("--spring"),
      });
  }
}
function mark(row, waits) {
  const light = $(".dot, .spin", row);
  if (waits) {
    const dot = document.createElement("i");
    dot.className = "dot";
    light.replaceWith(dot);
  } else light.replaceWith($(".spin", lists.active).cloneNode(true));
  $("em", row).textContent = waits || "Working";
}
function answered(id) {
  file(() => {
    mark(rowOf(id), null);
    lists.active.prepend(rowOf(id));
  });
  const next = $("[data-row-id]", lists.needs);
  setTimeout(() => show(next ? next.dataset.rowId : "clear"), 260);
}
function choose(option) {
  for (const button of $$("[data-option]", needs))
    button.setAttribute("aria-pressed", button === option);
  $("[data-submit]", needs).disabled = !option;
}
needs.addEventListener("click", (event) => {
  const button = event.target.closest("button");
  if (!button) return;
  if (button.dataset.option) choose(button);
  else if (button.dataset.approve) answered("cache");
  else if (button.dataset.pick && button.closest("ul") === lists.needs) show(button.dataset.pick);
  else if ("again" in button.dataset) {
    choose(null);
    file(() => {
      for (const id of Object.keys(WAITS)) {
        mark(rowOf(id), WAITS[id]);
        lists.needs.append(rowOf(id));
      }
    });
    show("sessions");
  }
});
$("[data-question]", needs).addEventListener("submit", (event) => {
  event.preventDefault();
  answered("sessions");
});
$("[data-question]", needs).addEventListener("keydown", (event) => {
  const option = $$("[data-option]", needs)["abc".indexOf(event.key.toLowerCase())];
  if (option && !event.metaKey && !event.ctrlKey) {
    choose(option);
    option.focus();
  }
});

const usage = $("[data-usage]");
const range = $("input", usage);
const band = $("[data-band]", usage);
let switched = false;
function measure() {
  const left = Number(range.value);
  const low = left <= 10;
  $("[data-meter]", usage).style.setProperty("--left", left);
  $("[data-status]", usage).style.setProperty("--left", Math.min(left, 42));
  $("[data-meter]", usage).toggleAttribute("data-low", low);
  // The status bar names each provider's tightest account: past 42% that is the other one.
  $("[data-status]", usage).classList.toggle("low", low);
  for (const [at, words] of $$("[data-left]", usage).entries())
    words.textContent = `${at === 0 ? left : Math.min(left, 42)}% left`;
  $("[data-band-text]", usage).textContent =
    left === 0 ? "Claude work 5-hour limit reached" : `Claude work 5-hour limit ${left}% left`;
  if (!low) switched = false;
  open($("[data-band-fold]", usage), low && !switched);
  band.toggleAttribute("data-warn", low && !switched);
  $("[data-account]", usage).toggleAttribute("data-extra", !switched);
}
range.addEventListener("input", measure);
$("[data-switch]", usage).addEventListener("click", () => {
  switched = true;
  measure();
});

range.value = 7;
begin();
for (const part of [hero, needs]) watcher.observe(part);
