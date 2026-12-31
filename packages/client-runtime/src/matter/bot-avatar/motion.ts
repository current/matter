import type { MatterBotActivity } from "@t3tools/contracts/matterNativeBots";
import type { MatterAiStatusPhase } from "../aiStatus.ts";
export const avatarStates = [
  "idle",
  "listening",
  "thinking",
  "streaming",
  "searching",
  "reading",
  "working",
  "coding",
  "running",
  "computing",
  "controlling",
  "waiting",
  "blocked",
  "finished",
  "failed",
  "sleeping",
  "waking",
  "happy",
  "excited",
  "laughing",
  "proud",
  "curious",
  "playful",
  "shy",
  "surprised",
  "suspicious",
  "angry",
  "confused",
  "sad",
  "drowsy",
  "bored",
  "scared",
  "celebrate",
  "approving",
  "orbit",
  "radar",
  "progress",
  "spawning",
  "loading",
  "dictating",
  "sending",
  "receiving",
  "uploading",
  "writing",
  "alerting",
  "bouncing",
  "powering-down",
  "humming",
  "notifying",
  "dragging",
  "logo",
  "showcase",
  "turntable",
] as const;
export type MatterBotAvatarState = (typeof avatarStates)[number];
const verbs = {
  thinking: "thinking",
  searching: "searching",
  browsing: "reading",
  reading: "reading",
  connecting: "orbit",
  writing: "writing",
  coding: "coding",
  generating: "progress",
  "running-commands": "running",
  "on-its-computer": "computing",
  "on-your-computer": "controlling",
  messaging: "sending",
  sending: "sending",
  waiting: "waiting",
  working: "working",
} as const;
const tools: readonly [RegExp, keyof typeof verbs][] = [
  [/reason|think/, "thinking"],
  [/web.fetch|browser|navigate|open.url/, "browsing"],
  [/search|weather|places|web.query|grep|glob/, "searching"],
  [/read|review|cat.file/, "reading"],
  [/imagegen|image.gen|video.gen|generat.*(video|image)/, "generating"],
  [/edit|patch|write|draft/, "writing"],
  [/cod(e|ing).(agent|gen)/, "coding"],
  [/shell|terminal|exec.command|bash|run.command/, "running-commands"],
  [/local.host|file.transfer|your.computer/, "on-your-computer"],
  [/computer|screenshot|sandbox/, "on-its-computer"],
  [/messag|delegat|spawn.agent|create.thread|create.agent|send/, "sending"],
  [/wait|approval|user.input|form/, "waiting"],
  [/mcp|oauth|plugin|connect/, "connecting"],
];
function toolVerb(tool: string) {
  const name = tool.toLowerCase().replaceAll("_", "-");
  if (Object.hasOwn(verbs, name)) return name as keyof typeof verbs;
  return tools.find(([pattern]) => pattern.test(name))?.[1] ?? "working";
}
export interface AvatarLive {
  isAsleep?: boolean;
  running?: boolean;
  streaming?: boolean;
  tool?: string;
  awaitingUserResponse?: unknown;
  blockedAtMs?: number;
  settledAtMs?: number;
  outcome?: "success" | "error" | "cancelled";
}
export function liveAvatarState(live: AvatarLive, now: number): MatterBotAvatarState {
  if (live.isAsleep) return "sleeping";
  if (live.running) return live.streaming ? "streaming" : verbs[toolVerb(live.tool ?? "")];
  if (live.awaitingUserResponse != null)
    return now - (live.blockedAtMs ?? now) >= 120000 ? "drowsy" : "blocked";
  if (live.settledAtMs != null && now >= live.settledAtMs && now - live.settledAtMs < 8000)
    return live.outcome === "success" ? "finished" : live.outcome === "error" ? "failed" : "idle";
  return "idle";
}
/** The face a bot wears during a live turn, wherever that turn is drawn. */
export function matterBotLiveFace(phase: MatterAiStatusPhase): MatterBotAvatarState {
  return matterBotAvatarState(phase === "input" ? "needs-you" : "working", phase);
}
export function matterBotAvatarState(
  activity: MatterBotActivity,
  phase?: string,
): MatterBotAvatarState {
  if (activity === "failed") return "failed";
  return liveAvatarState(
    {
      isAsleep: activity === "offline",
      running: activity === "working" || activity === "waiting",
      streaming: phase === "writing",
      tool:
        activity === "waiting"
          ? "thinking"
          : phase === "running"
            ? "running-commands"
            : (phase ?? "working"),
      awaitingUserResponse: activity === "needs-you" ? true : null,
    },
    0,
  );
}
