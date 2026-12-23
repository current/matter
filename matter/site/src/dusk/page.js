import "./copy.js";

document.documentElement.classList.add("js");
const still = matchMedia("(prefers-reduced-motion: reduce)");

/** Runs once, when most of the element is on screen. */
const seen = (element, act) => {
  const watch = new IntersectionObserver(
    ([entry]) => {
      if (!entry.isIntersecting) return;
      watch.disconnect();
      act();
    },
    { threshold: 0.7 },
  );
  watch.observe(element);
};

const ask = document.querySelector("[data-ask]");
const options = [...ask.querySelectorAll(".question button")];
for (const option of options)
  option.addEventListener("click", () => {
    if (ask.classList.contains("answered")) return;
    ask.classList.add("answered");
    option.classList.add("picked");
    for (const other of options) other.setAttribute("aria-disabled", "true");
    ask.querySelector("[data-state]").textContent = "Working";
  });

/** The four subagents finish one after another, then the agent that asked them. */
const tree = document.querySelector("[data-tree]");
if (!still.matches)
  seen(tree, () => {
    const rows = [...tree.querySelectorAll("li .state")];
    [1, 0, 3, 2].forEach((row, index) =>
      setTimeout(
        () => {
          rows[row].textContent = "Done";
          rows[row].classList.add("done");
          if (index === 3) tree.querySelector("[data-lead]").textContent = "Summing up";
        },
        1_200 * (index + 1),
      ),
    );
  });

/** The job waits on the empty account until the reader, or a moment's reading, lets it go. */
const limit = document.querySelector("[data-limit]");
if (!still.matches) {
  limit.classList.add("waiting");
  const go = () => limit.classList.remove("waiting");
  let later;
  seen(limit, () => (later = setTimeout(go, 2_600)));
  limit.querySelector("[data-switch]").addEventListener("click", () => {
    clearTimeout(later);
    go();
  });
}

const phone = document.querySelector("[data-approve]");
for (const button of phone.querySelectorAll("button"))
  button.addEventListener("click", () => {
    phone.classList.add("answered");
    phone.querySelector(".done").textContent = button.classList.contains("main")
      ? "Approved. It’s deploying."
      : "Declined. The agent will ask what you want instead.";
  });
