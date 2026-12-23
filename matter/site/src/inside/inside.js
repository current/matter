import "./copy.js";

const $ = (query, from = document) => from.querySelector(query);
const $$ = (query, from = document) => [...from.querySelectorAll(query)];
const still = matchMedia("(prefers-reduced-motion: reduce)");

// The row of the page on screen is the open one.

const pages = $$("main > section");
const crumb = $("[data-crumb]");
let open;
function follow() {
  const line = innerHeight * 0.4;
  const page = pages.findLast((each) => each.getBoundingClientRect().top <= line) ?? pages[0];
  if (page === open) return;
  open = page;
  crumb.textContent = page.dataset.title;
  for (const row of $$("a.row")) {
    if (row.hash === `#${page.id}`) {
      row.setAttribute("aria-current", "true");
      $("[data-tile] use").setAttribute("href", $("use", row).getAttribute("href"));
    } else row.removeAttribute("aria-current");
  }
}
addEventListener("scroll", follow, { passive: true });
addEventListener("resize", follow);
follow();

const menu = $(".phone-top details");
menu.addEventListener("click", (event) => {
  if (event.target.closest("a")) menu.open = false;
});
addEventListener("keydown", (event) => {
  if (event.key === "Escape") menu.open = false;
});

// Demos: a list of moments on a clock that runs only while you can see them.

function demo(node, moments, { start, tick }) {
  let at = 0;
  let next = 0;
  let timer;
  let seen = false;
  const beat = 200;
  const step = () => {
    at += beat;
    while (next < moments.length && moments[next][0] <= at) moments[next++][1]();
    tick?.(at, next < moments.length);
    if (next >= moments.length) pause();
  };
  const pause = () => {
    clearInterval(timer);
    timer = undefined;
    node.classList.remove("on");
  };
  const sync = () => {
    const go = seen && !document.hidden && next < moments.length;
    if (go === (timer !== undefined)) return;
    if (!go) return pause();
    timer = setInterval(step, beat);
    node.classList.add("on");
  };
  new IntersectionObserver(
    ([entry]) => {
      seen = entry.isIntersecting;
      sync();
    },
    { threshold: 0.35 },
  ).observe(node);
  document.addEventListener("visibilitychange", sync);
  const restart = () => {
    at = 0;
    next = 0;
    start();
    sync();
  };
  restart();
  return { restart, end: () => ((next = moments.length), pause()) };
}

/** Puts new words in place with the app's short rise. */
function say(node, words) {
  if (node.textContent === words) return;
  node.textContent = words;
  node.classList.remove("in");
  void node.offsetWidth;
  node.classList.add("in");
}

