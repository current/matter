import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";

import * as AccountEmails from "../accounts/AccountEmails.ts";
import * as MatterDnsRecords from "../environments/MatterDnsRecords.ts";

const ALERT_SHARE = 0.7;
/** Clearly below the alert, so a count that hovers around it doesn't mail every hour. */
const REARM_SHARE = 0.65;

/**
 * Mails `RELAY_ALERT_EMAIL` once each time the zone's DNS records pass 70% of its limit. The file
 * that remembers it is written only after the mail went out, so a failed one is sent an hour later.
 */
export const check = Effect.fn("relay.dns_record_alert.check")(
  function* (directory: string) {
    const quota = yield* MatterDnsRecords.MatterDnsRecords.use((records) => records.usage);
    if (quota === null) return;
    const fs = yield* FileSystem.FileSystem;
    const sentFile = `${directory}/dns-record-alert-sent`;
    if (quota.used < quota.limit * REARM_SHARE) return yield* fs.remove(sentFile, { force: true });
    if (quota.used <= quota.limit * ALERT_SHARE || (yield* fs.exists(sentFile))) return;

    yield* Effect.logWarning("DNS records passed 70% of the zone's limit", quota);
    const to = Option.getOrUndefined(
      yield* Config.option(Config.NonEmptyString("RELAY_ALERT_EMAIL")),
    );
    if (to === undefined) return;
    yield* AccountEmails.AccountEmails.use((emails) =>
      emails.sendNotice({
        to,
        subject: `Matter Connect: ${quota.used} of ${quota.limit} DNS records used`,
        text: `Each linked computer needs one DNS record. ${quota.used} of the zone's ${quota.limit} are in use.

From 80% on, the relay frees the records of computers that are away, longest away first. They get the same address again when they return. When only 10 are left, new computers can't be linked. Linked ones keep working.

To make room, delete records in the zone that nothing uses, or move the zone to a Cloudflare plan with a higher limit.

You get this mail once. It comes again only after use has dropped below 65% and risen past 70%.`,
      }),
    );
    yield* fs.writeFileString(sentFile, "", { mode: 0o600 });
  },
  Effect.catch((error) =>
    Effect.logWarning("Could not check or send the DNS record alert", { error: String(error) }),
  ),
);
