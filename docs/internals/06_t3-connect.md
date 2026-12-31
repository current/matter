# T3 Connect

[Setup](../operations/02_connect-setup.md) · [Environment authorization](04_environment-auth.md)

The relay brokers access. Clients redeem one-use DPoP-bound grants directly with the host.
Regular traffic goes through the tunnel. Only [automation webhooks](../../infra/relay/src/hooks/HookForwarder.ts)
are forwarded. Verify them at the host. Keep bodies and tokens out of traces.
Offline holding is opt-in and ordered per link.

## Trust boundaries

- Bind [relay proofs](../../apps/server/src/cloud/CloudLink.ts) to the environment, linked user
  and operation. Check expiry and replay. Verify signed replies against nonce and client key.
  Only contact managed allocations, never follow redirects or accept caller-supplied origins.
- With `requireConnectDeviceApproval` enabled (off by default), new device keys need approval
  from a holder of `access:write`. Revoking a key invalidates its sessions and pending grants.
- [Outage renewal](../../apps/server/src/cloud/ConnectRenewal.ts) is allowed only within a day of
  relay approval. The host must independently confirm relay failure, a connected tunnel,
  the last unrevoked device session with its proof key and a live Clerk token from the same
  sign-in. Send the plain Clerk token only through the HTTPS tunnel, never via LAN.
- Direct pairing from Connect binds the code to the session key. Remove these routes on
  sign-out or account change. Keep the primary listener loopback. The [private listener](../../apps/server/src/environment/PrivateNetworkListener.ts)
  restricts Linux VMs to tailnet because private networks can include other tenants.

## Mint key rotation

Ship [manifest support](../../apps/server/src/cloud/CloudMintKeys.ts) first. Preserve every signed
generation for idle hosts. Publish both keys under the old signature, wait for adoption, switch
signing, then retire the old key with the new signature. Switching cuts off incompatible builds.
Never retire the last key a host can verify.

Once retirement is sent, sign for that host only with retained keys even if the response was lost.
New links must pin a trusted successor directly. Unknown keys during rollout need retryable errors,
including webhook retries with the same delivery ID. Held deliveries are signed again on send.

## Link lifetime

<<<<<<< refs/up/ours
- CLI authorization, desired exposure, and a running connector have separate lifetimes: linking can
  record intent while stopped, and logout revokes cloud credentials without uninstalling the
  background service.
- Normal CLI shutdown releases its paid tunnel while keeping the hostname reservation and allocation
  record (so the environment shows offline rather than unauthorized). Client-installed links and
  update handoffs retain the tunnel across shutdown so updates do not pay DNS/routing propagation
  delay.
- Every allocation mutation bumps its `generation`. Unlink commits authorization revocation before
  external teardown, and release/reclamation lock on the claimed generation so delayed cleanup never
  deletes a tunnel reused by a concurrent restart or relink
  ([`ManagedEndpointProvider.ts`](../../infra/relay/src/environments/ManagedEndpointProvider.ts)).
- Idle tunnel reclamation deletes only tunnels whose host has registered recovery (and never
  unallocated orphans) so hosts that cannot self-heal are left alone.
- The standalone relay also frees the DNS record of a computer that has been away for two weeks, or
  sooner (longest away first) once 80% of the zone's record quota is used: that quota, not the
  tunnel quota, caps how many computers can be linked
  ([`MatterDnsRecords.ts`](../../infra/relay/src/environments/MatterDnsRecords.ts)). The hostname
  never changes. A resolver asked about a freed name remembers "not found" for 30 minutes, which
  Cloudflare's free plan can't lower, so nobody may ask early: the relay looks tunnel names up at the
  zone's own nameservers, and answers a returning host only once they show the new record.

## Host requests

`t3 connect --for <email>` lets a host wait for approval after the CLI exits. The usual device
grant expires too soon for unattended setup and would sign the host into the account.

The relay matches a verified account address and binds approval to the host key the user saw.
The displayed code helps the user identify the machine. It grants no access. The relay consumes
the approval once, before the normal link operation. If that attempt fails, the user must approve
a new request. This keeps a past approval from restoring a link after the user removes it.

Postgres caches verified address digests across Worker isolates for listing requests. A removed
address can briefly show a request, so approve and reject always check Clerk again.

A rejection, cancellation or early expiry must not refund the network’s daily budget. The relay
uses a recipient-specific HMAC of the IPv4 address or IPv6 /64 so it can count repeat requests
without storing the IP or identifying the same network across accounts. At capacity, a new
request displaces the oldest pending request from the largest group, counting the arrival and
breaking ties against its own group. This keeps one network from reserving every slot. Many
distinct networks can still displace each other.

