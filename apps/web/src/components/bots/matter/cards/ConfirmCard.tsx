import { connectorApproval } from "@t3tools/client-runtime/matter/bot-cards";
import { AuthAccessWriteScope } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { useEnvironmentScope } from "../../../../state/session";
import { Input } from "../../../ui/input";
import { use, useState } from "react";

import ChatMarkdown from "../../../ChatMarkdown";
import { TimelineRowCtx, type TimelineRowSharedState } from "../../../chat/timelineRowContext";
import { CardButton, CardField, CardFooter, type BotCardViewProps } from "./botCardParts";

/** Asks the user to approve one thing the bot is about to do. */
export function ConfirmCard(props: BotCardViewProps<"confirm">) {
  const canManage = useEnvironmentScope(props.environmentId, AuthAccessWriteScope);
  return <Confirmation {...props} canManage={canManage} />;
}

export function Confirmation({
  card,
  actions,
  busy,
  act,
  canManage,
}: BotCardViewProps<"confirm"> & { canManage: boolean }) {
  // Outside a timeline (the bots' inbox) there is no row context.
  const ctx = use(TimelineRowCtx) as TimelineRowSharedState | null;
  const { payload } = card;
  const connector = connectorApproval(payload);
  const rows = connector?.rows ?? payload.preview;
  const gt = useGT();
  const [secret, setSecret] = useState("");
  const typing = payload.secretAction && payload.secretAction !== "remove";
  const showField = typing && canManage && actions.includes("confirm");
  const waiting = busy !== null;
  return (
    <>
      <div data-mbc-body="">
        {connector ? (
          <div className="wrap-anywhere">
            <span className="font-medium">{connector.action}</span> · {connector.server}
          </div>
        ) : (
          <div data-mbc-markdown="">
            <ChatMarkdown
              text={
                payload.secretAction && !canManage
                  ? gt`Someone with permission to manage access on this machine can complete this credential request.`
                  : payload.body
              }
              cwd={undefined}
              threadRef={ctx?.threadRef ?? undefined}
            />
          </div>
        )}
        {showField || rows?.length ? (
          <div data-mbc-group="">
            {showField ? (
              <Input
                nativeInput
                type="password"
                autoComplete="new-password"
                aria-label={gt`Credential`}
                value={secret}
                disabled={waiting}
                onChange={(event) => setSecret(event.target.value)}
              />
            ) : null}
            {rows?.map((row) => (
              <CardField key={`${row.label}\u0000${row.value}`} label={row.label}>
                <span dir="auto">{row.value}</span>
              </CardField>
            ))}
          </div>
        ) : null}
        {connector ? (
          <details className="text-xs text-muted-foreground">
            <summary className="cursor-pointer py-1">{gt`Details`}</summary>
            <pre className="max-h-56 overflow-auto rounded-md bg-muted p-2 whitespace-pre-wrap wrap-anywhere select-text">
              {connector.details}
            </pre>
          </details>
        ) : null}
      </div>
      {actions.length > 0 ? (
        <CardFooter>
          {actions.includes("cancel") ? (
            <CardButton
              disabled={waiting}
              busy={busy === "cancel"}
              onClick={() => void act({ action: "cancel" })}
            >
              {payload.cancelLabel}
            </CardButton>
          ) : null}
          {actions.includes("confirm") && canManage && payload.alwaysLabel ? (
            <CardButton
              disabled={waiting}
              onClick={() => void act({ action: "confirm", alwaysAllow: true })}
            >
              {payload.alwaysLabel}
            </CardButton>
          ) : null}
          {actions.includes("confirm") && (!payload.secretAction || canManage) ? (
            <CardButton
              variant={payload.tone === "danger" ? "danger" : "primary"}
              disabled={waiting || (!!typing && !secret.trim())}
              busy={busy === "confirm"}
              onClick={() => {
                void act({ action: "confirm", ...(typing ? { secret } : {}) });
                setSecret("");
              }}
            >
              {payload.confirmLabel}
            </CardButton>
          ) : null}
        </CardFooter>
      ) : null}
    </>
  );
}
