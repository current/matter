import { useMatches } from "@tanstack/react-router";

// useLocation switches as soon as a navigation starts, while <Outlet> keeps the old page until
// the next route's lazy chunk loads. Chrome that frames the page must follow the committed match.
export function useRenderedSettingsPathname(): string {
  return useMatches({
    select: (matches) => {
      const pathname = matches.at(-1)?.pathname ?? "";
      return pathname.length > 1 ? pathname.replace(/\/+$/, "") : pathname;
    },
  });
}
