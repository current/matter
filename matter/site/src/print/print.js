import "../copy.js";
import { openPress } from "./press.js";

const still = matchMedia("(prefers-reduced-motion: reduce)");
const $ = (selector, from = document) => from.querySelector(selector);
const $$ = (selector, from = document) => [...from.querySelectorAll(selector)];
const make = (tag, props = {}, ...children) => {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
};
const prints = openPress();
// On narrow screens these two sit under their words and fade up into them.
for (const print of [prints.crew, prints.night])
  if (print) print.moved = () => (print.values.fade = innerWidth > 1100 ? [0, 0] : [0.3, 0]);

/** Runs `tick` every `every` ms, only while `node` is on screen, the tab shows and motion is on. */
function whileSeen(node, every, tick) {
  let seen = false;
  new IntersectionObserver(([entry]) => (seen = entry.isIntersecting), { threshold: 0.25 }).observe(
    node,
  );
  setInterval(() => seen && !document.hidden && !still.matches && tick(), every);
}
const logo = (name) => {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("class", "logo");
  const use = document.createElementNS("http://www.w3.org/2000/svg", "use");
  use.setAttribute("href", `#${name}`);
  svg.append(use);
  return svg;
};

// The pool. Swimmers keep swimming; the one with the amber cap asks, and goes back into the print.
{
  const pool = $(".pool");
  const ask = $(".ask");
  const asking = $(".asks");
  const { lanes } = prints;
  if (lanes) {
    const pace = [0, 0.0062, 0.0081, 0.0055, 0, 0.0074, 0.0049, 0.0067, 0.0058];
    lanes.step = (seconds) => {
      for (let lane = 1; lane < 9; lane++) lanes.drift[lane] += pace[lane] * seconds;
      const wanted = ask.classList.contains("away") ? 0 : 1;
      lanes.values.amber += (wanted - lanes.values.amber) * 0.16;
    };
    // The card hangs from the cap, wherever the crop puts it, and stays inside the page.
    lanes.moved = () => {
      if (!lanes.images.length) return;
      const [x, y, w, h] = lanes.crop();
      const [width] = lanes.box;
      const cap = ((0.7864 - x) / w) * width;
      const card = $(".card").offsetWidth;
      const edge = width < 720 ? 20 : Math.max(32, width / 2 - 808);
      const left = Math.max(edge - cap, Math.min(-36, width - edge - card - cap));
      pool.style.setProperty("--x", `${cap}px`);
      pool.style.setProperty("--y", `${((0.469 - y) / h) * 100}%`);
      pool.style.setProperty("--card", `${left}px`);
    };
  }
  const asks = [
    null,
    {
      logo: "codex",
      agent: "Codex",
      title: "Deploy the new cache",
      kind: "Approval",
      q: "Run this on staging?",
      code: "scripts/deploy.sh staging",
      picks: [["Decline"], ["Approve"]],
    },
    {
      logo: "cursor",
      agent: "Cursor",
      title: "Avatar crop presets",
      kind: "Question",
      q: "Which crop comes first?",
      picks: [
        ["Square", "What most of the app already uses."],
        ["Circle", "What people see in chats."],
        ["Portrait", "New, and only on profiles."],
      ],
    },
  ];
  const first = $(".card").cloneNode(true);
  const after = { Decline: "Looking for another way", Approve: "Deploying to staging" };
  let turn = 0;
  const show = (item) => {
    const card = $(".card");
    if (!item) card.replaceChildren(...first.cloneNode(true).childNodes);
    else {
      const picks = make("div", { className: item.code ? "picks two" : "picks" });
      for (const [index, [name, about]] of item.picks.entries()) {
        const button = make("button", { type: "button" });
        if (about) button.append(make("kbd", { textContent: "ABC"[index] }));
        button.append(make("span", {}, make("b", { textContent: name }), about ?? ""));
        picks.append(button);
      }
      card.replaceChildren(
        make(
          "p",
          { className: "from" },
          logo(item.logo),
          make("b", { textContent: item.title }),
          make("span", { textContent: item.kind }),
        ),
        make("p", { className: "q", textContent: item.q }),
        ...(item.code ? [make("code", { textContent: item.code })] : []),
        picks,
      );
    }
    asking.firstElementChild.textContent = item?.agent ?? "Claude Code";
    asking.lastElementChild.textContent = "Needs you";
    asking.classList.add("asks");
    ask.classList.remove("away");
  };
  // The print comes up first; then one dot turns amber and the question grows out of it.
  if (!still.matches) {
    ask.classList.add("away", "early");
    setTimeout(() => ask.classList.remove("away", "early"), 1_400);
  }
  ask.addEventListener("click", (event) => {
    const button = event.target.closest("button");
    if (!button || ask.classList.contains("away") || $(".on", ask)) return;
    button.classList.add("on");
    const name = $("b", button).textContent;
    setTimeout(() => {
      ask.classList.add("away");
      asking.classList.remove("asks");
      asking.lastElementChild.textContent = after[name] ?? `Going with ${name}`;
      turn = (turn + 1) % asks.length;
      setTimeout(() => show(asks[turn]), 5_200);
    }, 420);
  });

  const steps = {
    1: ["Reading the changelog", "Sorting 41 commits", "Writing the notes"],
    2: ["Running tests", "2 failed, looking", "Running tests"],
    3: ["Editing crop.tsx", "Editing crop.css", "Checking the preview"],
    5: ["Searching the code", "Reading routes.ts", "Searching the code"],
    6: ["Writing the migration", "Trying it on a copy", "Writing the migration"],
    7: ["Checking types", "Fixing 3 errors", "Checking types"],
    8: ["Opening a pull request", "Waiting for checks", "Answering a review"],
  };
  let beat = 0;
  whileSeen(pool, 1_300, () => {
    const lane = [2, 5, 1, 7, 3, 6, 8][beat % 7];
    const round = Math.floor(beat++ / 7) + 1;
    $(`.l${lane} span`).textContent = steps[lane][round % 3];
  });
}

