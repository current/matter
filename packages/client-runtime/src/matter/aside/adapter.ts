import {
  ASIDE_THREAD_ID_PREFIX,
  AsideEffort,
  AsidePermission,
  AsideSpeed,
  type AsideLaunchRequest,
  type AsideOptionsResponse,
  type AsideTranscriptImage,
} from "@t3tools/contracts/matterAside";
import type { OrchestrationV2TurnItem } from "@t3tools/contracts/orchestrationV2";

/**
 * Turns the Aside routes' answers into what Matter's timeline, sidebar and launch form read:
 * subagent rows that open their own chat, tool screenshots on their rows, launch options.
 */

/** Aside's subagents take their instructions from the parent chat, not from the user. */
export const ASIDE_CHILDREN_TAKE_MESSAGES = false;

/** A subagent row's `childThreadId` (`aside:<sessionId>`) names the chat it opens. */
export function asideSessionIdOfThread(threadId: string | null | undefined): string | null {
  if (!threadId?.startsWith(ASIDE_THREAD_ID_PREFIX)) return null;
  const id = threadId.slice(ASIDE_THREAD_ID_PREFIX.length).trim();
  return id === "" ? null : id;
}

// ── Tool screenshots ───────────────────────────────────────────────────────────────────────

const ASIDE_MEDIA_PREFIX = "/api/mattr/aside/";

/**
 * A screenshot behind the server's Aside routes. Only those paths are fetched (with the
 * connection's credentials); anything else is not shown.
 */
export function isAsideMediaPath(path: string): boolean {
  return path.startsWith(ASIDE_MEDIA_PREFIX) && !path.includes("..") && !/[\s?#]/.test(path);
}

/**
 * A file an answer links or embeds, as the server rewrote its markdown target
 * (`/api/mattr/aside/sessions/<id>/files/<sha256>/<name>`).
 */
export function isAsideFilePath(target: string): boolean {
  return (
    isAsideMediaPath(target) &&
    /^\/api\/mattr\/aside\/sessions\/[^/]+\/files\/[0-9a-f]{64}\/[^/]+$/.test(target)
  );
}

/** The file name the files route names, decoded. */
export function asideFileNameOfPath(target: string): string {
  const segment = target.split("/").at(-1) ?? "";
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}

const IMAGE_EXTENSIONS: Readonly<Record<string, string>> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
  "image/gif": "gif",
};

/**
 * The timeline finds a tool row's image by its `viewedImagePath` ending in an image extension;
 * Aside's media route has none, so the path carries one in a fragment the fetch drops.
 */
const viewedPathOf = (image: AsideTranscriptImage) =>
  `${image.path}#image.${IMAGE_EXTENSIONS[image.mimeType] ?? "png"}`;

/** The media route behind a tool row's `viewedImagePath`, or null when it names none. */
export function asideMediaPathOfViewed(viewedPath: string): string | null {
  const path = viewedPath.split("#")[0] ?? "";
  return isAsideMediaPath(path) ? path : null;
}

/**
 * Puts each tool row's first image on it as `viewedImagePath`, so the timeline draws its
 * screenshots where it draws any tool's images; the rest of that row's images draw beside it.
 */
export function withAsideImages(
  items: ReadonlyArray<OrchestrationV2TurnItem>,
  images: ReadonlyArray<AsideTranscriptImage>,
): ReadonlyArray<OrchestrationV2TurnItem> {
  if (images.length === 0) return items;
  const first = new Map<string, AsideTranscriptImage>();
  for (const image of images) {
    if (!first.has(image.itemId) && isAsideMediaPath(image.path)) first.set(image.itemId, image);
  }
  return items.map((item) => {
    const image = first.get(item.id);
    return image !== undefined && item.type === "dynamic_tool"
      ? { ...item, viewedImagePath: viewedPathOf(image) }
      : item;
  });
}

// ── Launch options ─────────────────────────────────────────────────────────────────────────

export interface AsideLaunchChoice {
  readonly id: string;
  /** Null when the client words the id itself (models, speeds and permissions). */
  readonly label: string | null;
  /** False for a profile whose account isn't connected. */
  readonly available: boolean;
}

/** What a new chat can start with: the options route, else only Aside's defaults. */
export interface AsideLaunchOptions {
  readonly models: ReadonlyArray<AsideLaunchChoice>;
  readonly efforts: ReadonlyArray<AsideEffort>;
  readonly speeds: ReadonlyArray<AsideLaunchChoice>;
  readonly permissions: ReadonlyArray<AsideLaunchChoice>;
  readonly profiles: ReadonlyArray<AsideLaunchChoice>;
  readonly incognito: boolean;
  /** Aside's own pick for each, which the controls show until the user changes it. */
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

const choice = (id: string, label: string | null = null, available = true): AsideLaunchChoice => ({
  id,
  label,
  available,
});

const isEffort = (value: string | null | undefined): value is AsideEffort =>
  value != null && (AsideEffort.literals as ReadonlyArray<string>).includes(value);

export function asideLaunchOptions(response: AsideOptionsResponse | null): AsideLaunchOptions {
  if (response === null) return ASIDE_DEFAULT_LAUNCH_OPTIONS;
  const defaultModel = response.defaultModel;
  const modelIds = [
    ...new Set([...(defaultModel === null ? [] : [defaultModel.id]), ...response.models]),
  ];
  const speed = defaultModel?.speed ?? null;
  return {
    models: modelIds.map((id) => choice(id)),
    efforts: response.efforts.length > 0 ? response.efforts : AsideEffort.literals,
    speeds: response.speeds.map((id) => choice(id)),
    permissions: response.permissions.map((id) => choice(id)),
    profiles: response.profiles.map((profile) =>
      choice(profile.id, profile.label, profile.connected),
    ),
    incognito: true,
    defaults: {
      model: defaultModel?.id ?? null,
      effort: isEffort(defaultModel?.thinkingLevel) ? defaultModel.thinkingLevel : null,
      speed:
        speed !== null && response.speeds.some((entry) => entry === speed)
          ? speed
          : response.speeds.includes("default")
            ? "default"
            : null,
      permission: response.defaultPermission,
      profile: null,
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

const isSpeed = (value: string | null): value is AsideSpeed =>
  value !== null && (AsideSpeed.literals as ReadonlyArray<string>).includes(value);
const isPermission = (value: string | null): value is AsidePermission =>
  value !== null && (AsidePermission.literals as ReadonlyArray<string>).includes(value);

/** The launch request: only the choices that differ from Aside's defaults and are offered. */
export function asideLaunchBody(
  prompt: string,
  choices: AsideLaunchChoices,
  options: AsideLaunchOptions,
): AsideLaunchRequest {
  const offered = (
    id: string | null,
    list: ReadonlyArray<AsideLaunchChoice>,
    fallback: string | null,
  ) =>
    id !== null && id !== fallback && list.some((entry) => entry.id === id && entry.available)
      ? id
      : null;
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
    ...(isSpeed(speed) ? { speed } : {}),
    ...(isPermission(permission) ? { permission } : {}),
    ...(profile === null ? {} : { profile }),
    ...(choices.incognito && options.incognito ? { incognito: true } : {}),
  };
}
