import {
  cardFileName,
  contactText,
  contactVCard,
  telUrl,
} from "@t3tools/client-runtime/matter/bot-cards";
import { useGT } from "gt-react";

import { useCopyToClipboard } from "../../../../hooks/useCopyToClipboard";
import { CardButton, CardField, CardFooter, type BotCardViewProps } from "./botCardParts";
import { CardLinkButton, downloadText, hostOf } from "./botResultParts";

/** A person or business to reach: email, call, copy, or save it as a contact card (.vcf). */
export function ContactCard({ card }: BotCardViewProps<"contact">) {
  const gt = useGT();
  const p = card.payload;
  const { copyToClipboard, isCopied } = useCopyToClipboard();
  const emails = p.emails ?? [];
  const phones = (p.phones ?? []).map((phone) => ({ phone, tel: telUrl(phone) }));
  const firstTel = phones.find((entry) => entry.tel)?.tel;
  return (
    <>
      <div data-mbc-body="">
        <div data-mbc-fields="">
          {emails.length > 0 ? (
            <CardField label={gt({ context: "email addresses" })`Email`}>
              <span data-mbc-stack="">
                {emails.map((email) => (
                  <a key={email} data-mbc-inline-link="" href={`mailto:${email}`} dir="ltr">
                    {email}
                  </a>
                ))}
              </span>
            </CardField>
          ) : null}
          {phones.length > 0 ? (
            <CardField label={gt({ context: "phone numbers" })`Phone`}>
              <span data-mbc-stack="">
                {phones.map(({ phone, tel }) =>
                  tel ? (
                    <a key={phone} data-mbc-inline-link="" href={tel} dir="ltr">
                      {phone}
                    </a>
                  ) : (
                    <span key={phone} dir="ltr">
                      {phone}
                    </span>
                  ),
                )}
              </span>
            </CardField>
          ) : null}
          {p.address ? (
            <CardField label={gt({ context: "a street address" })`Address`}>
              <span dir="auto">{p.address}</span>
            </CardField>
          ) : null}
          {p.website ? (
            <CardField label={gt({ context: "a web site" })`Website`}>
              <a
                data-mbc-inline-link=""
                href={p.website}
                target="_blank"
                rel="noopener noreferrer"
                dir="ltr"
              >
                {hostOf(p.website)}
              </a>
            </CardField>
          ) : null}
          {p.notes ? (
            <CardField label={gt({ context: "notes about a contact" })`Notes`}>
              <span dir="auto">{p.notes}</span>
            </CardField>
          ) : null}
        </div>
      </div>
      <CardFooter
        leading={
          <CardButton variant="quiet" onClick={() => copyToClipboard(contactText(p), undefined)}>
            {isCopied
              ? gt({ context: "the contact was copied" })`Copied`
              : gt({ context: "button that copies a contact's details" })`Copy`}
          </CardButton>
        }
      >
        {emails[0] ? (
          <CardLinkButton href={`mailto:${emails[0]}`}>
            {gt({ context: "button that writes an email to this contact" })`Email`}
          </CardLinkButton>
        ) : null}
        {firstTel ? (
          <CardLinkButton href={firstTel}>
            {gt({ context: "button that phones this contact" })`Call`}
          </CardLinkButton>
        ) : null}
        <CardButton
          variant="primary"
          onClick={() =>
            downloadText(
              cardFileName(p.name, "contact", "vcf"),
              contactVCard(p),
              "text/vcard;charset=utf-8",
            )
          }
        >
          {gt`Save contact`}
        </CardButton>
      </CardFooter>
    </>
  );
}
