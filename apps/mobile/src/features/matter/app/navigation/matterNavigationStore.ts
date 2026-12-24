import { createDeviceChoice } from "../ui/deviceChoice";

/**
 * Sidebar: Home with the push-reveal drawer and no nav. Tabs: Dockside's nav, no drawer. Home: a
 * home page of chats and bots with no sidebar, drawer or nav, every chat pushed over it (iPhone
 * only; the iPad keeps its sidebar). Older builds read any value they don't know as Sidebar.
 */
export type MatterNavigationMode = "sidebar" | "tabs" | "home";

export const MATTER_NAVIGATION_STORAGE_KEY = "mattr:mobile-navigation:v1";

type NavigationChoice = {
  readonly value: MatterNavigationMode;
  readonly zen: boolean;
  /** Bot Mode: the bots' own shell. Never on with Zen. */
  readonly bot: boolean;
};

const DEFAULT: NavigationChoice = { value: "sidebar", zen: false, bot: false };

export function parseStoredMatterNavigation(raw: string | null): NavigationChoice {
  if (!raw) return DEFAULT;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return DEFAULT;
    const settings = parsed as Record<string, unknown>;
    return {
      value: storedMode(settings[MATTER_NAVIGATION_STORAGE_KEY]),
      zen: settings.zen === true,
      bot: settings.bot === true && settings.zen !== true,
    };
  } catch {
    return DEFAULT;
  }
}

/** The styles offered in Labs, not in Appearance: Zen Mode, the Glass Bar and the Home page. */
export type LabsNavigation = "home" | "bar" | "zen";

/** The Labs style in use, or null for the sidebar and the tab bar. */
export function labsNavigation(choice: NavigationChoice): LabsNavigation | null {
  if (choice.zen) return "zen";
  if (choice.bot) return "bar";
  return choice.value === "home" ? "home" : null;
}

function storedMode(value: unknown): MatterNavigationMode {
  return value === "tabs" || value === "home" ? value : "sidebar";
}

/**
 * Whether the Home navigation applies: chosen explicitly, or automatically on the folded Duo
 * cover screen under Sidebar navigation, without Zen or the Glass Bar, and never on an iPad.
 */
export function isHomeNavigation(
  choice: NavigationChoice,
  isPad: boolean,
  duoCover = false,
): boolean {
  return (
    !choice.zen &&
    !choice.bot &&
    !isPad &&
    (choice.value === "home" || (choice.value === "sidebar" && duoCover))
  );
}

const navigation = createDeviceChoice<NavigationChoice>({
  fileName: "matter-navigation.json",
  parse: parseStoredMatterNavigation,
  serialize: ({ value, zen, bot }) =>
    JSON.stringify({ [MATTER_NAVIGATION_STORAGE_KEY]: value, zen, bot }),
  fallback: DEFAULT,
});

export const getMatterNavigation = (): NavigationChoice => navigation.get().value;

export function setMatterNavigationMode(value: MatterNavigationMode) {
  update({ value, zen: false, bot: false });
}

export function setZenMode(zen: boolean) {
  update({ value: getMatterNavigation().value, zen, bot: zen ? false : getMatterNavigation().bot });
}

export function setBotMode(bot: boolean) {
  update({ value: getMatterNavigation().value, zen: bot ? false : getMatterNavigation().zen, bot });
}

/** Turns a Labs style on; null returns to the sidebar or tab bar it stood in for. */
export function setLabsNavigation(style: LabsNavigation | null) {
  if (style === "zen") return setZenMode(true);
  if (style === "bar") return setBotMode(true);
  if (style === "home") return setMatterNavigationMode("home");
  setMatterNavigationMode(
    getMatterNavigation().value === "home" ? "sidebar" : getMatterNavigation().value,
  );
}

function update({ value, zen, bot }: NavigationChoice) {
  const now = getMatterNavigation();
  if (now.value === value && now.zen === zen && now.bot === bot) return;
  navigation.set({ value, zen, bot });
}

/** This device's navigation. */
export function useMatterNavigationMode(): NavigationChoice {
  return navigation.useChoice().value;
}

/** The choice outside React. */
export function readMatterNavigationMode(): MatterNavigationMode {
  const { zen, value } = getMatterNavigation();
  return zen ? "sidebar" : value;
}

/** Bot Mode outside React: its chats push over the shell at every width. */
export function readBotMode(): boolean {
  return getMatterNavigation().bot;
}
