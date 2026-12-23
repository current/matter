import "../copy.js";

/** The question on the wire works. Answered, nothing on the page waits any more. */
const form = document.querySelector("[data-ask]");
const lane = document.querySelector("[data-lane]");
const waiting = document.querySelector("[data-waiting]");
const button = form.querySelector("button");
const hint = form.querySelector("footer .caption");
const title = form.querySelector("header");
const before = {
  hint: hint.textContent,
  step: lane.querySelector("[data-step]").textContent,
};

function show(answer) {
  const done = answer !== undefined;
  form.classList.toggle("done", done);
  lane.classList.toggle("needs", !done);
  waiting.hidden = done;
  form.querySelector("fieldset").disabled = done;
  title.querySelector("i").className = done ? "arc" : "lamp";
  lane.querySelector("small i").className = done ? "arc" : "lamp";
  lane.querySelector("[data-state]").textContent = done ? "1m" : "Needs you";
  lane.querySelector("[data-step]").textContent = done ? `Using ${answer}` : before.step;
  lane.querySelector(".push").hidden = done;
  hint.textContent = done ? `${answer} it is. Nothing needs you.` : before.hint;
  button.textContent = done ? "Ask again" : "Submit";
  button.disabled = !done && !form.querySelector(":checked");
}

button.disabled = true;
hint.setAttribute("aria-live", "polite");
form.addEventListener("change", () => (button.disabled = false));
form.addEventListener("submit", (event) => {
  event.preventDefault();
  if (form.classList.contains("done")) {
    form.reset();
    show();
  } else show(form.querySelector(":checked").value);
});

/** The small spinners rest while they are off screen. */
const seen = new IntersectionObserver((entries) => {
  for (const { target, isIntersecting } of entries)
    target.classList.toggle("rest", !isIntersecting);
});
for (const list of document.querySelectorAll(".lanes, .ask")) seen.observe(list);

/** Each line is drawn once, from the amber thing to what it asks, as it comes into view. */
if (!matchMedia("(prefers-reduced-motion: reduce)").matches) {
  const lines = new Map([
    [form, ["::before", "scaleY(0)", "50% 0"]],
    [document.querySelector(".limit"), ["::before", "scaleY(0)", "50% 0"]],
    [document.querySelector(".oars .needs"), ["::before", "scaleY(0)", "50% 0"]],
    [document.querySelector(".note"), ["::after", "scaleX(0)", "100% 50%"]],
    [document.querySelector(".device"), ["::after", "scaleX(0)", "100% 50%"]],
  ]);
  const drawn = new IntersectionObserver(
    (entries) => {
      for (const { target, isIntersecting } of entries) {
        if (!isIntersecting) continue;
        drawn.unobserve(target);
        const [pseudoElement, transform, transformOrigin] = lines.get(target);
        target.animate(
          [
            { transform, transformOrigin },
            { transform: "none", transformOrigin },
          ],
          { pseudoElement, duration: 620, easing: "cubic-bezier(0.3, 0, 0.1, 1)" },
        );
      }
    },
    { rootMargin: "0px 0px -30% 0px" },
  );
  for (const line of lines.keys()) drawn.observe(line);
}
