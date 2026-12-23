// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-fetch -- Runs inside Electron's protocol handler and startup, outside Effect.
import * as NodeFS from "node:fs";
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

// Written by matter/live-ui.mjs and matter/live-main.mjs while they run. The installed app serves
// its UI from that local server instead of its bundled files when the contributor switch is on.
export const MATTER_LIVE_UI_FILE = NodePath.join(NodeOS.homedir(), ".antimatter", "live-ui.json");
const MATTER_LIVE_UI_PREFERENCE_FILE = "matter-live-ui.json";
// live-main.mjs takes live-ui.json away from an install until main is rebuilt, and keeps this.
const LIVE_MAIN_STATE = NodePath.join("live-main", "state.json");

export type MatterLiveUiUpdateChannel = "latest" | "nightly";

export interface MatterLiveUiState {
  readonly supported: boolean;
  readonly enabled: boolean;
  readonly active: boolean;
}

export interface MatterLiveUiConfig {
  readonly isDevelopment: boolean;
  readonly updateChannel: MatterLiveUiUpdateChannel;
  readonly stateDir: string;
  readonly filePath?: string;
}

let supported = false;
let enabled = false;
let liveUiFilePath = MATTER_LIVE_UI_FILE;
let preferenceFilePath: string | undefined;
let liveUiOrigin: URL | undefined;

export function isMatterLiveUiSupported(input: {
  readonly isDevelopment: boolean;
  readonly updateChannel: MatterLiveUiUpdateChannel;
}): boolean {
  return input.isDevelopment || input.updateChannel === "nightly";
}

function readStoredPreference(filePath: string): boolean | undefined {
  try {
    const parsed = JSON.parse(NodeFS.readFileSync(filePath, "utf8")) as { enabled?: unknown };
    return typeof parsed.enabled === "boolean" ? parsed.enabled : false;
  } catch (error) {
    if ((error as NodeJS.ErrnoException)?.code === "ENOENT") return undefined;
    return false;
  }
}

function writeStoredPreference(filePath: string, value: boolean): void {
  try {
    NodeFS.mkdirSync(NodePath.dirname(filePath), { recursive: true });
    NodeFS.writeFileSync(filePath, `${JSON.stringify({ enabled: value })}\n`, "utf8");
  } catch {
    // Never block app startup or UI rendering if the state dir is read-only.
  }
}

export function getMatterLiveUiState(): MatterLiveUiState {
  return { supported, enabled, active: liveUiOrigin !== undefined };
}

/**
 * Stable builds ignore live-ui.json. Nightly and development builds start with Live UI off, except
 * on a machine that already used it before the switch existed.
 */
export function configureMatterLiveUi(config: MatterLiveUiConfig): MatterLiveUiState {
  resetMatterLiveUiState();
  supported = isMatterLiveUiSupported(config);
  if (!supported) return getMatterLiveUiState();

  liveUiFilePath = config.filePath ?? MATTER_LIVE_UI_FILE;
  preferenceFilePath = NodePath.join(config.stateDir, MATTER_LIVE_UI_PREFERENCE_FILE);
  const stored = readStoredPreference(preferenceFilePath);
  enabled =
    stored ??
    (NodeFS.existsSync(liveUiFilePath) ||
      NodeFS.existsSync(NodePath.join(NodePath.dirname(liveUiFilePath), LIVE_MAIN_STATE)));
  // Saved even when off, so a file created later cannot turn Live UI on by itself.
  if (stored === undefined) writeStoredPreference(preferenceFilePath, enabled);
  return getMatterLiveUiState();
}

/** Takes effect on the next page load, as the page on screen still needs its own server's files. */
export function setMatterLiveUiEnabled(nextEnabled: boolean): MatterLiveUiState {
  if (!supported) return getMatterLiveUiState();
  enabled = nextEnabled;
  if (preferenceFilePath !== undefined) writeStoredPreference(preferenceFilePath, enabled);
  return getMatterLiveUiState();
}

export function resetMatterLiveUiState(): void {
  supported = false;
  enabled = false;
  liveUiFilePath = MATTER_LIVE_UI_FILE;
  preferenceFilePath = undefined;
  liveUiOrigin = undefined;
}

function isDocumentRequest(request: Request): boolean {
  if (request.method !== "GET") return false;
  const accept = request.headers.get("accept") ?? "";
  return accept.includes("text/html") && NodePath.extname(new URL(request.url).pathname) === "";
}

export function parseMatterLiveUiOrigin(rawUrl: unknown): URL | undefined {
  if (typeof rawUrl !== "string") return undefined;
  try {
    const origin = new URL(rawUrl);
    // Plain HTTP on loopback only: whatever answers here gets the full desktop bridge.
    if (origin.protocol !== "http:") return undefined;
    if (origin.username !== "" || origin.password !== "" || origin.port === "0") return undefined;
    if (origin.hostname !== "127.0.0.1" && origin.hostname !== "localhost") return undefined;
    return new URL(origin.origin);
  } catch {
    return undefined;
  }
}

async function probeLiveUiOrigin(): Promise<URL | undefined> {
  try {
    const { url } = JSON.parse(await NodeFSP.readFile(liveUiFilePath, "utf8")) as {
      url?: unknown;
    };
    const origin = parseMatterLiveUiOrigin(url);
    if (!origin) return undefined;
    const response = await fetch(new URL("/@vite/client", origin), {
      signal: AbortSignal.timeout(750),
      redirect: "error",
    });
    return response.ok ? origin : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Picks the UI source on each page load and keeps it for that page's other requests, so a reload
 * switches to the live server once it runs and back to the bundled UI once it stops.
 */
export async function resolveMatterLiveUiOrigin(request: Request): Promise<URL | undefined> {
  if (isDocumentRequest(request)) {
    liveUiOrigin = supported && enabled ? await probeLiveUiOrigin() : undefined;
  }
  return liveUiOrigin;
}
