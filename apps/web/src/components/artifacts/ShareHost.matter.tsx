import {
  hostedLinkPreview,
  hostedSignInNote,
  hostedStorageNote,
  shareHostName,
} from "@t3tools/client-runtime/matter/share-hosting";
import type {
  EnvironmentId,
  MatterArtifactHosting,
  MatterArtifactLinkHost,
} from "@t3tools/contracts";
import { useRouter } from "@tanstack/react-router";
import { useGT, useMessages } from "gt-react";

import { hasCloudPublicConfig } from "../../cloud/publicConfig";
import { useShareSignIn } from "../../cloud/useShareSignIn.matter";
import { MatterSegmented } from "../matter/kit/MatterSegmented";
import { Button } from "../ui/button";
import { Spinner } from "../ui/spinner";

/** Where a new link opens: on Matter's page host or from the computer that has the artifact. */
export function ShareHostField({
  hosting,
  ownOrigin,
  value,
  disabled,
  onChange,
}: {
  hosting: MatterArtifactHosting;
  /** Null when nobody else can reach the computer, so there is nothing to pick. */
  ownOrigin: string | null;
  value: MatterArtifactLinkHost;
  disabled: boolean;
  onChange: (host: MatterArtifactLinkHost) => void;
}) {
  const gt = useGT();
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 text-foreground">
      <span className="font-medium">{gt`Opens from`}</span>
      {ownOrigin === null ? (
        <span>{shareHostName(hosting.origin)}</span>
      ) : (
        <MatterSegmented
          label={gt`Opens from`}
          value={value}
          onChange={(next) => {
            if (!disabled) onChange(next);
          }}
          options={[
            { value: "matter", label: shareHostName(hosting.origin) },
            { value: "computer", label: gt`Your computer` },
          ]}
        />
      )}
    </div>
  );
}

export function HostedStorageNote({ origin }: { origin: string }) {
  const gt = useGT();
  const m = useMessages();
  return (
    <p>
      {hostedStorageNote(m)}{" "}
      <a className="underline" href={`${origin}/terms`} target="_blank" rel="noreferrer">
        {gt`Terms`}
      </a>
      {" · "}
      <a className="underline" href={`${origin}/privacy`} target="_blank" rel="noreferrer">
        {gt`Privacy`}
      </a>
    </p>
  );
}

export const hostedPreview = (origin: string) => (name: string) => hostedLinkPreview(origin, name);

interface SignInProps {
  origin: string;
  environmentId: EnvironmentId | null;
  onSignedIn: () => void;
}

/** In place of Create link while the computer isn't signed in to a Matter account. */
export function ShareSignIn(props: SignInProps) {
  const gt = useGT();
  const m = useMessages();
  const router = useRouter();
  const { origin, environmentId } = props;
  return (
    <div className="grid justify-items-start gap-2">
      <div>
        <p className="font-medium text-foreground">{gt`Sign in to share`}</p>
        <p>{hostedSignInNote(origin, m)}</p>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {environmentId && hasCloudPublicConfig() ? (
          <SignInButton {...props} environmentId={environmentId} />
        ) : (
          <p>{gt`Sign in from the Matter app on that computer.`}</p>
        )}
        <Button
          size="compact"
          variant="ghost"
          onClick={() =>
            void router.navigate({
              to: "/settings/access",
              search: environmentId ? { machine: environmentId } : {},
              hash: "artifact-domain",
            })
          }
        >{gt`Use your own domain`}</Button>
      </div>
    </div>
  );
}

export function SignInButton({
  environmentId,
  onSignedIn,
}: Pick<SignInProps, "onSignedIn"> & { environmentId: EnvironmentId }) {
  const gt = useGT();
  const { signIn, pending, failed, canLink } = useShareSignIn(environmentId, onSignedIn);
  if (!canLink) return <p>{gt`Sign in from the Matter app on that computer.`}</p>;
  return (
    <>
      <Button size="compact" disabled={pending} onClick={signIn}>
        {pending ? <Spinner /> : null}
        {gt`Sign in`}
      </Button>
      {failed ? (
        <p role="alert" className="order-last w-full text-destructive-foreground">
          {gt`Couldn’t sign this computer in. Try again.`}
        </p>
      ) : null}
    </>
  );
}
