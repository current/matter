import type {
  MatterAiStatusPhase,
  MatterAiStatusPhaseCount,
} from "@t3tools/client-runtime/matter/ai-status";
import { n, part, plural, type useGT } from "gt-react-native";

type GT = ReturnType<typeof useGT>;

/** One phase of a finished run, as its activity line words it ("Read 3 files"). */
export function botActivityPhrase(gt: GT, { phase, count }: MatterAiStatusPhaseCount): string {
  switch (phase) {
    case "reading":
      return gt`${plural({ count }, { one: part`Read a file`, other: part`Read ${n} files` })}`;
    case "searching":
      return gt`${plural({ count }, { one: part`Searched`, other: part`Searched ${n} times` })}`;
    case "browsing":
      return gt`Used the browser`;
    case "editing":
      return gt`${plural({ count }, { one: part`Edited a file`, other: part`Edited ${n} files` })}`;
    case "running":
      return gt`${plural({ count }, { one: part`Ran a command`, other: part`Ran ${n} commands` })}`;
    case "delegating":
      return gt`${plural({ count }, { one: part`Asked a helper`, other: part`Asked ${n} helpers` })}`;
    case "thinking":
      return gt({ context: "a bot's run that only thought" })`Thought`;
    default:
      return gt`${plural({ count }, { one: part`Used a tool`, other: part`Used ${n} tools` })}`;
  }
}

/** The bot's status line while it works, as a messenger says someone is typing. */
export function botStatusLine(gt: GT, name: string, phase: MatterAiStatusPhase): string {
  switch (phase) {
    case "input":
      return gt`${{ name }} needs you`;
    case "writing":
      return gt({ context: "a bot writing its reply" })`${{ name }} is typing…`;
    case "reading":
      return gt`${{ name }} is reading…`;
    case "searching":
      return gt`${{ name }} is searching…`;
    case "browsing":
      return gt`${{ name }} is browsing…`;
    case "editing":
      return gt`${{ name }} is editing…`;
    case "running":
      return gt`${{ name }} is running a command…`;
    case "delegating":
      return gt`${{ name }} is asking a helper…`;
    case "thinking":
      return gt`${{ name }} is thinking…`;
    default:
      return gt`${{ name }} is working…`;
  }
}