// The queue: whichever chat needs you moves to the top, and leaves it once you've answered.
{
  const queue = $(".queue");
  const needs = {
    "Deploy the new cache": "scripts/deploy.sh staging",
    "Review the 2.4 release": "gh pr merge 412",
    "Fix the flaky upload test": "git push origin fix/upload",
    "Avatar crop presets": "pnpm add sharp",
    "Move search to the new index": "pnpm db:migrate",
  };
  // Each chat has its bird on the wire, and the one that asks is the amber one.
  const birds = [
    0.0803, 0.1702, 0.2573, 0.3385, 0.4217, 0.5019, 0.5832, 0.6722, 0.7573, 0.8385, 0.9236,
  ];
  const perch = { Deploy: 7, Review: 3, Fix: 5, Avatar: 9, Move: 1 };
  const land = (row) => {
    const bird = birds[perch[$("b", row).textContent.split(" ")[0]]];
    $(".thread").classList.remove("cut");
    if (!prints.birds) return;
    perched = bird;
    prints.birds.values.amber = 0;
    prints.birds.values.tint = [bird, 0.038, 1];
    // Where the wire is wider than the screen, the picture moves along it to the bird.
    const [, , span] = prints.birds.crop();
    const from = prints.birds.focus[0];
    const to = span < 0.99 ? Math.min(1, Math.max(0, (bird - span / 2) / (1 - span))) : from;
    const start = performance.now();
    const pan = (now) => {
      const part = still.matches ? 1 : Math.min(1, (now - start) / 520);
      prints.birds.focus[0] = from + (to - from) * (1 - (1 - part) ** 3);
      prints.birds.paint();
      hang();
      if (part < 1) requestAnimationFrame(pan);
    };
    requestAnimationFrame(pan);
  };
  let perched = birds[7];
  const hang = () => {
    const [x, , span] = prints.birds.crop();
    $(".thread").style.setProperty("--bird", `${((perched - x) / span) * prints.birds.box[0]}px`);
  };
  if (prints.birds) prints.birds.moved = () => prints.birds.images.length && hang();
  const glide = (change) => {
    const before = new Map($$("li", queue).map((row) => [row, row.getBoundingClientRect().top]));
    change();
    if (still.matches) return;
    for (const [row, top] of before) {
      const by = top - row.getBoundingClientRect().top;
      if (Math.abs(by) < 1) continue;
      row.animate([{ transform: `translateY(${by}px)` }, { transform: "none" }], {
        duration: 520,
        easing: "cubic-bezier(0.22, 1, 0.36, 1)",
      });
    }
  };
  const raise = () => {
    const rows = $$("li", queue);
    // Never the one that was just answered, which is last.
    const row = rows[1 + Math.floor(Math.random() * 3)];
    const step = $(".step", row);
    glide(() => {
      step.dataset.was = step.textContent;
      step.textContent = needs[$("b", row).textContent];
      const acts = make("span", { className: "acts" });
      acts.append(
        make("button", { type: "button", textContent: "Decline" }),
        make("button", { type: "button", className: "yes", textContent: "Approve" }),
      );
      step.after(acts);
      row.classList.add("needs");
      queue.prepend(row);
    });
    land(row);
  };
  queue.addEventListener("click", (event) => {
    const button = event.target.closest("button");
    if (!button) return;
    const row = button.closest("li");
    glide(() => {
      const step = $(".step", row);
      const yes = button.classList.contains("yes");
      step.textContent = yes ? `Running ${step.textContent}` : "Looking for another way";
      $(".acts", row).remove();
      row.classList.remove("needs");
      queue.append(row);
    });
    $(".thread").classList.add("cut");
    if (prints.birds) {
      prints.birds.values.amber = 0;
      prints.birds.values.tint = [0, 0, 0];
      prints.birds.paint();
    }
    setTimeout(raise, 2_600);
  });
}

