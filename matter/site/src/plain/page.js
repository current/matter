// /?v=… opens the other front pages from here when this one is at /.
const wanted = new URLSearchParams(location.search).get("v");
if (location.protocol !== "file:" && location.pathname === "/" && /^[abc]$/.test(wanted ?? ""))
  location.replace(`/drafts/${wanted}`);

const still = matchMedia("(prefers-reduced-motion: reduce)");
const GLIDE = "cubic-bezier(0.32, 0.72, 0, 1)";
const wait = (time) => new Promise((done) => setTimeout(done, time));
const find = (selector, from = document) => from.querySelector(selector);

/** Puts words into an element, with the parts between backticks set as code. */
function write(element, words) {
  const parts = words.split("`").map((part, index) => {
    if (index % 2 === 0) return part;
    const code = document.createElement("code");
    code.textContent = part;
    return code;
  });
  element.replaceChildren(...parts);
}

/** Swaps an element's words with a short fade. A later call replaces one still under way. */
async function change(element, words) {
  if (still.matches) return write(element, words);
  const turn = (element.turn = (element.turn ?? 0) + 1);
  const out = element.animate({ opacity: 0 }, { duration: 110, fill: "forwards", easing: "ease" });
  await out.finished.catch(() => {});
  if (turn !== element.turn) return;
  write(element, words);
  out.cancel();
  element.animate(
    { opacity: [0, 1], transform: ["translateY(3px)", "none"] },
    { duration: 220, easing: "ease-out" },
  );
}

/** Runs a change of layout, then glides each element from where it was on screen. */
function glide(elements, apply) {
  const before = elements.map((element) => element.getBoundingClientRect().top);
  apply();
  if (still.matches) return;
  for (const [index, element] of elements.entries()) {
    for (const running of element.getAnimations()) if (running.id === "glide") running.cancel();
    const moved = before[index] - element.getBoundingClientRect().top;
    if (moved)
      element.animate(
        { transform: [`translateY(${moved}px)`, "none"] },
        { id: "glide", duration: 480, easing: GLIDE },
      );
  }
}

const fadeIn = (element) =>
  still.matches || element.animate({ opacity: [0, 1] }, { duration: 240, easing: "ease-out" });

/** Calls `step` every `time` ms, only while the element is on a visible page. */
function whileSeen(element, time, step) {
  let timer;
  new IntersectionObserver(
    ([entry]) => {
      clearInterval(timer);
      if (entry.isIntersecting && !still.matches)
        timer = setInterval(() => document.hidden || step(), time);
    },
    { threshold: 0.3 },
  ).observe(element);
}

for (const button of document.querySelectorAll("[data-copy]")) {
  const word = find(".word", button);
  const command = find("code", button);
  let back;
  button.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(command.textContent);
      button.classList.add("copied");
      word.textContent = "Copied";
    } catch {
      getSelection().selectAllChildren(command);
      word.textContent = "Selected";
    }
    clearTimeout(back);
    back = setTimeout(() => {
      button.classList.remove("copied");
      word.textContent = "Copy";
    }, 1_800);
  });
}

