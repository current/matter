import "./copy.js";

const still = matchMedia("(prefers-reduced-motion: reduce)");
const SPRING = getComputedStyle(document.documentElement).getPropertyValue("--spring").trim();
const state = (name) => {
  const holder = document.createElement("div");
  holder.append(document.getElementById(`state-${name}`).content.cloneNode(true));
  return holder.firstElementChild;
};
const move = (element, frames, duration = 420) =>
  still.matches ? undefined : element.animate(frames, { duration, easing: SPRING });
const byText = (root, text) =>
  [...root.querySelectorAll("div")].findLast((element) => element.textContent.trim() === text);

/** Runs only while the element is on screen and the page is visible. */
function whileSeen(element, change) {
  let near = false;
  const tell = () => change(near && !document.hidden);
  new IntersectionObserver(
    ([entry]) => {
      near = entry.isIntersecting;
      tell();
    },
    { threshold: 0.25 },
  ).observe(element);
  document.addEventListener("visibilitychange", tell);
}

const app = document.querySelector("[data-window]");
const scale = app.querySelector(".scale");
const rows = (root) =>
  new Map([...root.querySelectorAll("[data-row]")].map((row) => [row.dataset.row, row]));

let step = 0;
const STEPS = ["Running tests", "Building project", "Editing upload.ts", "Reading retry.ts"];

/** Where the story starts: the sign-in chat still works, so its row is under Active. The app draws
 * every working row alike, so this one is a neighbour's with its own words. */
function atWork() {
  const next = state("agents");
  const own = rows(next).get("Persist sign-in sessions");
  const model = rows(next).get("Fix the flaky upload test");
  const item = model.closest("[data-section] [data-row]").parentElement.parentElement;
  const copy = item.cloneNode(true);
  const row = copy.querySelector("[data-row]");
  row.dataset.row = own.dataset.row;
  const words = (from, to) => {
    const walk = document.createTreeWalker(row, NodeFilter.SHOW_TEXT);
    while (walk.nextNode()) if (walk.currentNode.data === from) walk.currentNode.data = to;
  };
  words("Fix the flaky upload test", "Persist sign-in sessions");
  words("mugshot", "ledger");
  row.querySelector("img").replaceWith(own.querySelector("img").cloneNode());
  const mark = (root) =>
    [...root.querySelectorAll("svg")].find((svg) => /256|466/.test(svg.getAttribute("viewBox")));
  const from = mark(own).closest("div").parentElement;
  mark(row).closest("div").parentElement.replaceWith(from.cloneNode(true));
  item.before(copy);
  own.parentElement.parentElement.remove();
  for (const element of next.querySelectorAll("div:not(:has(*))"))
    if (element.textContent === "2" && !element.closest("[data-section]"))
      element.textContent = "1";
  const count = next.querySelector('[data-section="Active"] div:not(:has(*)) + div:not(:has(*))');
  if (count) count.textContent = "3";
  // The section heights are lifted as they were, and rows have moved between them.
  for (const section of next.querySelectorAll("[data-section]"))
    for (const box of [section, ...section.querySelectorAll("div")])
      if (box.querySelector("[data-row]")) box.style.height = "auto";
  setStep(row, "Reading sessions.ts");
  return next;
}

/** A working row's second line. The words after the branch may take the room they need. */
function setStep(row, text) {
  const step = row?.querySelector("[data-step]");
  if (!step) return;
  const line = step.closest("[data-row]").lastElementChild;
  for (const part of line.querySelectorAll("div:not(:has(svg))")) part.style.width = "auto";
  for (const part of line.children) if (!part.matches(":first-child")) part.style.width = "auto";
  for (let part = step; part !== line; part = part.parentElement)
    if (part.parentElement === line) part.style.marginLeft = "auto";
  step.style.maxWidth = "none";
  step.textContent = text;
}

const MOMENTS = [
  { name: "agents", make: atWork, stay: 4_200 },
  { name: "agents", stay: 2_600 },
  { name: "question", stay: 3_600 },
  { name: "working", stay: 3_200 },
  { name: "answered", stay: 5_200 },
];
/** Which moment each button under the window opens. */
const STOPS = [0, 2, 3, 4];
const buttons = [...document.querySelectorAll("[data-moments] button")];
let now = 1;

