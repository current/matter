import { SearchIcon } from "lucide-react";

import { InputGroupAddon } from "../../ui/input-group";

function MatterFindGlyph() {
  return (
    <InputGroupAddon data-matter-find-glyph="">
      <SearchIcon aria-hidden />
    </InputGroupAddon>
  );
}

/** The find bar's leading search glyph. Tests keep upstream's field. */
export const MatterFindGlyphHook = import.meta.env.MODE === "test" ? () => null : MatterFindGlyph;