// Usage: one account runs down to nothing and the next takes over.
{
  const rows = $$(".meters li");
  const dots = 34;
  for (const row of rows) $("i", row).append(...Array.from({ length: dots }, () => make("u")));
  const left = rows.map((row) => Number(row.dataset.left));
  let on = 0;
  let wait = 0;
  const figure = $(".fig span");
  const draw = () => {
    for (const [index, row] of rows.entries()) {
      const full = Math.ceil((left[index] / 100) * dots);
      for (const [spot, dot] of $$("u", row).entries()) dot.classList.toggle("full", spot < full);
      row.classList.toggle("on", index === on);
      row.classList.toggle("out", left[index] === 0);
      row.lastElementChild.textContent = left[index] ? `${left[index]}% left` : "Resets 3:00 PM";
    }
    figure.textContent = String(left[on]).padStart(2, "0");
  };
  draw();
  whileSeen($(".usage"), 700, () => {
    if (wait-- > 0) return;
    if (left[on] > 0 && !(on === 1 && left[on] <= 58)) left[on] -= 1;
    else if (on === 0) {
      on = 1;
      wait = 1;
    } else {
      on = 0;
      left[0] = 8;
      left[1] = 72;
      wait = 2;
    }
    draw();
  });
}

// The notch.
{
  const island = $(".island");
  const said = $(".room p span");
  const row = $(".room div");
  const open = (yes) => island.classList.toggle("shut", !yes);
  $(".mac").addEventListener("pointerenter", () => open(true));
  row.addEventListener("click", (event) => {
    if (!event.target.closest("button")) return;
    said.textContent = event.target.closest(".yes") ? "Allowed" : "Denied";
    setTimeout(() => open(false), 500);
    setTimeout(() => (said.textContent = "Needs you"), 1_200);
  });
  let count = 0;
  whileSeen($(".mac"), 1_000, () => {
    if ($(".mac").matches(":hover, :focus-within")) return;
    count += 1;
    if (count % 7 === 5) open(false);
    if (count % 7 === 0) open(true);
  });
}

// Voice: a wave of halftone dots, and the words as they are heard.
{
  const canvas = $(".wave");
  const pen = canvas.getContext("2d");
  const heard = $(".heard");
  const words = "“What’s blocking the release?”".split(" ");
  heard.textContent = words.join(" ");
  const draw = (time) => {
    const scale = Math.min(devicePixelRatio || 1, 2);
    const { width, height } = canvas.getBoundingClientRect();
    if (!width) return;
    canvas.width = width * scale;
    canvas.height = height * scale;
    pen.scale(scale, scale);
    pen.fillStyle = "#0a0a0a";
    const pitch = 6;
    const talk = 0.75 + 0.25 * Math.sin(time * 1.7) * Math.sin(time * 0.61 + 1);
    pen.beginPath();
    for (let x = pitch / 2, column = 0; x < width; x += pitch / 2, column++) {
      const u = (x / width) * 2 - 1;
      const reach =
        height *
        0.6 *
        (1 - u * u) ** 1.2 *
        talk *
        Math.abs(0.55 * Math.sin(x * 0.021 + time * 2.3) + 0.45 * Math.sin(x * 0.053 - time * 3.1));
      for (let y = pitch / 2 + (column % 2) * (pitch / 2); y < height; y += pitch) {
        const off = Math.abs(y - height / 2);
        const tone = Math.max(0, 1 - off / (reach + 5));
        const size = 3.1 * Math.sqrt(tone) + (off < 3 ? 0.6 : 0);
        if (size < 0.35) continue;
        pen.moveTo(x + size, y);
        pen.arc(x, y, size, 0, 6.3);
      }
    }
    pen.fill();
  };
  draw(1.4);
  new ResizeObserver(() => draw(1.4)).observe(canvas);
  let time = 1.4;
  let count = 0;
  whileSeen(canvas, 42, () => {
    time += 0.042;
    draw(time);
    if (count++ % 8 === 0) {
      const said = Math.min(Math.floor(count / 8) % 18, words.length);
      heard.textContent = words.slice(0, Math.max(1, said)).join(" ");
    }
  });
}

