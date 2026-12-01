import { useNavigate } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { PaletteIcon } from "lucide-react";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts";
import type { ComponentProps, ReactNode } from "react";

import { useIsAddonEnabled } from "../../addons/useAddonRegistry";
import { ITEM_ICON_CLASS, type CommandPaletteActionItem } from "../CommandPalette.logic";
import { MenuItem, MenuItemLabel } from "../ui/menu";
import {
  CanvasCacheProvider,
  matterDesignCacheFor,
  useCanvasCache,
  useCanvasQuery,
} from "./canvasWorkCache";
import {
  MATTER_DESIGN_ADDON_ID,
  MATTER_DESIGN_PATH,
  isMatterDesignPage,
} from "./matterDesignRoutes";

export const useMatterDesignEnabled = () => useIsAddonEnabled(MATTER_DESIGN_ADDON_ID);

/** Opens the library; entry points call it after their own closing (mobile sheet, menu). */
export function useOpenMatterDesign() {
  const navigate = useNavigate();
  return () => void navigate({ to: MATTER_DESIGN_PATH });
}

/**
 * Timeline's 1.5px outline glyph for Matter Design: a palette, as every other entry point draws
 * it (the artboard glyph belongs to the canvas's Frame tool).
 */
export const DesignGlyph = (props: ComponentProps<"svg">) => (
  <svg
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth={2.25}
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden
    {...props}
  >
    <path d="M12 21.5a.9.9 0 0 1 0-19c5.2 0 9.5 3.8 9.5 8.6a4.75 4.75 0 0 1-4.75 4.75h-2.1a1.65 1.65 0 0 0-1.3 2.65l.3.4a1.65 1.65 0 0 1-1.3 2.6z" />
    <circle cx="13.5" cy="6.75" r=".6" fill="currentColor" />
    <circle cx="17.25" cy="10.5" r=".6" fill="currentColor" />
    <circle cx="6.75" cy="12.25" r=".6" fill="currentColor" />
    <circle cx="8.5" cy="7.75" r=".6" fill="currentColor" />
  </svg>
);

/**
 * The sidebar row that opens the library, in the layout's own row class and glyph; nothing while
 * the add-on is off.
 */
export function MatterDesignNavItem({
  className,
  pathname,
  go,
  icon,
}: {
  className: string;
  pathname: string;
  go: (to: () => void) => void;
  icon?: ReactNode;
}) {
  const gt = useGT();
  const enabled = useMatterDesignEnabled();
  const open = useOpenMatterDesign();
  if (!enabled) return null;
  return (
    <button
      type="button"
      className={className}
      aria-current={isMatterDesignPage(pathname) ? "page" : undefined}
      onClick={() => go(open)}
    >
      {icon ?? <PaletteIcon aria-hidden />}
      <span>{gt("Design", { $context: "sidebar link to Matter Design, the design canvas" })}</span>
    </button>
  );
}

/** Spaces' Matter menu row for the library; nothing while the add-on is off. */
export function MatterDesignMenuItem({ go }: { go: (to: () => void) => void }) {
  const gt = useGT();
  const enabled = useMatterDesignEnabled();
  const open = useOpenMatterDesign();
  if (!enabled) return null;
  return (
    <MenuItem onClick={() => go(open)}>
      <PaletteIcon />
      {gt("Design", { $context: "sidebar link to Matter Design, the design canvas" })}
    </MenuItem>
  );
}

/** The command palette's "Open Matter Design" action (listed only while the add-on is on). */
export function matterDesignPaletteItem(
  gt: ReturnType<typeof useGT>,
  navigate: ReturnType<typeof useNavigate>,
): CommandPaletteActionItem {
  return {
    kind: "action",
    value: "action:matter-design",
    searchTerms: ["design", "canvas", "mockup", "layout", "frames", "figma", "matter design"],
    title: gt("Open Matter Design"),
    icon: <PaletteIcon className={ITEM_ICON_CLASS} />,
    run: async () => {
      await navigate({ to: MATTER_DESIGN_PATH });
    },
  };
}

function OpenBoundWorkItem({ threadId }: { threadId: ThreadId }) {
  const gt = useGT();
  const navigate = useNavigate();
  const cache = useCanvasCache();
  const latest = useCanvasQuery(`bound:${threadId}`, (api) => api.list({ threadId, limit: 1 }));
  const work = latest.data?.works[0];
  if (!work) return null;
  return (
    <MenuItem
      onClick={() =>
        void navigate({
          to: "/design/$workId",
          params: { workId: work.id },
          search: { chat: threadId, ...(cache.environmentId ? { env: cache.environmentId } : {}) },
        })
      }
    >
      <PaletteIcon aria-hidden />
      <MenuItemLabel>{gt("Open in Matter Design")}</MenuItemLabel>
    </MenuItem>
  );
}

/** The thread ribbon's More row for a chat bound to a canvas; nothing otherwise. */
export function MatterDesignRibbonItem({
  environmentId,
  threadId,
}: {
  environmentId: EnvironmentId;
  threadId: ThreadId;
}) {
  const enabled = useMatterDesignEnabled();
  if (!enabled) return null;
  return (
    <CanvasCacheProvider cache={matterDesignCacheFor(environmentId)}>
      <OpenBoundWorkItem threadId={threadId} />
    </CanvasCacheProvider>
  );
}
