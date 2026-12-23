// THROWAWAY: the live switcher for the button options. Removed before anything lands.
import "./lab.css";

const KEY = "matter:controls-lab";
const apply = (value: string) => {
  const { dataset } = document.documentElement;
  if (value === "current") delete dataset.controls;
  else dataset.controls = value === "b-cube" ? "b" : value;
  document.documentElement.toggleAttribute("data-cube", value === "b-cube");
};
if (localStorage.getItem(KEY) === "a") localStorage.removeItem(KEY);
apply(localStorage.getItem(KEY) ?? "current");
void import("./ControlsLab").then(({ mountControlsLab }) =>
  mountControlsLab(localStorage.getItem(KEY) ?? "current", (value) => {
    localStorage.setItem(KEY, value);
    apply(value);
  }),
);
