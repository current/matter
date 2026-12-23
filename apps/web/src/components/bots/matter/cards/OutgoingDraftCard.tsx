// Adapted from Rakazo for Matter. Apache-2.0, see matter/NOTICE.
import type { ReactNode } from "react";
import { useGT } from "gt-react";
import { EllipsisIcon } from "lucide-react";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../../../ui/menu";
import { CardButton, CardFooter, type BotCardViewProps } from "./botCardParts";
import { CardSendRules, type useSendRules } from "./CardSendRules";

export function OutgoingDraftCard({
  card,
  actions,
  act,
  busy,
  sending,
  rules,
  onEdit,
  children,
}: Pick<BotCardViewProps<"email_draft" | "message_draft">, "card" | "actions" | "act" | "busy"> & {
  sending: boolean;
  rules: ReturnType<typeof useSendRules>;
  onEdit: () => void;
  children: ReactNode;
}) {
  const gt = useGT();
  const waiting = busy !== null || sending;
  const can = (action: (typeof actions)[number]) => actions.includes(action);
  return (
    <>
      {children}
      {can("send") ? <CardSendRules card={card} rules={rules} disabled={waiting} /> : null}
      {actions.length ? (
        <CardFooter>
          {can("send") ? (
            <CardButton
              variant="primary"
              disabled={waiting}
              busy={busy === "send" || sending}
              onClick={() => void act({ action: "send", ...rules.flags })}
            >
              {card.state === "failed"
                ? gt({ context: "button that sends a message again" })`Send again`
                : gt`Approve and send`}
            </CardButton>
          ) : can("save_draft") ? (
            <CardButton
              variant="primary"
              disabled={waiting}
              busy={busy === "save_draft"}
              onClick={() => void act({ action: "save_draft" })}
            >{gt`Save as draft in the mailbox`}</CardButton>
          ) : null}
          {can("discard") ? (
            <CardButton
              disabled={waiting}
              busy={busy === "discard"}
              onClick={() => void act({ action: "discard" })}
            >{gt`Cancel`}</CardButton>
          ) : null}
          {can("reopen") ? (
            <CardButton
              disabled={waiting}
              busy={busy === "reopen"}
              onClick={() => void act({ action: "reopen" })}
            >
              {gt({ context: "button that opens an expired draft again" })`Reopen`}
            </CardButton>
          ) : null}
          {can("edit") ? (
            <CardButton data-mbc-edit-start="" disabled={waiting} onClick={onEdit}>
              {gt({ context: "verb, button that edits a draft" })`Edit`}
            </CardButton>
          ) : null}
          {can("send") && can("save_draft") ? (
            <Menu>
              <MenuTrigger
                render={
                  <CardButton data-mbc-icon="" aria-label={gt`More actions`} disabled={waiting} />
                }
              >
                <EllipsisIcon aria-hidden />
              </MenuTrigger>
              <MenuPopup align="start">
                <MenuItem onClick={() => void act({ action: "save_draft" })}>
                  {gt`Save as draft in the mailbox`}
                </MenuItem>
              </MenuPopup>
            </Menu>
          ) : null}
        </CardFooter>
      ) : null}
    </>
  );
}
