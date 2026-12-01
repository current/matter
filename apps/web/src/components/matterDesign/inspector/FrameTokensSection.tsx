import {
  designTokenModes,
  designWorkTokens,
} from "@t3tools/shared/matterDesign/designCanvasTokens";
import { useGT } from "gt-react";

import { InspectorSection } from "./InspectorControls";
import { MIXED } from "./inspectorValues";
import { activeTokenMode, TokenModeSelect, tokenModeName } from "./TokenModes";
import type { InspectorModel } from "./useInspectorModel";

/** Selected frames' own token mode, or their page's. Only frames, in a work with tokens. */
export function FrameTokensSection({ model }: { model: InspectorModel }) {
  const gt = useGT();
  const { work, page } = model.editor;
  const frames = model.targets.filter((target) => target.isFrame);
  if (frames.length === 0 || frames.length !== model.targets.length) return null;
  const current = model.value((target) => target.frame.tokenMode ?? null);
  if (designWorkTokens(work).length === 0 && current === null) return null;
  const pageMode = page.tokenMode ?? activeTokenMode(work);
  return (
    <InspectorSection title={gt("Tokens")}>
      <TokenModeSelect
        work={work}
        value={current === MIXED ? null : (current ?? null)}
        mixed={current === MIXED}
        inheritLabel={gt("Page mode ({mode})", {
          mode: tokenModeName(designTokenModes(work), pageMode),
        })}
        ariaLabel={gt("Frame token mode")}
        disabled={model.readOnly}
        onChange={(mode) =>
          void model.editor.run({
            kind: "layout",
            frames: frames.map((target) => ({ id: target.frame.id, tokenMode: mode })),
          })
        }
      />
    </InspectorSection>
  );
}