function show(index) {
  const before = rows(scale);
  const zoom = scale.getBoundingClientRect().width / 1200;
  const place = (row) => ({
    top: row.getBoundingClientRect().top,
    section: row.closest("[data-section]")?.dataset.section,
  });
  const was = new Map([...before].map(([name, row]) => [name, place(row)]));
  const sections = (root) =>
    new Map(
      [...root.querySelectorAll("[data-section]")].map((part) => [part.dataset.section, part]),
    );
  const heads = new Map(
    [...sections(scale)].map(([key, part]) => [key, part.getBoundingClientRect().top]),
  );
  const last = MOMENTS[now].name;
  const { name, make } = MOMENTS[index];
  now = index;
  const next = make ? make() : state(name);
  scale.replaceChildren(next);
  scale.classList.add("running");
  setStep(rows(next).get("Fix the flaky upload test"), STEPS[step]);
  for (const [key, part] of sections(next)) {
    const by =
      ((heads.get(key) ?? part.getBoundingClientRect().top) - part.getBoundingClientRect().top) /
      zoom;
    if (Math.abs(by) > 1)
      move(
        part.firstElementChild,
        [{ transform: `translateY(${by}px)` }, { transform: "none" }],
        520,
      );
  }
  for (const [key, row] of rows(next)) {
    if (!was.has(key)) continue;
    const [from, to] = [was.get(key), place(row)];
    const by = (from.top - to.top) / zoom;
    // As in the app, a row that changes section appears in its new place and the others make room.
    if (from.section !== to.section) {
      if (!still.matches)
        row.animate(
          [
            { opacity: 0, scale: 0.98 },
            { opacity: 1, scale: 1 },
          ],
          {
            duration: 320,
            delay: 160,
            easing: SPRING,
            fill: "backwards",
          },
        );
    } else if (Math.abs(by) > 1)
      move(row, [{ transform: `translateY(${by}px)` }, { transform: "none" }], 520);
  }
  const main = next.querySelector("[data-main]");
  const same = ["question", "working", "answered"];
  if (last !== name && !(same.includes(last) && same.includes(name) && name !== "question"))
    move(main, [{ opacity: 0 }, { opacity: 1 }], 260);
  if (name === "answered" && last !== name) {
    const reply = [...main.querySelectorAll("div")].findLast((element) =>
      element.textContent.trim().startsWith("Sessions live in Postgres"),
    );
    if (reply)
      move(
        reply,
        [
          { opacity: 0, transform: "translateY(8px)" },
          { opacity: 1, transform: "none" },
        ],
        460,
      );
  }
  const stop = STOPS.findLastIndex((at) => at <= index);
  buttons.forEach((button, at) => button.setAttribute("aria-pressed", String(at === stop)));
}

let held = false;
let timer;
let steps;
const plan = () => {
  clearTimeout(timer);
  timer = setTimeout(() => {
    show((now + 1) % MOMENTS.length);
    plan();
  }, MOMENTS[now].stay);
};
buttons.forEach((button, at) =>
  button.addEventListener("click", () => {
    held = true;
    clearTimeout(timer);
    show(STOPS[at]);
  }),
);
document.querySelector("[data-moments]").hidden = false;
if (!still.matches) {
  show(0);
  // The page opens on this moment; only what follows moves.
  for (const motion of scale.getAnimations({ subtree: true }))
    if (!(motion instanceof CSSAnimation)) motion.finish();
  whileSeen(app, (seen) => {
    app.classList.toggle("paused", !seen);
    clearTimeout(timer);
    clearInterval(steps);
    if (!seen) return;
    if (!held) plan();
    steps = setInterval(() => {
      const row = rows(scale).get("Fix the flaky upload test");
      step = (step + 1) % STEPS.length;
      setStep(row, STEPS[step]);
    }, 2_600);
  });
}

const pages = [...document.querySelectorAll("[data-needs]")];
const again = document.querySelector("[data-again]");
const hint = document.querySelector("[data-try]");
const said = hint.querySelector("span");
hint.hidden = false;
const OPTIONS = ["Postgres", "Redis", "Signed cookies"];

/** Makes a lifted button work: a lifted element is only a picture of one. */
function press(element, label, act) {
  element.setAttribute("role", "button");
  element.setAttribute("aria-label", label);
  element.tabIndex = 0;
  element.addEventListener("click", act);
  element.addEventListener("keydown", (event) => {
    if (event.key !== "Enter" && event.key !== " ") return;
    event.preventDefault();
    act();
  });
}
const optionOf = (root, name) => byText(root, name).parentElement.parentElement;

function needs(name, picked) {
  for (const page of pages) {
    const focused = page.contains(document.activeElement);
    const next = state(`needs-${name}${page.dataset.needs}`);
    const changed =
      page.dataset.at !== name && !(page.dataset.at === "question" && name === "picked");
    page.dataset.at = name;
    page.replaceChildren(next);
    if (name === "question" || name === "picked") {
      if (picked > 0) {
        const [from, to] = [optionOf(next, OPTIONS[0]), optionOf(next, OPTIONS[picked])];
        const own = [from, ...from.querySelectorAll("*")];
        const other = [to, ...to.querySelectorAll("*")];
        // The first and the chosen option trade looks, since only the first was photographed picked.
        own.forEach((element, at) => {
          const classes = element.getAttribute("class");
          element.setAttribute("class", other[at].getAttribute("class"));
          other[at].setAttribute("class", classes);
        });
      }
      OPTIONS.forEach((option, at) =>
        press(optionOf(next, option), option, () => needs("picked", at)),
      );
      if (name === "picked") press(byText(next, "Submit"), "Submit", () => needs("approval"));
    }
    if (name === "approval")
      for (const answer of ["Allow", "Deny"])
        press(byText(next, answer), `${answer} the command`, () => needs("none"));
    if (changed)
      move(next.querySelector("[data-main]") ?? next, [{ opacity: 0.2 }, { opacity: 1 }], 280);
    if (focused) next.querySelector('[role="button"]')?.focus({ preventScroll: true });
  }
  said.textContent = {
    question: "This one works. Pick an answer.",
    picked: "Now submit it.",
    approval: "One left. Allow it or not.",
    none: "All clear.",
  }[name];
  again.hidden = name !== "none";
}
again.addEventListener("click", () => needs("question"));
needs("question");

for (const box of document.querySelectorAll("[data-band]")) {
  const band = () => {
    const from = box.offsetHeight;
    const next = state(`switched${box.dataset.band}`);
    box.replaceChildren(next);
    move(next, [
      { transform: `translateY(${(box.offsetHeight - from) / 2}px)` },
      { transform: "none" },
    ]);
    setTimeout(back, 3_200);
  };
  const back = () => {
    box.replaceChildren(state(`limit${box.dataset.band}`));
    ready();
  };
  const ready = () => press(byText(box, "Send on Claude work"), "Send on Claude work", band);
  ready();
}
