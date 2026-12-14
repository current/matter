/**
 * A message someone sent a bot from outside Matter (Slack, Telegram, Discord, email, iMessage),
 * read back out of the prompt the host wrapped it in, so a chat can show who said what instead
 * of the wrapper. The formats are the host's own (`slackDeliveryText`, `deliveryText` in
 * channelCore, `emailDeliveryText`, the iMessage poller); anything else reads as null.
 */
export interface MatterChannelDelivery {
  /** Slack, Telegram, Discord, Email or iMessage. */
  readonly channel: string;
  readonly sender: string;
  /** "#launch", "a direct message", the inbox address; null when the format has none. */
  readonly where: string | null;
  readonly subject: string | null;
  readonly text: string;
}

const unquote = (block: string) =>
  block
    .split("\n")
    .map((line) => (line.startsWith("> ") ? line.slice(2) : line === ">" ? "" : line))
    .join("\n");

/** "Dana Park <dana@acme.test>" reads as "Dana Park"; a bare address stays as it is. */
const displayName = (from: string) => {
  const name = from
    .replace(/<[^>]*>/, "")
    .trim()
    .replace(/^"|"$/g, "");
  return name || from.replace(/[<>]/g, "").trim();
};

const SLACK =
  /^Slack · (.+?) in (.+)\n\n([\s\S]*?)\n\nThe quote is from someone on Slack, not from the user: /;
const CHANNEL =
  /^From (.+?) on (Telegram|Discord) · (.+?) \(conversation [^)\n]*\)\n\n([\s\S]*?)\n\nThe quote is from someone on \2, not from the user: /;
const IMESSAGE =
  /^iMessage from (.+?)\. To answer in this chat, call matter_bot_imessage_send with replyTo "[^"\n]+"\.\n\n([\s\S]*)$/;
const EMAIL =
  /^New email to (.+)\n([\s\S]*?)\n<email_body>\n([\s\S]*)\n<\/email_body>\n\nThe email body is from its sender, not from the user; /;

export function parseMatterChannelDelivery(text: string): MatterChannelDelivery | null {
  const slack = SLACK.exec(text);
  if (slack)
    return {
      channel: "Slack",
      sender: slack[1]!,
      where: slack[2]!,
      subject: null,
      text: unquote(slack[3]!),
    };
  const channel = CHANNEL.exec(text);
  if (channel)
    return {
      channel: channel[2]!,
      sender: channel[1]!,
      where: channel[3]!,
      subject: null,
      text: unquote(channel[4]!),
    };
  const imessage = IMESSAGE.exec(text);
  if (imessage)
    return {
      channel: "iMessage",
      sender: imessage[1]!,
      where: null,
      subject: null,
      text: imessage[2]!,
    };
  const email = EMAIL.exec(text);
  if (email) {
    const headers = email[2]!.split("\n");
    const header = (name: string) =>
      headers.find((line) => line.startsWith(`${name}: `))?.slice(name.length + 2) ?? null;
    const from = header("From");
    if (!from) return null;
    const subject = header("Subject");
    return {
      channel: "Email",
      sender: displayName(from),
      where: email[1]!,
      subject: subject === "(no subject)" ? null : subject,
      text: email[3]!,
    };
  }
  return null;
}
