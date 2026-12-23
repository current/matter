// THROWAWAY: the live switcher for the button options. Removed before anything lands.
import "./lab.css";

const KEY = "matter:controls-lab";
const apply = (value: string) => {
  if (value === "current") delete document.documentElement.dataset.controls;
  else document.documentElement.dataset.controls = value;
};
apply(localStorage.getItem(KEY) ?? "current");
void import("./ControlsLab").then(({ mountControlsLab }) =>
  mountControlsLab(document.documentElement.dataset.controls ?? "current", (value) => {
    localStorage.setItem(KEY, value);
    apply(value);
  }),
);
