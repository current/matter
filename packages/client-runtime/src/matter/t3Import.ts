import type { MatterT3ImportStatus } from "@t3tools/contracts/matterT3Import";

export type T3ImportOffer =
  | { readonly kind: "ready"; readonly projectCount: number; readonly chatCount: number }
  /** T3 Code's data is there, but something has to happen first. */
  | {
      readonly kind: "wait";
      readonly reason: "running" | "open-t3" | "update-matter" | "unreadable";
    }
  /** Matter has work of its own, and an import only fills an empty one. */
  | { readonly kind: "too-late" };

/** What a computer can offer about T3 Code's data on it; null when there is nothing to say. */
export function t3ImportOffer(
  status: Pick<MatterT3ImportStatus, "status" | "projectCount" | "chatCount">,
): T3ImportOffer | null {
  switch (status.status) {
    case "ready":
      return { kind: "ready", projectCount: status.projectCount, chatCount: status.chatCount };
    case "source_running":
      return { kind: "wait", reason: "running" };
    case "schema_older":
      return { kind: "wait", reason: "open-t3" };
    case "schema_newer":
      return { kind: "wait", reason: "update-matter" };
    case "schema_incompatible":
    case "unreadable":
      return { kind: "wait", reason: "unreadable" };
    case "destination_not_empty":
      return { kind: "too-late" };
    case "not_found":
    case "same_install":
    case "empty":
      return null;
  }
}
