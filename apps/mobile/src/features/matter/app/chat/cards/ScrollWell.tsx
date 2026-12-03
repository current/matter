import { useGT } from "gt-react-native";
import { useRef, useState, type ReactNode } from "react";
import { ScrollView, type ScrollViewInstance } from "react-native";

import { useMatterTextScale } from "../../../kit/useMatterTextScale";
import { MText } from "../../ui/MText";

/** Monospace stops growing here, so a well still shows whole lines at the largest sizes. */
export const MONO_MAX_SCALE = 1.6;

/**
 * Long text inside a card's well. It grows with the text size, flashes its scroll bar when it
 * holds more than it shows, and says so underneath, since iOS hides the bar at rest.
 */
export function ScrollWell(props: { readonly maxHeight: number; readonly children: ReactNode }) {
  const gt = useGT();
  const maxHeight = props.maxHeight * Math.min(useMatterTextScale(), 2.5);
  const ref = useRef<ScrollViewInstance>(null);
  const [overflows, setOverflows] = useState(false);
  return (
    <>
      <ScrollView
        ref={ref}
        style={{ maxHeight }}
        nestedScrollEnabled
        onContentSizeChange={(_width, height) => {
          const next = height > maxHeight + 1;
          if (next && !overflows) ref.current?.flashScrollIndicators();
          setOverflows(next);
        }}
      >
        {props.children}
      </ScrollView>
      {overflows ? (
        <MText variant="footnote" color="secondaryLabel">
          {gt`Scroll to see the rest.`}
        </MText>
      ) : null}
    </>
  );
}
