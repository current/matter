import {
  ASIDE_THREAD_ID_PREFIX,
  AsideEffort,
  type AsideLaunchRequest,
  type AsideSession,
  type AsideSessionModel,
} from "@t3tools/contracts";

/**
 * Reads the Aside fields the server adds beyond the contract (subagents, launch options, tool
 * screenshots) leniently, so a server without them reads as Aside's defaults. Every assumption
 * about those shapes lives here.
 */

type Activity = AsideSession["activity"];

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const text = (value: unknown): string | null =>
  typeof value === "string" && value.trim() !== "" ? value.trim() : null;

const ACTIVITIES: ReadonlySet<string> = new Set(["running", "idle", "needs_input", "failed"]);

function readActivity(record: Record<string, unknown>): Activity {
  const activity = text(record.activity);
  if (activity !== null && ACTIVITIES.has(activity)) return activity as Activity;
  const status = text(record.status);
  return status === "running"
    ? "running"
    : status === "errored" || status === "failed"
      ? "failed"
      : "idle";
}

function readModel(value: unknown): AsideSessionModel | null {
  if (!isRecord(value)) return null;
  const modelId = text(value.modelId);
  if (modelId === null) return null;
  return {
    provider: text(value.provider) ?? "",
    modelId,
    thinkingLevel: text(value.thinkingLevel),
  };
}

// ── Subagents ──────────────────────────────────────────────────────────────────────────────

/** A subagent chat Aside started from a parent chat; it has its own transcript. */
export interface AsideChildSummary {
  readonly id: string;
  readonly title: string;
  readonly activity: Activity;
  readonly model: AsideSessionModel | null;
  readonly startedAt: string | null;
  readonly finishedAt: string | null;
}

/** Aside's subagents take their instructions from the parent chat, not from the user. */
export const ASIDE_CHILDREN_TAKE_MESSAGES = false;

/** `parentId` on a session: null for a top-level chat. */
export function asideParentId(session: unknown): string | null {
  return isRecord(session) ? text(session.parentId) : null;
}

/** `children` on a transcript response. */
export function asideTranscriptChildren(response: unknown): ReadonlyArray<AsideChildSummary> {
  if (!isRecord(response) || !Array.isArray(response.children)) return [];
  return response.children.flatMap((value): Array<AsideChildSummary> => {
    if (!isRecord(value)) return [];
    const id = text(value.id) ?? text(value.sessionId);
    if (id === null) return [];
    return [
      {
        id,
        title: typeof value.title === "string" ? value.title : "",
        activity: readActivity(value),
        model: readModel(value.model),
        startedAt: text(value.startedAt) ?? text(value.createdAt),
        finishedAt: text(value.finishedAt) ?? text(value.completedAt),
      },
    ];
  });
}

/** A subagent row's `childThreadId` (`aside:<sessionId>`) names the chat it opens. */
export function asideSessionIdOfThread(threadId: string | null | undefined): string | null {
  if (!threadId?.startsWith(ASIDE_THREAD_ID_PREFIX)) return null;
  return text(threadId.slice(ASIDE_THREAD_ID_PREFIX.length));
}

// ── Tool screenshots ───────────────────────────────────────────────────────────────────────

const ASIDE_MEDIA_PREFIX = "/api/mattr/aside/";

/**
 * A tool item's `viewedImagePath` that names a screenshot behind the server's Aside routes. Only
 * those paths are fetched (with the connection's credentials); anything else is not shown.
 */
