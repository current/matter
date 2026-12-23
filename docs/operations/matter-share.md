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

1. Have `matter.pm` as a zone in the Cloudflare account that will run the service. The free plan is enough to start.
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

Then share a page from Matter, open it in a private window, stop sharing it and check that it is gone.

To go back, run `pnpm dlx wrangler@4.177.0 rollback` in `infra/share`. Stored pages stay.

## Reports and abuse

```sh
export MATTER_SHARE_ADMIN_TOKEN=...
pnpm --filter @t3tools/share admin reports
pnpm --filter @t3tools/share admin disable-page <page>
pnpm --filter @t3tools/share admin disable-account <account>
```

Run `admin` alone for every command. A page that is turned off stops opening at once and can't be published again. Its owner still sees it as shared in Matter until the next edit, which says why it failed.

## Limits

One account can have 100 pages and 30 MB, publish 120 times an hour and 600 times a day. They are in `LIMITS` in `infra/share/src/env.ts`.

On the Workers free plan a visit costs one Worker request and one Durable Object request, and each has 100,000 a day. A publish writes about ten rows out of 100,000 a day. All pages together have 5 GB. Past a limit Cloudflare refuses requests until midnight UTC: pages don't open, publishing fails and Matter says so. Nothing is billed. Move to Workers Paid, 5 dollars a month, when visits pass about 70,000 a day or stored pages pass 4 GB. Check Cloudflare's current prices first.

## Backups and deletion

Cloudflare keeps 30 days of recovery points for each page and account, and there is no other copy. They exist for repairing the service. The original of every page is on its owner's computer, which publishes it again on the next edit.

`admin delete-account <account>` deletes everything an account shared. To close the service, first ship a build without `MATTER_SHARE_URL`, tell people, then delete the Worker together with its Durable Objects.
