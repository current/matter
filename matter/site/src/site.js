import "./copy.js";
import { startCube } from "./cube.js";

const draft = new URLSearchParams(location.search).get("v");
if (draft === "b" || draft === "c") location.replace(`/assets/drafts/${draft}.html`);
else if (matchMedia("(prefers-reduced-motion: reduce)").matches || !startCube())
  document.documentElement.classList.add("still");
