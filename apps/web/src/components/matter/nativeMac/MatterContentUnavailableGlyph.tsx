import {
  InboxIcon,
  KeyRoundIcon,
  LaptopIcon,
  Link2OffIcon,
  MessagesSquareIcon,
  SearchIcon,
  TriangleAlertIcon,
} from "lucide-react";

import { EmptyMedia } from "../../ui/empty";

const GLYPHS = {
  threads: MessagesSquareIcon,
  computer: LaptopIcon,
  warning: TriangleAlertIcon,
  linkOff: Link2OffIcon,
  inbox: InboxIcon,
  key: KeyRoundIcon,
  search: SearchIcon,
} as const;

/**
 * The glyph above a full-page empty state's title (a ContentUnavailableView). Rendered on every
 * surface: the kit already draws `EmptyMedia` as a faint glyph, and native-pages.css sizes it up.
 */
export function MatterContentUnavailableGlyph({ kind }: { kind: keyof typeof GLYPHS }) {
  const Glyph = GLYPHS[kind];
  return (
    <EmptyMedia variant="icon">
      <Glyph />
    </EmptyMedia>
  );
}
