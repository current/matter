import * as Schema from "effect/Schema";
import { msg, type Msg } from "gt-react";

import { useLocalStorage } from "./hooks/useLocalStorage";

/** Matter: per device, how a chat shows the steps between two replies. */
const MATTER_STATUS_ROWS_STORAGE_KEY = "mattr:status-rows:v1";

const MatterStatusRowsStyle = Schema.Literals(["one-line", "quiet"]);
export type MatterStatusRowsStyle = typeof MatterStatusRowsStyle.Type;

export const DEFAULT_MATTER_STATUS_ROWS: MatterStatusRowsStyle = "one-line";

export const MATTER_STATUS_ROWS_STYLES: ReadonlyArray<{
  readonly id: MatterStatusRowsStyle;
  readonly name: string | Msg;
  readonly caption: string | Msg;
}> = [
  {
    id: "one-line",
    name: msg({ context: "Status rows style" })`One line`,
    caption: msg`Finished steps between two replies share one line. Click it to see each step.`,
  },
  {
    id: "quiet",
    name: msg({ context: "Status rows style" })`Quiet rows`,
    caption: msg`Each step keeps its own row, with details when you hover or focus it.`,
  },
];

export function useMatterStatusRowsSetting() {
  return useLocalStorage(
    MATTER_STATUS_ROWS_STORAGE_KEY,
    DEFAULT_MATTER_STATUS_ROWS,
    MatterStatusRowsStyle,
  );
}

/** The style the timeline draws, or null in tests, which keep upstream's rows. */
export function useMatterStatusRowsStyle(): MatterStatusRowsStyle | null {
  const [style] = useMatterStatusRowsSetting();
  return import.meta.env.MODE === "test" ? null : style;
}
