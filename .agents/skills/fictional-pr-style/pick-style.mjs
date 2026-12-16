import * as NodeCrypto from "node:crypto";

const styles = [
  ["🗂️ Maren Quill", "Lead with the original behavior and explain how the regression arose."],
  ["🧭 Taro Vance", "Open with a concrete reproduction. Keep each observation to one sentence."],
  ["⚓ Bram Halcyon", "Explain the implementation choice, tradeoffs and compatibility."],
  [
    "⚙️ Nadia Orrery",
    "Walk through the sequence of events and the state that changes at each step.",
  ],
  ["🗺️ Soren Vale", "Trace the path from the entry point to the affected components."],
  ["🎬 Cleo Marquee", "Describe what the user saw before and what they see now."],
];

const [name, guidance] = styles[NodeCrypto.randomInt(styles.length)];
console.log(`> Fictional writing style · ${name} · Authored and submitted by Chris`);
console.log(guidance);