/** The first screen: one step at a time, until one of them asks. */
{
  const list = find("[data-work]");
  const rows = [...list.children];
  const steps = [
    ["Writing `session.ts`", "Running the sign-in tests", "Checking old cookies still work"],
    ["Calling `/bookings` with no date", "Writing the missing test", "Reading `routes.ts`"],
    ["Timing each file", "Splitting `upload.test.ts`", "Running `pnpm test`"],
    ["Sorting fixes from features", "Writing `CHANGELOG.md`", "Reading merged pull requests"],
    ["Loading the editor on demand", "Building again", "Comparing chunk sizes"],
    ["Checking the week view", "Taking a screenshot", "Editing `week.css`"],
    ["Fixing links to old pages", "Moving 12 images", "Writing `guides.md`"],
  ];
  const asks = [
    [2, "Skip the two flaky tests for now?", ["Skip them", "Fix them"]],
    [4, "Drop support for old browsers?", ["Drop it", "Keep it"]],
    [0, "Keep sessions in Postgres or Redis?", ["Postgres", "Redis"]],
  ];
  const order = [3, 1, 5, 2, 6, 4, 0];
  const place = rows.map(() => 0);
  const ends = rows.map((row) => find("p.end", row));
  ends[0] = document.createElement("p");
  ends[0].className = "end";
  ends[0].innerHTML = "<span>ledger</span><time>2m</time>";
  const project = ends.map((end) => find("span", end).textContent);
  const now = (row) => find(".now span", rows[row]);
  let turn = 0;
  let quiet = 0;
  let waited = 0;

  const advance = (row) => {
    rows[row].style.setProperty("--turn", ++place[row]);
    change(now(row), steps[row][(place[row] - 1) % steps[row].length]);
  };
  const answer = (row, said) => {
    const focused = rows[row].contains(document.activeElement);
    rows[row].classList.replace("asks", "answered");
    find("span", ends[row]).textContent = `You said ${said}`;
    find(".end", rows[row]).replaceWith(ends[row]);
    fadeIn(ends[row]);
    advance(row);
    quiet = waited = 0;
    if (focused) {
      now(row).tabIndex = -1;
      now(row).focus({ preventScroll: true });
    }
  };
  const listen = (row) => {
    for (const button of rows[row].querySelectorAll("button"))
      button.addEventListener("click", () => answer(row, button.textContent));
  };
  const ask = () => {
    const [row, question, answers] = asks[0];
    asks.push(asks.shift());
    glide(rows, () => {
      const last = find(".answered", list);
      if (last) {
        last.classList.remove("answered");
        find("span", ends[rows.indexOf(last)]).textContent = project[rows.indexOf(last)];
      }
      list.prepend(rows[row]);
      rows[row].classList.add("asks");
      const choices = document.createElement("div");
      choices.className = "end";
      for (const words of answers) {
        const button = document.createElement("button");
        button.className = "button";
        button.type = "button";
        button.textContent = words;
        choices.append(button);
      }
      find(".end", rows[row]).replaceWith(choices);
      fadeIn(choices);
    });
    change(now(row), question);
    listen(row);
  };

  listen(0);
  whileSeen(list, 2_200, () => {
    const asking = Boolean(find(".asks", list));
    // Never move a row from under the pointer.
    if (!asking && ++quiet > 4 && !list.matches(":hover")) return ask();
    // With a question open the others take a few more steps, then the list rests.
    if (asking && ++waited > 7) return;
    let row = order[turn++ % order.length];
    if (rows[row].matches(".asks")) row = order[turn++ % order.length];
    advance(row);
  });
}

/** A question answered in place. */
{
  const inbox = find("[data-inbox]");
  const question = find(".question", inbox);
  const clear = find(".clear", inbox);
  const back = find(".back", inbox);
  const again = find("button", clear);
  const show = (answered) => {
    inbox.classList.toggle("answered", answered);
    question.hidden = answered;
    clear.hidden = back.hidden = !answered;
    for (const element of answered ? [clear, back] : [question]) fadeIn(element);
  };
  for (const option of question.querySelectorAll("button"))
    option.addEventListener("click", async (event) => {
      if (find(".picked", question)) return;
      option.classList.add("picked");
      find("[data-said]", back).textContent = `You said: ${option.dataset.say}`;
      await wait(still.matches ? 0 : 320);
      option.classList.remove("picked");
      show(true);
      if (event.detail === 0) again.focus({ preventScroll: true });
    });
  again.addEventListener("click", (event) => {
    show(false);
    if (event.detail === 0) find("button", question).focus({ preventScroll: true });
  });
}

/** Three subagents finish, one after another, and then the lead does. */
{
  const crew = find("[data-crew]");
  const helpers = [...crew.querySelectorAll("li")];
  const lead = find("[data-lead]", crew);
  const words = ["Waiting for 2", "Waiting for 1", lead.dataset.done];
  const finish = () => {
    const index = helpers.findIndex((helper) => !helper.classList.contains("done"));
    if (index < 0) return;
    helpers[index].classList.add("done");
    fadeIn(find(".state", helpers[index]));
    change(lead, words[index]);
  };
  whileSeen(crew, 1_500, finish);
}

/** Work moves to the account with usage left. */
{
  const limit = find("[data-limit]");
  const button = find("button", limit);
  const band = find("[data-band]", limit);
  const job = find("[data-job]", limit);
  const off = band.textContent;
  const parts = [...limit.querySelectorAll(".account"), job];
  button.addEventListener("click", () => {
    const on = button.getAttribute("aria-pressed") === "false";
    button.setAttribute("aria-pressed", on);
    limit.classList.toggle("on", on);
    job.style.setProperty("--turn", on ? 2 : 0);
    change(find("[data-job-state]", job), on ? "Running" : "Stopped");
    change(band, on ? band.dataset.on : off);
    glide(parts, () => (on ? limit.append(job) : parts[0].after(job)));
  });
}

/** The phone. */
{
  const card = find("[data-approve]");
  const words = find("p", card);
  const choices = find("div", card);
  for (const button of choices.children)
    button.addEventListener("click", () => {
      const sent = document.createElement("p");
      sent.className = "sent";
      sent.tabIndex = -1;
      sent.textContent = button.dataset.then;
      choices.replaceWith(sent);
      fadeIn(sent);
      sent.focus({ preventScroll: true });
      change(words, button.dataset.say);
    });
}
