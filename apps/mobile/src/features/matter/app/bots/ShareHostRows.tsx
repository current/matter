import { hostedFailureText, shareHostName } from "@t3tools/client-runtime/matter/share-hosting";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type {
  MatterArtifactHosting,
  MatterArtifactLinkHost,
} from "@t3tools/contracts/matterArtifactLinks";
import { useGT } from "gt-react-native";

import { hasCloudPublicConfig } from "../../../cloud/publicConfig";
import { isMatterBotsRequestError } from "../api/matterBots";
import { MMenuRow } from "../settings/kit/MSettingsRows";
import { MRow } from "../ui/MList";
import { useShareSignIn } from "./useShareSignIn";

/** What went wrong on Matter's page host, or null when the error isn't from there. */
export const hostedErrorText = (
  error: unknown,
  ...rest: Parameters<typeof hostedFailureText> extends [unknown, ...infer Rest] ? Rest : never
) =>
  hostedFailureText(
    isMatterBotsRequestError(error) ? (error.code ?? undefined) : undefined,
    ...rest,
  );

/** Where a new link opens: on Matter's page host or from the computer that has the artifact. */
export function ShareHostRow(props: {
  readonly title: string;
  readonly hosting: MatterArtifactHosting;
  /** Null when nobody else can reach the computer, so there is nothing to pick. */
  readonly ownOrigin?: string | null | undefined;
  readonly value: MatterArtifactLinkHost;
  readonly disabled: boolean;
  readonly onSelect: (host: MatterArtifactLinkHost) => void;
}) {
  const gt = useGT();
  if (props.ownOrigin === null) {
    return <MRow title={props.title} value={shareHostName(props.hosting.origin)} />;
  }
  return (
    <MMenuRow
      title={props.title}
      choices={[
        { value: "matter", label: shareHostName(props.hosting.origin) },
        { value: "computer", label: gt`Your Computer` },
      ]}
      selected={props.value}
      disabled={props.disabled}
      onSelect={props.onSelect}
    />
  );
}

export function ShareSignInRow(props: {
  readonly environmentId: EnvironmentId;
  readonly onSignedIn: () => void;
}) {
  // Without cloud config there is no ClerkProvider, so Clerk's hooks would throw.
  return hasCloudPublicConfig() ? <SignInRow {...props} /> : <SignInElsewhereRow />;
}

function SignInElsewhereRow() {
  const gt = useGT();
  return <MRow title={gt`Sign in from the Matter app on that computer.`} />;
}

function SignInRow({
  environmentId,
  onSignedIn,
}: {
  readonly environmentId: EnvironmentId;
  readonly onSignedIn: () => void;
}) {
  const gt = useGT();
  const { signIn, pending, failed, canLink } = useShareSignIn(environmentId, onSignedIn);
  if (!canLink) return <SignInElsewhereRow />;
  return (
    <MRow
      action
      title={gt`Sign In`}
      subtitle={failed ? gt`Couldn’t sign this computer in. Try again.` : null}
      detailColor="secondaryInk"
      disabled={pending}
      accessory={pending ? "spinner" : "none"}
      onPress={signIn}
    />
  );
}
