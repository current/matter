# Shared pages on share.matter.pm

`infra/share` is a Cloudflare Worker that hosts the pages people share from Matter. Only a person's **Create link** puts a page there. Nothing on `matter.pm` itself, or on a host that signs anyone in, ever serves what a user made.

## Who may publish

The service trusts one thing: a token the Matter Connect relay signs with its mint key.

| Claim | Value                                                                     |
| ----- | ------------------------------------------------------------------------- |
| `iss` | the relay's origin, `https://connect.matter.pm`                           |
| `aud` | the service's own origin, `https://share.matter.pm`                       |
| `sub` | the account's ID in Clerk                                                 |
| `env` | the computer's ID                                                         |
| `key` | the computer's public key, which must also sign each request, for one use |

The relay gives this token only to a linked computer that proves its key, after it has checked the account with Clerk (issuer `https://clerk.matter.pm`). The service never sees a Clerk token and refuses one, and it refuses the relay's own `t3-code-relay` audience. So there is no second Clerk JWT template to make: `t3-relay` stays the only one. The account owns a page. The computer is recorded so that its links can be told apart.

Keep `share.matter.pm` out of Clerk's [allowed subdomains](./02_connect-setup.md#allowed-subdomains), allowed origins and redirect lists, so a shared page can never act on someone's sign-in.

## Set it up once

