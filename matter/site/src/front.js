/** The install command is a button that copies itself. */
for (const button of document.querySelectorAll(".command")) {
  const word = button.querySelector("span");
  let back;
  button.addEventListener("click", async () => {
    const command = button.querySelector("code");
    try {
      await navigator.clipboard.writeText(command.textContent);
      word.textContent = "Copied";
    } catch {
      // No clipboard here, so select the line for the reader to copy.
      getSelection().selectAllChildren(command);
      word.textContent = "Selected";
    }
    clearTimeout(back);
    back = setTimeout(() => (word.textContent = "Copy"), 1_600);
  });
}

/** Safari shows a press on a button only on a page that listens for touches. */
document.addEventListener("touchstart", () => {}, { passive: true });

/** A phone can't install a Mac app, but its share sheet can hand the page to one. */
for (const button of document.querySelectorAll(".send"))
  button.addEventListener("click", async () => {
    const url = "https://matter.pm/";
    try {
      if (navigator.share) return await navigator.share({ title: "Matter", url });
      await navigator.clipboard.writeText(url);
      button.textContent = "Link copied";
      setTimeout(() => (button.textContent = "Send this page to your Mac"), 1_600);
    } catch {
      // The sheet was closed without sending.
    }
  });

/** The question works. Answered, nothing in it is amber any more. */
const ask = document.querySelector("[data-ask]");
const submit = ask.querySelector("button");
const status = ask.querySelector("[role=status]");
submit.disabled = true;
ask.addEventListener("change", () => (submit.disabled = false));
ask.addEventListener("submit", (event) => {
  event.preventDefault();
  const again = ask.classList.contains("done");
  const answer = ask.querySelector(":checked")?.value;
  if (again) ask.reset();
  ask.classList.toggle("done", !again);
  ask.querySelector("fieldset").disabled = !again;
  status.textContent = again ? "" : answer === "Yes" ? "Making them dark" : "Leaving them light";
  submit.textContent = again ? "Submit" : "Ask again";
  submit.disabled = again;
});

/** The approval works too: the stopped lane swims on. */
const crew = document.querySelector("[data-crew]");
const stopped = crew.querySelector(".needs");
stopped.querySelector("button").addEventListener("click", (event) => {
  stopped.classList.remove("needs");
  stopped.querySelector("span").textContent = "Tagging v2.4";
  event.currentTarget.remove();
  stopped.focus({ preventScroll: true });
});

/** Each piece plays once, when most of it can be seen, and rests in its end state. */
const accounts = document.querySelector("[data-accounts]");
if (!matchMedia("(prefers-reduced-motion: reduce)").matches) {
  const lanes = crew.querySelector(".lanes");
  const [first] = lanes.querySelectorAll("li span");
  accounts.classList.add("before");
  lanes.classList.add("before");
  first.textContent = "Reading routes.ts";
  const seen = new IntersectionObserver(
    (entries) => {
      for (const { target, isIntersecting } of entries) {
        if (!isIntersecting) continue;
        seen.unobserve(target);
        if (target === accounts) target.classList.remove("before");
        target.classList.add("go");
      }
    },
    { threshold: 0.5 },
  );
  seen.observe(accounts);
  seen.observe(lanes);
  crew.addEventListener("transitionend", ({ target, propertyName }) => {
    if (propertyName !== "transform" || !target.matches("li > div")) return;
    const word = target.querySelector("span");
    word.textContent = "Done";
    // The first agent's result comes back to the chat.
    if (word !== first) return;
    lanes.classList.add("back");
    lanes.classList.remove("before");
  });
}
