// THROWAWAY: the live switcher for the button options. Removed before anything lands.
import "./lab.css";

const KEY = "matter:controls-lab";
const apply = (value: string) => {
  const { dataset } = document.documentElement;
  dataset.controls = value === "b-cube" ? "b" : value;
  document.documentElement.toggleAttribute("data-cube", value === "b-cube");
};
const saved = localStorage.getItem(KEY);
const initial = saved === "c" || saved === "b-cube" ? saved : "b";
apply(initial);
void import("./ControlsLab").then(({ mountControlsLab }) =>
  mountControlsLab(initial, (value) => {
    localStorage.setItem(KEY, value);
    apply(value);
  }),
);
