import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import {
  type AuthPairingCredentialResult,
  AuthStandardClientScopes,
} from "@t3tools/contracts/auth";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as DateTime from "effect/DateTime";
import { T, useGT } from "gt-react";
import { useEffect, useEffectEvent, useState } from "react";

import { useClientSettings } from "~/hooks/useSettings";
import { useCopyToClipboard } from "~/hooks/useCopyToClipboard";
import { authEnvironment } from "~/state/auth";
import { readEnvironmentScope } from "~/state/session";
import { useAtomCommand } from "~/state/use-atom-command";
import { formatShortTimestamp } from "~/timestampFormat";
import { resolveDirectPairingUrl } from "@t3tools/client-runtime/environment-access";
import { Button } from "../ui/button";
import { QRCodeSvg } from "../ui/qr-code";
import { Skeleton } from "../ui/skeleton";

/** The address another device opens to use this computer, with a one-time code to scan. */
export function MatterConnectAddress({
  environmentId,
  hostname,
}: {
  readonly environmentId: EnvironmentId;
  readonly hostname: string;
}) {
  const gt = useGT();
  const timestampFormat = useClientSettings((settings) => settings.timestampFormat);
  const createCredential = useAtomCommand(authEnvironment.createPairingCredential, {
    reportFailure: false,
  });
  const [created, setCreated] = useState<AuthPairingCredentialResult | null>(null);
  const [failed, setFailed] = useState(false);
  const { copyToClipboard, isCopied } = useCopyToClipboard();
  const create = async () => {
    const result = await createCredential({
      environmentId,
      input: {
        scopes: AuthStandardClientScopes.filter((scope) =>
          readEnvironmentScope(environmentId, scope),
        ),
      },
    });
    if (result._tag === "Success") {
      setFailed(false);
      setCreated(result.value);
    } else if (!isAtomCommandInterrupted(result)) {
      console.error("[connect] Could not make a code", squashAtomCommandFailure(result));
      setFailed(true);
    }
  };
  const createOnOpen = useEffectEvent(() => void create());
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- asks this computer for a one-time code once the address shows
  useEffect(() => queueMicrotask(createOnOpen), []);

  const url = created ? resolveDirectPairingUrl(`https://${hostname}`, created.credential) : null;
  return (
    <div data-matter-connect-address="" className="flex items-center gap-4 rounded-xl border p-3.5">
      <div className="flex size-30 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-white">
        {url ? (
          <QRCodeSvg
            value={url}
            size={116}
            level="M"
            marginSize={2}
            title={gt`Code that opens this machine on another device`}
          />
        ) : null}
      </div>
      <div className="flex min-w-0 flex-1 flex-col gap-1.5 text-sm">
        <p>
          <T>Scan this with your phone’s camera, or open this address on another device:</T>
        </p>
        <p data-broadcast-private className="font-medium break-all select-text">
          {hostname.split(".")[0]}
          <wbr />
          {hostname.slice(hostname.indexOf("."))}
        </p>
        {failed ? (
          <p className="text-xs text-destructive">
            <T>Matter couldn’t make a code. Try again.</T>
          </p>
        ) : created ? (
          <>
            <p
              data-broadcast-private
              data-matter-connect-code=""
              aria-label={gt`Code ${{ code: created.credential }}`}
              className="font-mono text-sm font-medium select-all"
            >
              {created.credential.match(/.{1,4}/g)?.map((group, index) => (
                // oxlint-disable-next-line react/no-array-index-key -- a code's groups never move
                <span key={index} className="me-1.5">
                  {group}
                </span>
              ))}
            </p>
            <p className="text-xs text-muted-foreground tabular-nums">
              {gt`Lets in one device, until ${{ time: formatShortTimestamp(DateTime.formatIso(created.expiresAt), timestampFormat) }}. Don’t share it.`}
            </p>
          </>
        ) : (
          <Skeleton shape="pill" className="h-3 w-40" />
        )}
        <div className="flex gap-2 pt-1">
          <Button
            size="sm"
            variant="outline"
            disabled={url === null}
            onClick={() => url !== null && copyToClipboard(url, undefined)}
          >
            {isCopied ? gt`Copied` : gt`Copy sign-in link`}
          </Button>
          <Button size="sm" variant="outline" onClick={() => void create()}>
            <T>New code</T>
          </Button>
        </div>
      </div>
    </div>
  );
}