## T3 Chat plan cap link

T3 Chat uses WorkOS rather than Clerk, so accounts link by user consent via a shared secret. T3 Chat
owns the link and plan state; the relay stores no copy and queries T3 Chat only when an account hits
its default cap for a new environment, failing closed to the default cap without disrupting existing
slots.

## OAuth traps

- Interactive clients use Clerk session-template JWTs; the headless CLI uses a public PKCE OAuth
  client with no secret. The relay must accept both.
- Loopback CLI login starts on the hosted `/connect` page so sign-in finishes before Clerk's
  authorize endpoint (going straight to authorize drops parameters across sign-in redirects).
- SSH and headless sessions use Clerk's OAuth device authorization grant directly against Clerk's
  token endpoint, which must stay enabled on the CLI OAuth application.
||||||| refs/up/base
- CLI authorization, desired exposure, and a running connector have separate lifetimes: linking can
  record intent while stopped, and logout revokes cloud credentials without uninstalling the
  background service.
- Normal CLI shutdown releases its paid tunnel while keeping the hostname reservation and allocation
  record (so the environment shows offline rather than unauthorized). Client-installed links and
  update handoffs retain the tunnel across shutdown so updates do not pay DNS/routing propagation
  delay.
- Every allocation mutation bumps its `generation`. Unlink commits authorization revocation before
  external teardown, and release/reclamation lock on the claimed generation so delayed cleanup never
  deletes a tunnel reused by a concurrent restart or relink
  ([`ManagedEndpointProvider.ts`](../../infra/relay/src/environments/ManagedEndpointProvider.ts)).
- Idle tunnel reclamation deletes only tunnels whose host has registered recovery (and never
  unallocated orphans) so hosts that cannot self-heal are left alone.

## Host requests

`t3 connect --for <email>` lets a host wait for approval after the CLI exits. The usual device
grant expires too soon for unattended setup and would sign the host into the account.

The relay matches a verified account address and binds approval to the host key the user saw.
The displayed code helps the user identify the machine. It grants no access. The relay consumes
the approval once, before the normal link operation. If that attempt fails, the user must approve
a new request. This keeps a past approval from restoring a link after the user removes it.

Postgres caches verified address digests across Worker isolates for listing requests. A removed
address can briefly show a request, so approve and reject always check Clerk again.

A rejection, cancellation or early expiry must not refund the network’s daily budget. The relay
uses a recipient-specific HMAC of the IPv4 address or IPv6 /64 so it can count repeat requests
without storing the IP or identifying the same network across accounts. At capacity, a new
request displaces the oldest pending request from the largest group, counting the arrival and
breaking ties against its own group. This keeps one network from reserving every slot. Many
distinct networks can still displace each other.

## T3 Chat plan cap link

T3 Chat uses WorkOS rather than Clerk, so accounts link by user consent via a shared secret. T3 Chat
owns the link and plan state; the relay stores no copy and queries T3 Chat only when an account hits
its default cap for a new environment, failing closed to the default cap without disrupting existing
slots.

## OAuth traps

- Interactive clients use Clerk session-template JWTs; the headless CLI uses a public PKCE OAuth
  client with no secret. The relay must accept both.
- Loopback CLI login starts on the hosted `/connect` page so sign-in finishes before Clerk's
  authorize endpoint (going straight to authorize drops parameters across sign-in redirects).
- SSH and headless sessions use Clerk's OAuth device authorization grant directly against Clerk's
  token endpoint, which must stay enabled on the CLI OAuth application.
=======
- Restart with `renewOnly`. Only explicit linking can restore a removed link. Refuse active ID
  reassignment to another key. Match removal to `linkedAt`. Revoke access before external teardown.
  Fence [cleanup](../../infra/relay/src/environments/ManagedEndpointProvider.ts) by allocation
  generation. Reclaim idle tunnels only for hosts that registered recovery.
- Normal CLI shutdown releases the tunnel but reserves the hostname. Preserve tunnels during
  updates and for client-installed links. Logout must leave the service installed.
- Host request codes identify machines only. Recheck verified email on decisions. Bind approval
  to the displayed host key and approving account even if the address moves. Consume before
  linking. Failure needs fresh approval. Rejection and expiry never refund network limits.
- Browser login starts at hosted `/connect` to preserve parameters. Headless CLI uses Clerk device
  authorization. Keep both session-template and CLI OAuth support.
- T3 Chat owns plan state. Failure keeps the default cap without disrupting existing slots.
>>>>>>> refs/up/theirs
