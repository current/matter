import { appAtomRegistry } from "../../../../state/atom-registry";
import { pairEnvironment } from "../../../../state/use-remote-environment-registry";
import {
  devAutoConnectAttemptAtom,
  type DevAutoConnectAttempt,
} from "../../../connection/devAutoConnect";

/**
 * A development pairing link with `autoConnect=1` pairs straight from the link (the mobile test
 * helper uses it). It reports through the classic attempt atom, so the pairing form shows it.
 */
export function startMatterAutoPair(pairingUrl: string): void {
  const attempt: DevAutoConnectAttempt = { pairingUrl, status: "connecting" };
  appAtomRegistry.set(devAutoConnectAttemptAtom, attempt);
  void pairEnvironment(pairingUrl).then((outcome) => {
    if (appAtomRegistry.get(devAutoConnectAttemptAtom) !== attempt) return;
    appAtomRegistry.set(
      devAutoConnectAttemptAtom,
      outcome.ok ? null : { pairingUrl, status: "failed", error: outcome.error },
    );
  });
}
