/* oxlint-disable shadcn/no-unknown-classes -- the `mla-*` classes come from matter/native-mac.css, which loads outside Tailwind. */
import { Link, useLocation, useNavigate, useRouter } from "@tanstack/react-router";
import { resolveEventKeys } from "@t3tools/shared/keybindings";
import { T, useGT, useMessages } from "gt-react";
import { ChevronLeftIcon, SearchIcon, XIcon } from "lucide-react";
import {
  useEffect,
  useEffectEvent,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react";

import { requestWorkspaceFocus, workspaceAreaProps } from "../../../lib/workspaceFocus";
import { GlobalVoiceInputIndicator } from "../../chat/GlobalVoiceInputIndicator";
import { scrollToSettingsTarget } from "../../settings/settingsLayout";
import {
  revealSettingsSearchTarget,
  searchSettings,
  settingsNavGroups,
  SETTINGS_NAV_LABELS,
  SETTINGS_SECTION_LABELS,
  type SettingsPath,
  type SettingsSearchItem,
} from "../../settings/settingsSearch";
import { handleSettingsSectionKeyDown } from "../../settings/settingsSectionNavigation";
import {
  useAvailableSettingsSearchItems,
  useHasMcpGatewayEnvironment,
  useHasSecretProvidersEnvironment,
} from "../../settings/useAvailableSettingsSearchItems";
import { useSettingsSectionPrefetch } from "../../settings/useSettingsSectionPrefetch";
import { useCloseAppModal } from "../../sidebar/mainAppLocation";
import { SidebarInset } from "../../ui/sidebar";
import type { ReactNode } from "react";
import {
  NATIVE_DETAIL_PAGE_COPY,
  NATIVE_SECTION_ICONS,
  NATIVE_SECTION_SUBTITLES,
} from "./nativeSettingsCopy";

// Same layers MatterInsetPage leaves Escape to.
const ESCAPE_LAYER_SELECTOR =
  '[role="dialog"]:not([data-app-modal]), [aria-modal="true"]:not([data-app-modal]), [data-slot$="popup"]:not([data-app-modal])';

const DETAIL_PAGE_PARENTS: Readonly<Record<string, SettingsPath>> = {
  "/settings/diagnostics": "/settings/maintenance",
  "/settings/open-source-licenses": "/settings/about",
};

export interface MatterNativeSettingsShellProps {
  /** The settings page on screen; a pending navigation's target is `navPathname`. */
  readonly pathname: string;
  readonly navPathname: string;
  readonly breadcrumb: ReactNode;
  readonly actions: ReactNode;
  /** The page itself (scope boundary + route outlet). */
  readonly children: ReactNode;
}

function isSettingsPath(pathname: string): pathname is SettingsPath {
  return pathname in SETTINGS_SECTION_LABELS;
}

function blurFocusedWithin(container: HTMLElement | null) {
  const focused = document.activeElement;
  if (focused instanceof HTMLElement && container?.contains(focused)) focused.blur();
}

/**
 * Direction A, "Native Mac": Settings takes the window like System Settings. The app's sidebar
 * gives way to a settings source list (Back to app, search, grouped sections) and the page sits
 * in a centered column under a large title.
 */
export function MatterNativeSettingsShell({
  pathname,
  navPathname,
  breadcrumb,
  actions,
  children,
}: MatterNativeSettingsShellProps) {
  const gt = useGT();
  const m = useMessages();
  const closeAppModal = useCloseAppModal();
  const router = useRouter();
  const pageRef = useRef<HTMLElement>(null);
  // Marks the sidebar wrapper for native-mac.css rather than `:has(> [data-mla-settings])`, which
  // made the wrapper a :has() anchor: a sidebar toggle or panel slide restyled the whole page.
  const attachPage = (page: HTMLElement | null) => {
    pageRef.current = page;
    const host = page?.parentElement;
    if (!host) return;
    host.dataset.matterSettingsHost = "";
    return () => {
      pageRef.current = null;
      delete host.dataset.matterSettingsHost;
    };
  };
  const surfaceRef = useRef<HTMLDivElement>(null);
  const [openerArea] = useState(() =>
    document.activeElement instanceof HTMLElement
      ? (document.activeElement.closest<HTMLElement>("[data-workspace-area]")?.dataset
          .workspaceArea ?? null)
      : null,
  );

  const close = (viaKeyboard = false) => {
    blurFocusedWithin(pageRef.current);
    void closeAppModal();
    if (viaKeyboard && openerArea) requestWorkspaceFocus({ area: openerArea });
  };
  const closeFromKeyboard = useEffectEvent(() => close(true));

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- focuses the page surface so Esc and shortcuts reach it, not the hidden thread
  useEffect(() => {
    if (!pageRef.current?.contains(document.activeElement)) {
      surfaceRef.current?.focus({ preventScroll: true });
    }
  }, []);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- router listener that blurs a field before navigation unmounts it
  useEffect(
    () =>
      router.subscribe("onBeforeLoad", ({ pathChanged }) => {
        const focused = document.activeElement;
        if (pathChanged && focused?.matches("input, textarea, [contenteditable]")) {
          blurFocusedWithin(pageRef.current);
        }
      }),
    [router],
  );

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- window Escape listener; popups that were open when the key went down keep it
  useEffect(() => {
    let armed = false;
    const onCapture = (event: KeyboardEvent) => {
      const target = event.target;
      armed =
        event.key === "Escape" &&
        !event.repeat &&
        !event.isComposing &&
        document.querySelector(ESCAPE_LAYER_SELECTOR) === null &&
        !(
          target instanceof Element &&
          target.closest(`${ESCAPE_LAYER_SELECTOR}, [data-keybinding-capture]`)
        ) &&
        (target === document.body ||
          (target instanceof Node && pageRef.current?.contains(target) === true));
    };
    const onBubble = (event: KeyboardEvent) => {
      if (!armed || event.key !== "Escape") return;
      armed = false;
      if (event.defaultPrevented) return;
      event.preventDefault();
      closeFromKeyboard();
    };
    window.addEventListener("keydown", onCapture, true);
    window.addEventListener("keydown", onBubble);
    return () => {
      window.removeEventListener("keydown", onCapture, true);
      window.removeEventListener("keydown", onBubble);
    };
  }, []);

  const titlePath = isSettingsPath(pathname) ? pathname : null;
  const detailCopy = NATIVE_DETAIL_PAGE_COPY[pathname];
  const subtitle = titlePath ? NATIVE_SECTION_SUBTITLES[titlePath] : detailCopy?.subtitle;
  const parentPath = DETAIL_PAGE_PARENTS[pathname];
  const backLabel = parentPath
    ? gt`Back to ${{ section: m(SETTINGS_SECTION_LABELS[parentPath]) }}`
    : undefined;

  return (
    <SidebarInset
      ref={attachPage}
      data-matter-inset-page=""
      data-mla-settings=""
      className="h-svh min-h-0 overflow-hidden overscroll-y-none md:h-dvh"
    >
      <div className="mla-settings">
        <MatterNativeSettingsNav pathname={navPathname} onBack={() => close()} />
        <div
          ref={surfaceRef}
          role="region"
          aria-label={gt`Settings`}
          data-app-modal=""
          tabIndex={-1}
          className="mla-pane"
        >
          <header className="mla-pane-head">
            {parentPath ? (
              <Link
                to={parentPath}
                className="mla-pane-back"
                aria-label={backLabel}
                title={backLabel}
              >
                <ChevronLeftIcon aria-hidden />
              </Link>
            ) : null}
            <div className="mla-pane-titles">
              <h1 className="mla-pane-title">
                {titlePath
                  ? m(SETTINGS_SECTION_LABELS[titlePath])
                  : detailCopy
                    ? m(detailCopy.title)
                    : breadcrumb}
              </h1>
              {subtitle ? <p className="mla-pane-subtitle">{m(subtitle)}</p> : null}
            </div>
            {actions ? <div className="mla-pane-actions">{actions}</div> : null}
          </header>
          {children}
          <GlobalVoiceInputIndicator />
        </div>
      </div>
    </SidebarInset>
  );
}

function MatterNativeSettingsNav({ pathname, onBack }: { pathname: string; onBack: () => void }) {
  const gt = useGT();
  const m = useMessages();
  const navArea = workspaceAreaProps("settings-nav", 0, gt`Settings sections`);
  const navigate = useNavigate();
  const preloadSection = useSettingsSectionPrefetch();
  const currentHash = useLocation({ select: (location) => location.hash });
  const activePath = DETAIL_PAGE_PARENTS[pathname] ?? pathname;
  const searchRef = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const navGroups = settingsNavGroups(
    useHasSecretProvidersEnvironment(),
    useHasMcpGatewayEnvironment(),
  );
  const results = searchSettings(query, useAvailableSettingsSearchItems(), m);
  const isSearching = query.trim().length > 0;
  const maxIndex = Math.max(results.length - 1, 0);
  if (activeIndex > maxIndex) setActiveIndex(maxIndex);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- window keydown listener for the find and slash search shortcuts
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing) return;
      const keys = resolveEventKeys(event);
      const find =
        keys.has("f") && (event.metaKey || event.ctrlKey) && !event.altKey && !event.shiftKey;
      const slash =
        keys.has("/") &&
        (event.key === "/" || !event.shiftKey) &&
        !event.metaKey &&
        !event.ctrlKey &&
        !event.altKey;
      if (!find && !slash) return;
      const target = event.target;
      if (
        target instanceof HTMLElement &&
        ((slash &&
          (target.tagName === "INPUT" ||
            target.tagName === "TEXTAREA" ||
            target.isContentEditable)) ||
          target.closest(`${ESCAPE_LAYER_SELECTOR}, [data-keybinding-capture]`) !== null)
      ) {
        return;
      }
      event.preventDefault();
      searchRef.current?.focus();
      searchRef.current?.select();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const clear = () => {
    setQuery("");
    setActiveIndex(0);
  };
  const openSection = (to: SettingsPath) => {
    void navigate({ to, hash: "", replace: true, hashScrollIntoView: false });
  };
  const openResult = (item: SettingsSearchItem) => {
    clear();
    const targetId = item.targetId ?? item.id;
    revealSettingsSearchTarget(targetId);
    if (pathname === item.to && currentHash.replace(/^#/, "") === targetId) {
      scrollToSettingsTarget(targetId);
      return;
    }
    void navigate({
      to: item.to,
      hash: targetId,
      replace: true,
      hashScrollIntoView: false,
      state: { settingsTargetHighlight: true },
    });
  };
  const onSearchKeyDown = (event: ReactKeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
    if (event.key === "Escape" && query) {
      event.preventDefault();
      event.stopPropagation();
      clear();
      return;
    }
    if (results.length === 0) return;
    const step = event.key === "ArrowDown" ? 1 : event.key === "ArrowUp" ? -1 : 0;
    if (step !== 0) {
      event.preventDefault();
      const next = (activeIndex + step + results.length) % results.length;
      setActiveIndex(next);
      const result = results[next];
      if (result) preloadSection(result.to);
      return;
    }
    if (event.key === "Enter") {
      event.preventDefault();
      const result = results[activeIndex];
      if (result) openResult(result);
    }
  };

  return (
    <nav {...navArea} role="navigation" className="mla-nav mts">
      <div className="mts-nav">
        <button type="button" className="mts-ni" data-primary="" onClick={onBack}>
          <ChevronLeftIcon aria-hidden />
          <span>
            <T>Back to app</T>
          </span>
          <kbd className="mts-kbd">esc</kbd>
        </button>
        <label className="mts-ni mla-nav-search">
          <SearchIcon aria-hidden />
          <input
            ref={searchRef}
            type="text"
            value={query}
            onChange={(event) => {
              setQuery(event.currentTarget.value);
              setActiveIndex(0);
            }}
            onKeyDown={onSearchKeyDown}
            placeholder={gt`Search settings`}
            aria-label={gt`Search settings`}
            role="combobox"
            aria-autocomplete="list"
            aria-expanded={isSearching && results.length > 0}
            aria-controls={isSearching && results.length > 0 ? "mla-search-results" : undefined}
            aria-activedescendant={
              isSearching && results[activeIndex]
                ? `mla-search-result-${results[activeIndex].id}`
                : undefined
            }
          />
          {query ? (
            <button
              type="button"
              className="mla-nav-search-clear"
              aria-label={gt`Clear settings search`}
              onClick={() => {
                clear();
                searchRef.current?.focus();
              }}
            >
              <XIcon aria-hidden />
            </button>
          ) : (
            <kbd className="mts-kbd">/</kbd>
          )}
        </label>
      </div>
      <div className="mla-nav-scroll">
        {isSearching ? (
          results.length === 0 ? (
            <p role="status" className="mla-nav-empty">
              <T>No settings found</T>
            </p>
          ) : (
            <div
              id="mla-search-results"
              role="listbox"
              aria-label={gt`Settings search results`}
              className="mla-nav-list"
            >
              {results.map((item, index) => {
                const Icon = NATIVE_SECTION_ICONS[item.to];
                return (
                  <div
                    key={item.id}
                    id={`mla-search-result-${item.id}`}
                    role="option"
                    aria-selected={index === activeIndex}
                    tabIndex={-1}
                    className="mts-ni mla-nav-result"
                    ref={
                      index === activeIndex
                        ? (row) => row?.scrollIntoView({ block: "nearest" })
                        : undefined
                    }
                    onMouseMove={() => setActiveIndex(index)}
                    onPointerEnter={() => preloadSection(item.to)}
                    onClick={() => openResult(item)}
                  >
                    <Icon aria-hidden />
                    <span className="mla-nav-result-text">
                      <span>{m(item.title)}</span>
                      <span className="mla-nav-sub">{m(SETTINGS_SECTION_LABELS[item.to])}</span>
                    </span>
                  </div>
                );
              })}
            </div>
          )
        ) : (
          <div onKeyDown={handleSettingsSectionKeyDown}>
            {navGroups.map((group, index) => (
              <div key={group.heading} className="mla-nav-group">
                <h3
                  id={`mla-nav-group-${index}`}
                  className={group.headingHidden ? "sr-only" : "mts-sec"}
                >
                  {m(group.heading)}
                </h3>
                <div
                  role="group"
                  aria-labelledby={`mla-nav-group-${index}`}
                  className="mla-nav-list"
                >
                  {group.paths.map((to) => {
                    const Icon = NATIVE_SECTION_ICONS[to];
                    const isActive = activePath === to || activePath.startsWith(`${to}/`);
                    return (
                      <button
                        key={to}
                        type="button"
                        className="mts-ni"
                        data-settings-section={to}
                        aria-current={isActive ? "page" : undefined}
                        onPointerEnter={() => preloadSection(to)}
                        onFocus={() => preloadSection(to)}
                        onClick={() => openSection(to)}
                      >
                        <Icon aria-hidden />
                        <span>{m(SETTINGS_NAV_LABELS[to])}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </nav>
  );
}
