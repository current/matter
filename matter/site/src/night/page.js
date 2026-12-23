import "./copy.js";

const root = document.documentElement;
root.classList.add("js");

/** The clock in the header runs from 11:38 PM to the morning as the page goes by. */
const bar = document.querySelector(".bar");
const clock = document.querySelector("[data-clock]");
const half = document.querySelector("[data-half]");
const hours = [...document.querySelectorAll("[data-time]")];
const light = document.querySelector(".dawn .wrap");
let stops = [];
let day = 0;
const measure = () => {
  const top = (element) => element.getBoundingClientRect().top + scrollY;
  // Each hour holds while its section is on screen, and runs on between two of them.
  stops = hours.flatMap((element, index) => {
    const from = Math.max(0, top(element) - innerHeight * 0.45);
    const to = from + Math.min(element.offsetHeight * 0.7, innerHeight);
    return [from, index ? to : 0].map((y) => [y, +element.dataset.time, +element.dataset.shade]);
  });
  day = top(light.closest("section")) - 60;
};
let queued = false;
const tick = () => {
  queued = false;
  const at = scrollY;
  const next = stops.findIndex(([y]) => y > at);
  let [, minutes, shade] = stops.at(-1);
  if (next > 0) {
    const [y0, t0, s0] = stops[next - 1];
    const [y1, t1, s1] = stops[next];
    const share = (at - y0) / (y1 - y0);
    minutes = t0 + share * (t1 - t0);
    shade = s0 + share * (s1 - s0);
  }
  bar.style.setProperty("--shade", `rgb(${shade} ${shade} ${shade})`);
  const total = (23 * 60 + 40 + Math.round(minutes)) % 1440;
  const hour = Math.floor(total / 60);
  clock.textContent = `${hour % 12 || 12}:${String(total % 60).padStart(2, "0")}`;
  half.textContent = hour < 12 ? "AM" : "PM";
  bar.classList.toggle("on", at > 40);
  bar.classList.toggle("light", at > day);
};
const ask = () => {
  if (!queued) requestAnimationFrame(tick);
  queued = true;
};
new ResizeObserver(() => {
  measure();
  ask();
}).observe(document.body);
addEventListener("scroll", ask, { passive: true });

const still = matchMedia("(prefers-reduced-motion: reduce)");
const once = (element, share, act) => {
  const seen = new IntersectionObserver(
    ([entry]) => {
      if (!entry.isIntersecting) return;
      seen.disconnect();
      act();
    },
    { threshold: share },
  );
  seen.observe(element);
};
for (const element of document.querySelectorAll("[data-show]"))
  once(element, 0.25, () => element.classList.add("in"));

/** 1:15: the job moves to the next account. The button plays it again. */
const crop = document.querySelector("[data-limit]");
const move = crop.querySelector("[data-switch]");
let later;
const setSwitch = (on) => {
  crop.classList.toggle("before", !on);
  move.setAttribute("aria-pressed", String(on));
};
if (!still.matches) {
  setSwitch(false);
  once(crop, 0.6, () => (later = setTimeout(setSwitch, 900, true)));
}
move.addEventListener("click", () => {
  clearTimeout(later);
  setSwitch(crop.classList.contains("before"));
});

/** 7:10: two things to answer. */
const count = document.querySelector("[data-count]");
const waiting = document.querySelectorAll("[data-ask]");
for (const card of waiting)
  for (const button of card.querySelectorAll("[data-answer]"))
    button.addEventListener("click", () => {
      card.classList.add("answered");
      const done = card.querySelector(".done");
      done.textContent = button.dataset.answer;
      done.hidden = false;
      card.querySelector(".rest-of")?.remove();
      const left = [...waiting].filter((one) => !one.classList.contains("answered")).length;
      count.textContent = left ? "One thing needs\u00a0you." : "Nothing needs\u00a0you.";
      const note = count.nextElementSibling;
      if (!left) note.textContent = note.dataset.after;
    });

/** Loops rest while they are off screen. */
const loops = new IntersectionObserver((entries) => {
  for (const { target, isIntersecting } of entries)
    target.classList.toggle("rest", !isIntersecting);
});
for (const spinner of document.querySelectorAll(".spin")) loops.observe(spinner);
