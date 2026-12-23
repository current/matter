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
  status.textContent = again ? "" : `Using ${answer}`;
  submit.textContent = again ? "Submit" : "Ask again";
  submit.disabled = again;
});

/** So does the switch to the account with room. */
const limit = document.querySelector("[data-limit]");
const offer = limit.querySelector("button");
offer.addEventListener("click", () => {
  const switched = limit.classList.toggle("done");
  limit.querySelector("[role=status]").textContent = switched
    ? "Claude work, 88% left"
    : "Claude personal, 6% left until 9:07 PM";
  limit.querySelector("[data-account]").textContent = switched ? "Claude work" : "Claude personal";
  offer.textContent = switched ? "Switch back" : "Send on Claude work";
});

/** The one spinner rests while it is off screen. */
new IntersectionObserver((entries) => {
  for (const { target, isIntersecting } of entries) target.classList.toggle("turn", isIntersecting);
}).observe(document.querySelector("[data-arc]"));