1. Have `matter.pm` as a zone in the Cloudflare account that will run the service. The free plan is enough to try it. [Which plan](#which-plan) says why the launch needs Workers Paid.
2. Make an API token for that account with **Workers Scripts: Edit** on the account, and **Workers Routes: Edit** and **DNS: Edit** on the zone.
3. On the relay's machine, print the public half of its mint key:

   ```sh
   openssl pkey -in "$RELAY_DATA_DIR/cloud-mint.pem" -pubout
   ```

4. Deploy (below). The first deploy adds the DNS record for `share.matter.pm` itself, a proxied record that points at the Worker. Remove any other record with that name first.
5. Set the admin token, a long random value that you keep in a password manager:

   ```sh
   cd infra/share && pnpm dlx wrangler@4.177.0 secret put ADMIN_TOKEN
   ```

6. On the relay, set `RELAY_SHARE_ORIGIN=https://share.matter.pm` and restart it. Until then it hands out no share tokens. Check that its `CLERK_WEBHOOK_SIGNING_SECRET` is set too: the `user.deleted` webhook is what deletes a deleted account's pages.
7. Have mail to `abuse@matter.pm` and `support@matter.pm` reach someone. Reports from the form don't send mail. Read them with the admin command.
8. Publish `infra/share/legal/terms.md` and `infra/share/legal/privacy.md` at `matter.pm/terms` and `matter.pm/privacy`. The service sends visitors there.
9. Build Matter with `MATTER_SHARE_URL=https://share.matter.pm` beside the four [Connect values](./02_connect-setup.md#public-application-configuration). Without it, or without Connect, a build offers no hosted links. A running server reads the same name from its environment.

## Deploy

| Name                             | What it is                                                           |
| -------------------------------- | -------------------------------------------------------------------- |
| `MATTER_SHARE_RELAY_ISSUER`      | the relay's origin                                                   |
| `MATTER_SHARE_RELAY_PUBLIC_KEYS` | its public mint key in PEM, or the old and the new one in a rotation |
| `CLOUDFLARE_ACCOUNT_ID`          | the account to deploy to                                             |
| `CLOUDFLARE_API_TOKEN`           | the token from step 2                                                |

```sh
pnpm --filter @t3tools/share run deploy --dry-run   # builds only, needs no Cloudflare values
pnpm --filter @t3tools/share run deploy
```

Matter prepares a page on the computer that shares it, and the service checks the parts and stores the finished page. The format is `packages/shared/src/matterHostedPage.ts`. When it changes, deploy the service before you release the Matter that sends the new one.

Then share a page from Matter, open it in a private window, stop sharing it and check that it is gone.

### Check on the deployed Worker

Local runs have no limits on memory or processor time, so these are only known once it is deployed. Do them before the first release that offers hosted links, and again after a change to `infra/share` or to the page format.

1. **The largest upload.** Share an HTML page with about 2.9 MB of pictures in it, which uploads about 7 MB, then open it. Send one of just under 12 MB too, the most the service takes. Both must answer 200, and the Worker's **Metrics → Errors by outcome** must show no `Exceeded memory limit` and no `Exceeded CPU limit`. A Worker and an object have 128 MB each.
2. **Processor time.** Read the CPU time of those requests, and of an ordinary page, under **Metrics**. The numbers to compare with are under [Limits](#which-plan).
3. **Slow connections.** Upload a page at a few bytes a second (`curl --limit-rate`), and open the largest page and stop reading it. In the metrics of the Durable Objects, the duration must not grow while either one waits. The upload must end with 503 after a minute. One that sends its headers and then nothing must end with 503 after about 5 seconds, unless Cloudflare refuses it earlier.
4. **Many large pages at once.** Share ten different pages with about 2.9 MB of pictures each, from four accounts, since a new one has room for three. Open all ten from slow connections and hold them open together. Readers of the same page share one copy of it in memory, so ten readers of one page would not show a problem. Other pages must still open, and there must be no `Exceeded memory limit`.
5. **Space.** `admin space` must show what the pages shared so far were given, and `of` must be what `SPACE_BYTES` says.
6. **A full service.** Deploy once with `SPACE_BYTES` at 65536. The first account can share a small page, a second account's is refused as full, and stopping the first one works. Then deploy again with the real value.

To go back, run `pnpm dlx wrangler@4.177.0 rollback` in `infra/share`. Stored pages stay.

## Reports and abuse

```sh
export MATTER_SHARE_ADMIN_TOKEN=...
pnpm --filter @t3tools/share admin reports
pnpm --filter @t3tools/share admin disable-page <page>
pnpm --filter @t3tools/share admin disable-account <account>
```

`reports` lists each reported page once, with how many reports it has and the newest five. A page keeps up to 20 and an account 200, and past that the page with the most gives one up, so junk about some pages never hides another. Reports go when their page ends.

Run `admin` alone for every command. A page that is turned off stops opening at once and can't be published again. The pages of an account that is turned off end for good after 30 days, which `admin account <account>` shows as `pagesEndAt`. `enable-account` brings them back until then. Its owner still sees it as shared in Matter until the next edit, which says why it failed.

## Limits

One account can have 100 pages and 50 MB, but only 20 MB in the week after it first shares a page. It can publish 120 times an hour and 600 times a day. Space counts the page as stored, which is about three times what its author wrote, because it also holds the source and the download. They are in `LIMITS` in `infra/share/src/env.ts`.

On the Workers free plan a visit costs one Worker request and one Durable Object request, and each has 100,000 a day. A visit reads the stored page back and renders nothing. Publishing or ending a page writes about five rows out of 100,000 a day. Visits, lists and refused requests write none. Past a limit Cloudflare refuses requests until midnight UTC: pages don't open, publishing fails and Matter says so. Nothing is billed.

Durable Objects also have 13,000 GB-seconds a day, which is about 29 hours of one object at work. So the Worker does all the waiting: it takes an upload whole before the account's object gets it, and takes a page whole from its object before the visitor gets the first byte. An upload has a minute, and ends early when nothing comes for 5 seconds. Uploads still arriving can hold 48 MB of a Worker's memory together and 16 MB for one account, counting only what has arrived. An account that is turned off is refused before its upload is read.

All pages together have 5 GB. New pages and larger edits stop at 4 GB (`SPACE_BYTES` in `wrangler.jsonc`), because ending a page has to write too and can't once the storage is full. Accounts get space in steps, by the megabyte once they have more than one, so `admin space` shows a little more than is stored. An address that ended keeps an 8 KB marker for good, so nobody can publish there again, and it counts. Ending a page deletes the page first and writes the marker after that.

### When space runs low

About 75 accounts that use all they may, or 190 new ones, fill the 4 GB. Then nobody can share a new page, so have something tell you well before that. `admin space 75` fails when more than 75% is given out. Run it every hour on a machine that is always on and mails what its scheduled jobs print, such as the relay's:

```sh
# crontab -e, with MAILTO, MATTER_SHARE_ADMIN_TOKEN and the path to a checkout set at the top
17 * * * * cd "$MATTER" && out=$(pnpm --filter @t3tools/share admin space 75 2>&1) || echo "$out"
```

It also reports when the service doesn't answer. Test it once with `admin space 0`. When it reports:

1. `admin space` lists the 20 accounts that have the most, and `admin account <account>` lists what one shares.
2. Turn off the ones that abuse it. `disable-account` keeps their space for 30 days. To have it at once, run `delete-account` after it: that ends every page for good, and the account stays off.
3. If the accounts are honest, move to Workers Paid and raise `SPACE_BYTES`.

### Which plan

**Use Workers Paid for the launch.** The free plan is enough to try the service out, and for ordinary pages, but not for the largest ones.

Cloudflare gives [a request 10 ms of processor time on the free plan](https://developers.cloudflare.com/workers/platform/limits/#cpu-time) and 30 seconds on Workers Paid. It ends a Worker that keeps going over with error 1102. [An object has 30 seconds on both plans](https://developers.cloudflare.com/durable-objects/platform/limits/), so checking and putting together a page is not what runs out. Taking the upload in is. Measured with workerd on a development machine:

| Page                       | Upload | Publish, Worker only | Publish, with the objects | Open, with the objects |
| -------------------------- | ------ | -------------------- | ------------------------- | ---------------------- |
| a page of text             | 10 KB  | 0.9 ms               | 2.5 ms                    | 0.6 ms                 |
| a 255 KB table             | 0.8 MB | 1.8 ms               | 8 ms                      | 0.9 ms                 |
| 2.9 MB of pictures in HTML | 6.9 MB | 9.5 ms               | 70 ms                     | 6 ms                   |

A page near the 12 MB limit takes longer in proportion. Cloudflare's own numbers can differ, which is why the check above reads them there. Workers Paid is 5 dollars a month and also lifts the daily ceilings. It bills what passes the included amounts, so set a [spending limit](https://developers.cloudflare.com/workers/platform/spend-management/) with it. Storage has no fixed end there, so raise `SPACE_BYTES` when `admin space` comes near it. Check Cloudflare's current prices first.

### Floods

The free plan has no way to give one account less than the whole day's requests, so someone determined can use them up until midnight UTC, and Stop sharing fails for everyone until then. The per-address limits in `wrangler.jsonc` refuse floods, but only after Cloudflare has counted each request. The zone's one free rate limiting rule blocks them before that. Set it under **Security → Security rules** for `matter.pm`:

- **If** the URI path starts with `/v1/pages`
- **When** one IP address makes more than 20 requests in 10 seconds
- **Then** block for 10 seconds

The free rule can match the path only, not the host, so it covers every host of the zone. Check first that nothing else there serves `/v1/pages`. A computer that is blocked tries again within 15 minutes. The rule slows one address down and does nothing against many. Workers Paid is what removes the daily ceiling.

## Backups and deletion

Cloudflare keeps 30 days of recovery points for each page and account, and there is no other copy. They exist for repairing the service. The original of every page is on its owner's computer, which publishes it again on the next edit.

`admin delete-account <account>` deletes everything an account shared. An account that was turned off stays off.

To close the service:

1. Ship a build without `MATTER_SHARE_URL` and tell people.
2. Delete the Worker together with its Durable Objects.
3. Unset `RELAY_SHARE_ORIGIN` on the relay and restart it. The relay asks the service to erase the pages of every account that is deleted. With the origin still set and nobody answering, it deletes the rest of the account but retries that step for good, and never sends the message that says the account is gone.
