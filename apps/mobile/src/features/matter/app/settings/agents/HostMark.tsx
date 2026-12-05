import type { SourceControlIcon as SourceControlIconArtwork } from "@t3tools/client-runtime/source-control-clients";

import { SourceControlIcon } from "../../../../projects/SourceControlIcon";
import { MSymbol } from "../../ui/MSymbol";

// A host defined without its own mark ships one filled rectangle as a stand-in.
const STAND_IN = /^M[\d.]+\s*[\d.]+h[\d.]+v[\d.]+H[\d.]+z$/i;

/** A source control host's mark, or a branch glyph where the host has no artwork of its own. */
export function HostMark(props: {
  readonly icon: SourceControlIconArtwork | null;
  readonly size: number;
}) {
  const { icon } = props;
  const standIn =
    icon === null || (icon.paths.length === 1 && STAND_IN.test(icon.paths[0]!.d.trim()));
  if (standIn) {
    return <MSymbol name="arrow.triangle.branch" size={props.size - 3} color="secondaryLabel" />;
  }
  return <SourceControlIcon icon={icon} size={props.size} colorClassName="accent-icon" />;
}
