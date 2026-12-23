import "../copy.js";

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
  accounts.classList.add("before");
  const seen = new IntersectionObserver(
    (entries) => {
      for (const { target, isIntersecting } of entries) {
        if (!isIntersecting) continue;
        seen.unobserve(target);
        target.classList.remove("before");
        target.classList.add("go");
      }
    },
    { threshold: 0.7 },
  );
  seen.observe(accounts);
  seen.observe(crew.querySelector(".lanes"));
  crew.addEventListener("transitionend", ({ target, propertyName }) => {
    if (propertyName === "transform" && target.matches("li > div"))
      target.querySelector("span").textContent = "Done";
  });
}