function agents() {
  const chat = $('[data-demo="agents"]');
  const row = $('[data-row="agents"]');
  const again = $(".again");
  const list = $("[data-whisper]");
  const agent = (name) => $(`[data-agent="${name}"]`, chat);
  const running = () => $$("li[data-agent]:not(.gone)", chat).length;
  const clock = (ms) => `${Math.floor(ms / 1000)}s`;
  const spin = $(".spin", row);
  const dot = Object.assign(document.createElement("span"), { className: "dot", hidden: true });
  spin.after(dot);
  const count = () => {
    const left = running();
    for (const node of $$("[data-count]", chat)) node.textContent = left;
    $("[data-wait] .live", chat).lastChild.textContent = left === 1 ? " subagent" : " subagents";
    $("[data-subs-state]", chat).textContent =
      left === 4 ? "Started just now" : `${4 - left}/4 done`;
    $("[data-state]", row).textContent = left ? `Working +${left}` : "Working";
  };
  const step = (name, words) => () => say($(".step", agent(name)), words);
  const done = (name) => () => {
    agent(name).classList.add("gone");
    count();
  };
  const run = demo(
    chat,
    [
      [1_600, step("tests", "Running booking tests")],
      [2_600, step("notes", "Reading upgrade md")],
      [3_600, step("api", "Reading rates ts")],
      [4_800, step("calendar", "Reading berth tsx")],
      [6_400, done("calendar")],
      [7_400, step("api", "Writing a failing test")],
      [8_600, step("notes", "Editing release notes md")],
      [10_000, done("tests")],
      [11_600, done("notes")],
      [13_600, done("api")],
      [
        14_200,
        () => {
          list.classList.add("gone");
          $("[data-wait]", chat).hidden = true;
          $("[data-subs-state]", chat).textContent = "14s";
        },
      ],
      [
        15_400,
        () => {
          $("[data-first]", chat).hidden = true;
          chat.classList.add("folded");
          $("[data-sum]", chat).hidden = false;
          $("[data-sum]", chat).classList.add("in");
          $("[data-work]", chat).textContent = "Worked for 15s";
          $("[data-send]", chat).classList.remove("running");
          $("[data-state]", row).textContent = "";
          $("[data-age]", row).textContent = "now";
          spin.toggleAttribute("hidden", true);
          dot.hidden = false;
          again.hidden = false;
        },
      ],
    ],
    {
      start() {
        for (const node of $$("li", chat)) node.classList.remove("gone");
        list.classList.remove("gone");
        const work = $("[data-work]", chat);
        work.innerHTML = "Working for <b data-clock>0s</b>";
        $("[data-first]", chat).hidden = false;
        chat.classList.remove("folded");
        $("[data-sum]", chat).hidden = true;
        $("[data-wait]", chat).hidden = false;
        $("[data-send]", chat).classList.add("running");
        step("notes", "Reading changelog md")();
        step("tests", "Reading booking test ts")();
        step("calendar", "Reading calendar tsx")();
        step("api", "Reading bookings ts")();
        for (const time of $$("time, [data-mins]", chat)) time.textContent = "0s";
        $("[data-age]", row).textContent = "0s";
        spin.toggleAttribute("hidden", false);
        dot.hidden = true;
        again.hidden = true;
        count();
      },
      tick(at, live) {
        if (!live) return;
        for (const node of $$("time, [data-mins], [data-clock]", chat))
          node.textContent = clock(at);
        $("[data-age]", row).textContent = clock(at);
      },
    },
  );
  again.addEventListener("click", run.restart);
  new IntersectionObserver(([entry]) =>
    $(".side").classList.toggle("turning", entry.isIntersecting),
  ).observe($(".side"));
}

function accounts() {
  const page = $("#accounts");
  const row = $('[data-row="accounts"]');
  const composer = $("[data-composer]");
  const bars = [$('[data-account="claude"] [data-bar]'), $('[data-meter="claude"] [data-bar]')];
  const words = [$('[data-account="claude"] [data-left]'), $('[data-meter="claude"] [data-left]')];
  const left = (percent) => () => {
    for (const bar of bars) {
      bar.style.scale = `${percent / 100} 1`;
      bar.classList.toggle("low", percent <= 10);
    }
    for (const word of words) word.textContent = `${percent}% left`;
    if (percent > 0) {
      $("[data-band-title]").textContent = `Claude 5-hour limit ${percent}% left`;
      $("[data-state]", row).textContent = `${percent}% left`;
    } else {
      $("[data-band-title]").textContent = "Claude 5-hour limit reached";
      $("[data-state]", row).textContent = "Limit reached";
    }
  };
  const change = () => {
    run.end();
    composer.classList.add("switched");
    $("[data-second]").hidden = false;
    $('[data-account="claude"]').classList.remove("using");
    $('[data-account="work"]').classList.add("using");
    $("[data-state]", row).textContent = "On Claude work";
    $("[data-state]", row).classList.remove("needs");
    $(".dot", row).classList.remove("needs");
    $("[data-age]", row).textContent = "now";
  };
  const run = demo(
    page,
    [
      [1_600, left(6)],
      [2_800, left(4)],
      [4_000, left(2)],
      [5_400, left(0)],
    ],
    { start: left(8) },
  );
  $("[data-switch]").addEventListener("click", change);
}

// With reduced motion the page keeps the moment it was written in, and the switch still works.
accounts();
if (!still.matches) agents();
