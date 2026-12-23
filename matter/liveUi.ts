// oxlint-disable effecttsgo/node-builtin-import -- Runs inside Electron's protocol handler and startup, outside Effect.
import * as NodeFS from "node:fs";
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

// Written by matter/live-ui.mjs and matter/live-main.mjs while they run. The installed app serves
// its UI from that local server instead of its bundled files when the contributor switch is on.
export const MATTER_LIVE_UI_FILE = NodePath.join(NodeOS.homedir(), ".antimatter", "live-ui.json");
const MATTER_LIVE_UI_PREFERENCE_FILE = "matter-live-ui.json";

export type MatterLiveUiUpdateChannel = "latest" | "nightly";

export interface MatterLiveUiState {
  readonly supported: boolean;
  readonly enabled: boolean;
  readonly active: boolean;
}

export interface MatterLiveUiConfig {
  readonly isDevelopment: boolean;
  readonly updateChannel: MatterLiveUiUpdateChannel;
  readonly stateDir?: string;
  readonly filePath?: string;
  readonly preferencePath?: string;
}

export interface MatterLiveUiResolveOptions {
  readonly supported?: boolean;
  readonly enabled?: boolean;
  readonly filePath?: string;
  readonly fetchImpl?: typeof fetch;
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
  const effectiveEnabled = supported && enabled;
  return {
    supported,
    enabled: effectiveEnabled,
    active: effectiveEnabled && liveUiOrigin !== undefined,
  };
}

/**
 * Configures Live UI from the desktop build's channel and saved preference.
 * Stable builds ignore live-ui.json completely. Nightly and development builds default off,
 * migrating to on once if live-ui.json already exists on the machine on first run.
 */
export function configureMatterLiveUi(config: MatterLiveUiConfig): MatterLiveUiState {
  supported = isMatterLiveUiSupported(config);
  liveUiFilePath = config.filePath ?? MATTER_LIVE_UI_FILE;
  liveUiOrigin = undefined;

  if (!supported) {
    enabled = false;
    preferenceFilePath = undefined;
    return getMatterLiveUiState();
  }

  preferenceFilePath =
    config.preferencePath ??
    (config.stateDir ? NodePath.join(config.stateDir, MATTER_LIVE_UI_PREFERENCE_FILE) : undefined);

  if (preferenceFilePath !== undefined) {
    const stored = readStoredPreference(preferenceFilePath);
    if (stored !== undefined) {
      enabled = stored;
    } else {
      // Persist the first-run result so a file created later cannot silently turn Live UI on.
      enabled = NodeFS.existsSync(liveUiFilePath);
      writeStoredPreference(preferenceFilePath, enabled);
    }
  } else {
    enabled = false;
  }

  return getMatterLiveUiState();
}

export function setMatterLiveUiEnabled(nextEnabled: boolean): MatterLiveUiState {
  if (!supported) {
    enabled = false;
    liveUiOrigin = undefined;
    return getMatterLiveUiState();
  }
  enabled = nextEnabled;
  if (!enabled) {
    liveUiOrigin = undefined;
  }
  if (preferenceFilePath !== undefined) {
    writeStoredPreference(preferenceFilePath, enabled);
  }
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

async function probeLiveUiOrigin(
  filePath: string,
  fetchImpl: typeof fetch,
): Promise<URL | undefined> {
  try {
    const { url } = JSON.parse(await NodeFSP.readFile(filePath, "utf8")) as {
      url?: unknown;
    };
    const origin = parseMatterLiveUiOrigin(url);
    if (!origin) return undefined;
    const response = await fetchImpl(new URL("/@vite/client", origin), {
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
export async function resolveMatterLiveUiOrigin(
  request: Request,
  options?: MatterLiveUiResolveOptions,
): Promise<URL | undefined> {
  const isSupported = options?.supported ?? supported;
  const isEnabled = options?.enabled ?? enabled;
  if (!isSupported || !isEnabled) {
    liveUiOrigin = undefined;
    return undefined;
  }
  if (isDocumentRequest(request)) {
    liveUiOrigin = await probeLiveUiOrigin(
      options?.filePath ?? liveUiFilePath,
      options?.fetchImpl ?? fetch,
    );
  }
  return liveUiOrigin;
}
