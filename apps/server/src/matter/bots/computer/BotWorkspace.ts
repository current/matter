// oxlint-disable effecttsgo/node-builtin-import -- Drives only the bot's dedicated, offline X display.
import * as NodeChildProcess from "node:child_process";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import {
  MatterBotDesktopAction,
  type MatterBotDesktopProgram,
} from "@t3tools/contracts/matterNativeBots";
import * as Schema from "effect/Schema";

import { startDisplay } from "./BotDesktop.ts";
import { desktopDocumentsDirectory } from "./desktopDocuments.ts";

const isAction = Schema.is(MatterBotDesktopAction);
const shortcut = {
  files: "f",
  editor: "e",
  calculator: "c",
  terminal: "t",
  writer: "w",
  spreadsheet: "s",
} as const;

function args(action: MatterBotDesktopAction) {
  const position = "x" in action ? ["mousemove", String(action.x), String(action.y)] : [];
  switch (action.type) {
    case "view":
      return [];
    case "open":
      return ["key", "--clearmodifiers", "--delay", "45", "Super_L+" + shortcut[action.program]];
    case "click":
      return [
        ...position,
        "click",
        ...(action.button === "double" ? ["--repeat", "2"] : []),
        action.button === "right" ? "3" : "1",
      ];
    case "move":
      return position;
    case "drag":
      return [
        ...position,
        "mousedown",
        "1",
        "mousemove",
        String(action.toX),
        String(action.toY),
        "mouseup",
        "1",
      ];
    case "scroll": {
      const button = { up: "4", down: "5", left: "6", right: "7" }[action.direction];
      return [...position, "click", "--repeat", String(action.steps), "--delay", "40", button];
    }
    case "type":
      return ["type", "--clearmodifiers", "--delay", "2", "--file", "-"];
    case "key":
      return ["key", "--clearmodifiers", action.key];
  }
}

export async function launchWorkspace(stateDir: string, id: string) {
  const documents = await desktopDocumentsDirectory(stateDir, id);
  const display = startDisplay(documents);
  try {
    const endpoints = await display.ready();
    const programs: MatterBotDesktopProgram[] = ["files", "editor", "calculator"];
    const installed = (path: string) =>
      NodeFSP.access(path, NodeFSP.constants.X_OK).then(
        () => true,
        () => false,
      );
    if (await installed("/usr/bin/xfce4-terminal")) programs.push("terminal");
    if (await installed("/usr/bin/libreoffice")) {
      if (await installed("/usr/bin/lowriter")) programs.push("writer");
      if (await installed("/usr/bin/localc")) programs.push("spreadsheet");
    }
    const execute = (tool: "scrot" | "xdotool", argv: string[], input?: string) =>
      new Promise<Buffer>((resolve, reject) => {
        if (display.ended()) return reject(new Error("The workspace was closed."));
        const child = NodeChildProcess.execFile(
          "/usr/bin/" + tool,
          argv,
          {
            env: {
              DISPLAY: endpoints.display,
              XAUTHORITY: endpoints.authority,
              LANG: "C.UTF-8",
              PATH: "/usr/bin:/bin",
            },
            encoding: "buffer",
            timeout: 9000,
            maxBuffer: 4 * 1024 * 1024,
          },
          (error, stdout) => {
            if (error) reject(new Error("The workspace could not complete that action."));
            else resolve(stdout);
          },
        );
        child.stdin?.on("error", reject);
        child.stdin?.end(input);
      });
    const act = async (action: MatterBotDesktopAction) => {
      if (!isAction(action)) throw new Error("Invalid desktop action.");
      if (action.type === "open" && !programs.includes(action.program))
        throw new Error("This program is not installed.");
      const command = args(action);
      if (command.length) {
        if (action.type !== "type") command.push("sleep", action.type === "open" ? "0.45" : "0.12");
        await execute("xdotool", command, action.type === "type" ? action.text : undefined);
      }
      // scrot reopens /dev/stdout, which is a socket on Node. Use the supervisor's
      // private temporary directory, outside the workspace's Documents mount.
      const file = NodePath.join(NodePath.dirname(endpoints.authority), "screen.png");
      const image = await execute("scrot", ["-z", "-o", file])
        .then(() => NodeFSP.readFile(file))
        .finally(() => NodeFSP.rm(file, { force: true }));
      return {
        programs,
        screenshot: {
          width: 1280,
          height: 800,
          mimeType: "image/png" as const,
          data: image.toString("base64"),
        },
      };
    };
    return {
      watch: endpoints.watch,
      control: endpoints.control,
      ended: display.ended,
      close: display.close,
      act,
    };
  } catch (error) {
    await display.close().catch(() => undefined);
    throw error;
  }
}
export type BotWorkspace = Awaited<ReturnType<typeof launchWorkspace>>;