// The plan: approved, its steps tick off one by one.
{
  const plan = $(".plan");
  const button = $("button", plan);
  button.addEventListener("click", () => {
    const steps = $$("li", plan);
    const done = $$(".done", plan).length;
    for (const step of steps) step.classList.remove("done");
    if (done === steps.length) {
      button.textContent = "Approve plan";
      return;
    }
    button.textContent = "Working";
    for (const [index, step] of steps.entries())
      setTimeout(
        () => {
          step.classList.add("done");
          if (index === steps.length - 1) button.textContent = "Start over";
        },
        500 + index * 700,
      );
  });
}

// The crew's steps.
{
  const steps = [
    ["Reading changelog.md", "Sorting 41 commits", "Writing the notes"],
    ["pnpm test --reporter", "Timing 212 tests", "Reading upload.test.ts"],
    ["Checking keyboard support", "Editing calendar.tsx", "Running tests"],
    ["Searching the code", "Reading routes.ts", "Writing what it found"],
  ];
  const rows = $$(".hands .step");
  let beat = 0;
  whileSeen($(".hands"), 1_100, () => {
    beat += 1;
    rows[beat % 4].textContent = steps[beat % 4][Math.floor(beat / 4 + 1) % 3];
  });
}

// The night: drag through it, or watch it pass.
{
  const range = $(".hours input");
  const clock = $(".clock");
  const note = $(".note");
  let answered = false;
  const set = () => {
    const minutes = Number(range.value);
    const at = `${String(Math.floor(minutes / 60) % 24).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
    clock.textContent = at;
    range.setAttribute("aria-valuetext", at);
    for (const item of $$(".log li"))
      item.classList.toggle("later", Number(item.dataset.at) > minutes);
    note.classList.toggle("away", answered || minutes < 1850);
    if (!prints.night) return;
    const dawn = Math.min(1, Math.max(0, (minutes - 1680) / 170));
    prints.night.values.mixed = dawn * dawn * (3 - 2 * dawn);
    if (prints.night.shown > 0) prints.night.go();
  };
  let held = false;
  range.addEventListener("input", () => {
    held = true;
    answered = false;
    set();
  });
  note.addEventListener("click", (event) => {
    if (!event.target.closest("button")) return;
    answered = true;
    set();
  });
  if (!still.matches) range.value = 1320;
  else range.value = 1860;
  set();
  whileSeen($(".night"), 60, () => {
    if (held || Number(range.value) >= 1860) return;
    range.value = Number(range.value) + 6;
    set();
  });
}

// The loupe: the same picture, printed under it and sharp in it.
{
  const proof = $(".proof");
  const glass = $(".glass");
  const image = $("img", glass);
  let at = null;
  const place = () => {
    const { width, height } = proof.getBoundingClientRect();
    const size = glass.offsetWidth;
    const [x, y] = at ?? [width * 0.44, height * 0.6];
    // The print covers the frame from its foot; the glass shows it a third larger.
    const shown = Math.max(width, height);
    const zoom = 1.3;
    const top = height - shown;
    glass.style.setProperty("--gx", `${x - size / 2}px`);
    glass.style.setProperty("--gy", `${y - size / 2}px`);
    image.style.setProperty("--iw", `${shown * zoom}px`);
    image.style.setProperty("--ix", `${size / 2 - x * zoom}px`);
    image.style.setProperty("--iy", `${size / 2 - (y - top) * zoom}px`);
  };
  new ResizeObserver(place).observe(proof);
  const follow = (event) => {
    const box = proof.getBoundingClientRect();
    at = [event.clientX - box.left, event.clientY - box.top];
    place();
  };
  proof.addEventListener("pointermove", follow);
  proof.addEventListener("pointerdown", follow);
}
