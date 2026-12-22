import type { ChatScrollState } from "@t3tools/client-runtime/matter/chat-scroll";
import { useGT } from "gt-react-native";
export function useJumpLabel(pill: ChatScrollState["pill"]) {
  const gt = useGT();
  return pill === "input"
    ? gt`Needs your input`
    : pill === "new"
      ? gt`New message`
      : pill === "working"
        ? gt`Working`
        : gt`Jump to latest`;
}