export function isAsideMediaPath(path: string): boolean {
  return path.startsWith(ASIDE_MEDIA_PREFIX) && !path.includes("..") && !/[\s?#]/.test(path);
}

// ── Launch options ─────────────────────────────────────────────────────────────────────────

export interface AsideLaunchChoice {
  readonly id: string;
  /** Null when the server gave no label: clients word known ids themselves. */
  readonly label: string | null;
  readonly detail: string | null;
}

/** What a new chat can start with: `GET /api/mattr/aside/options`, else Aside's defaults. */
export interface AsideLaunchOptions {
  readonly models: ReadonlyArray<AsideLaunchChoice>;
  readonly efforts: ReadonlyArray<AsideEffort>;
  readonly speeds: ReadonlyArray<AsideLaunchChoice>;
  /** Aside's permission modes, `guard` and `full`. */
  readonly permissions: ReadonlyArray<AsideLaunchChoice>;
  /** Aside's accounts or browser profiles. */
  readonly profiles: ReadonlyArray<AsideLaunchChoice>;
  readonly incognito: boolean;
  /** Aside's own pick for each, so the controls can show it as the default. */
  readonly defaults: {
    readonly model: string | null;
    readonly effort: AsideEffort | null;
    readonly speed: string | null;
    readonly permission: string | null;
    readonly profile: string | null;
  };
}

export const ASIDE_DEFAULT_LAUNCH_OPTIONS: AsideLaunchOptions = {
  models: [],
  efforts: AsideEffort.literals,
  speeds: [],
  permissions: [],
  profiles: [],
  incognito: true,
  defaults: { model: null, effort: null, speed: null, permission: null, profile: null },
};

function readChoices(value: unknown): ReadonlyArray<AsideLaunchChoice> {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  return value.flatMap((entry): Array<AsideLaunchChoice> => {
    const id = typeof entry === "string" ? text(entry) : isRecord(entry) ? text(entry.id) : null;
    if (id === null || seen.has(id)) return [];
    seen.add(id);
    const record = isRecord(entry) ? entry : {};
    return [
      {
        id,
        label: text(record.label) ?? text(record.name),
        detail: text(record.detail) ?? text(record.description),
      },
    ];
  });
}

const isEffort = (value: unknown): value is AsideEffort =>
  typeof value === "string" && (AsideEffort.literals as ReadonlyArray<string>).includes(value);

function readDefault(
  defaults: Record<string, unknown>,
  key: string,
  choices: ReadonlyArray<AsideLaunchChoice>,
): string | null {
  const id = text(defaults[key]);
  return id !== null && choices.some((choice) => choice.id === id) ? id : null;
}

export function readAsideLaunchOptions(response: unknown): AsideLaunchOptions {
  if (!isRecord(response)) return ASIDE_DEFAULT_LAUNCH_OPTIONS;
  const efforts = Array.isArray(response.efforts) ? response.efforts.filter(isEffort) : [];
  const models = readChoices(response.models);
  const speeds = readChoices(response.speeds);
  const permissions = readChoices(response.permissions);
  const profiles = readChoices(response.profiles ?? response.accounts);
  const defaults = isRecord(response.defaults) ? response.defaults : {};
  return {
    models,
    efforts: efforts.length > 0 ? efforts : ASIDE_DEFAULT_LAUNCH_OPTIONS.efforts,
    speeds,
    permissions,
    profiles,
    incognito: response.incognito !== false,
    defaults: {
      model: readDefault(defaults, "model", models),
      effort: isEffort(defaults.effort) ? defaults.effort : null,
      speed: readDefault(defaults, "speed", speeds),
      permission: readDefault(defaults, "permission", permissions),
      profile: readDefault(defaults, "profile", profiles),
    },
  };
}

/** What the user picked; null keeps Aside's default. */
export interface AsideLaunchChoices {
  readonly model: string | null;
  readonly effort: AsideEffort | null;
  readonly speed: string | null;
  readonly permission: string | null;
  readonly profile: string | null;
  readonly incognito: boolean;
}

export const ASIDE_DEFAULT_LAUNCH_CHOICES: AsideLaunchChoices = {
  model: null,
  effort: null,
  speed: null,
  permission: null,
  profile: null,
  incognito: false,
};

export type AsideLaunchBody = AsideLaunchRequest & {
  readonly speed?: string;
  readonly permission?: string;
  readonly profile?: string;
};

/** The launch request: only the choices that differ from Aside's defaults and the server offers. */
export function asideLaunchBody(
  prompt: string,
  choices: AsideLaunchChoices,
  options: AsideLaunchOptions,
): AsideLaunchBody {
  const offered = (
    id: string | null,
    list: ReadonlyArray<AsideLaunchChoice>,
    fallback: string | null,
  ) => (id !== null && id !== fallback && list.some((choice) => choice.id === id) ? id : null);
  const model = offered(choices.model, options.models, options.defaults.model);
  const speed = offered(choices.speed, options.speeds, options.defaults.speed);
  const permission = offered(choices.permission, options.permissions, options.defaults.permission);
  const profile = offered(choices.profile, options.profiles, options.defaults.profile);
  const effort =
    choices.effort !== null &&
    choices.effort !== options.defaults.effort &&
    options.efforts.includes(choices.effort)
      ? choices.effort
      : null;
  return {
    prompt,
    ...(model === null ? {} : { model }),
    ...(effort === null ? {} : { effort }),
    ...(speed === null ? {} : { speed }),
    ...(permission === null ? {} : { permission }),
    ...(profile === null ? {} : { profile }),
    ...(choices.incognito && options.incognito ? { incognito: true } : {}),
  };
}
