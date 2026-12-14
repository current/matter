import {
  MATTER_BOT_EMAIL_ATTACHMENT_MAX_COUNT,
  MATTER_BOT_EMAIL_ATTACHMENT_MAX_TOTAL_BYTES,
  matterBotEmailDraftSupports,
  type MatterBotEmailDraftAttachment,
  type MatterBotEmailDraftSource,
} from "@t3tools/contracts";

const ADDRESS = /^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$/;

export const isEmailAddress = (value: string) => value.length <= 320 && ADDRESS.test(value);

/** Addresses typed into one field, split on commas, semicolons and spaces; `Name <a@b.c>` keeps the address. */
export function parseAddressList(text: string): readonly string[] {
  return text
    .replace(/[^<>,;]*<([^<>\s]+)>/g, " $1 ")
    .split(/[\s,;]+/)
    .map((part) => part.trim())
    .filter((part) => part.length > 0);
}

export interface EmailDraftFields {
  readonly to: string;
  readonly cc: string;
  readonly bcc: string;
  readonly subject: string;
  readonly text: string;
  readonly attachments: readonly MatterBotEmailDraftAttachment[];
}

export type EmailDraftProblem =
  | { readonly kind: "no_recipient" }
  | { readonly kind: "one_recipient" }
  | { readonly kind: "bad_address"; readonly address: string }
  | { readonly kind: "too_many_files" }
  | { readonly kind: "too_large" }
  | { readonly kind: "no_text" };

/** The first thing that keeps an edited email from saving, or null. Mirrors the host's checks. */
export function emailDraftProblem(
  from: MatterBotEmailDraftSource,
  fields: EmailDraftFields,
): EmailDraftProblem | null {
  const supports = matterBotEmailDraftSupports(from);
  const to = parseAddressList(fields.to);
  const others = [
    ...(supports.cc ? parseAddressList(fields.cc) : []),
    ...(supports.bcc ? parseAddressList(fields.bcc) : []),
  ];
  if (to.length === 0) return { kind: "no_recipient" };
  if (to.length > supports.maxTo) return { kind: "one_recipient" };
  const bad = [...to, ...others].find((address) => !isEmailAddress(address));
  if (bad) return { kind: "bad_address", address: bad };
  const problem = attachmentProblem(fields.attachments);
  if (problem) return problem;
  if (fields.text.trim().length === 0) return { kind: "no_text" };
  return null;
}

export function attachmentProblem(
  files: readonly Pick<MatterBotEmailDraftAttachment, "size">[],
): EmailDraftProblem | null {
  if (files.length > MATTER_BOT_EMAIL_ATTACHMENT_MAX_COUNT) return { kind: "too_many_files" };
  if (files.reduce((sum, file) => sum + file.size, 0) > MATTER_BOT_EMAIL_ATTACHMENT_MAX_TOTAL_BYTES)
    return { kind: "too_large" };
  return null;
}

/** Room left for more files on a draft, in bytes. */
export const attachmentBytesLeft = (
  files: readonly Pick<MatterBotEmailDraftAttachment, "size">[],
) =>
  Math.max(
    0,
    MATTER_BOT_EMAIL_ATTACHMENT_MAX_TOTAL_BYTES - files.reduce((sum, f) => sum + f.size, 0),
  );
