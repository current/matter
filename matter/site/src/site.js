import "./copy.js";
import { startCube } from "./cube.js";

if (matchMedia("(prefers-reduced-motion: reduce)").matches || !startCube())
  document.documentElement.classList.add("still");
