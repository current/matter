import type { EnvironmentConnectReachability } from "@t3tools/contracts";
import { type M, msg } from "gt-react";

type Unreachable = Extract<EnvironmentConnectReachability, { status: "unreachable" }>;

/** Why other devices can't reach a computer and what to do about it, in sentences. */
export function connectUnreachableText(reachability: Unreachable, m: M): string {
  const { cause, reason, hint, fix } = reachability;
  if (cause === "edge_unreachable") {
    const blocked = m(
      msg(
        "Something on this network, such as a VPN or firewall, is blocking Matter Connect. Turn it off, or allow outbound port 7844 (TCP and UDP).",
      ),
    );
    // An exit node is worth naming: it is what to turn off.
    return hint?.includes("exit node") ? `${blocked} ${hint}` : blocked;
  }
  return [reason, hint, fix].filter(Boolean).join(" ").replaceAll("this machine", "this computer");
}
