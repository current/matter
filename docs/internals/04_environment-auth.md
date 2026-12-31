# Environment authentication

[The environment](../../SECURITY.md) owns authorization. Neither a [relay](06_t3-connect.md)
login nor a socket handshake authorizes an RPC. Check each method in
[RpcAuthorization](../../apps/server/src/auth/RpcAuthorization.ts).

## Scoped sessions and delegation

- Exchange can only narrow grants. Ignore retired scopes, reject empty results before consuming
  a link and never expand stored grants on upgrade. Preserve legacy scopes alongside exact permissions.
- Issuing credentials requires `access:write` **and every delegated scope**, including guest reads
  and, for a full-access guest link, `orchestration:operate`.
  Revocation and Connect device approval need only `access:write`. Execution scopes already confer
  OS-user authority. Return raw credentials only on creation.
- Device keys group listings across environments but prove nothing about another host.
  Revoke only on confirmed hosts, covering all sessions bound to that key there.
- Invalid DPoP proofs never fall back to bearer. Keep RPC tickets proof-bound. Never put
  long-lived credentials in URLs. Only send upgrade headers on verified direct routes when
  pending connections can be cancelled on network change. Start ticket fallback concurrently.
  Plain pairings renew in place. CLI and Connect sessions cannot self-renew.
- Saving or using a secret reference requires `providers:manage` in addition to the method grant.
  Hide the picker without it. Plain typed answers need only the method grant.
- Saving project scripts requires both `settings:write` and
  `orchestration:operate` on every path. Keep gate scripts out of MCP scheduling.

## Non-standard principals

- [Guest shares](../../apps/server/src/guest/GuestShareService.ts) never authorize sessions, RPC,
  sockets or MCP. Require the active share and a hostname still served by Connect.
  Closing, replacing or archiving invalidates every token.
- A full-access share acts only through its own guest routes
  (send, stop, answer). Each carries the share as a server-only `guestActor` on the command, and
  dispatch checks it is still the thread's live full share under the thread lock, where the action
  commits; a check before dispatch alone races a close, expiry, or replacement.
  Answers stay inside what the owner's thread already allows: no secret or sign-in cards, no
  approval that raises the thread's access or runs push hooks, and no approval beyond this once. A
  thread that moves to another environment ends its share; the owner makes a new link there.
- **A link that hides earlier messages is cut by run, never by time.** The share keeps the highest
  run ordinal and what was open when it was made (`hidesBefore`), read under the thread lock.
  [blindGuestView](../../apps/server/src/matter/guests/blindGuestView.ts) is the only way out for
  such a link: a run up to the cutoff stays hidden to its end, and so does a later run that carries
  it on, since either can repeat what came before. The host also writes old work into new runs (a
  phone result, a wake, a restart's note, a provider's task list), so the view shows only what is
  known to be new: messages by origin, items by type, and records through the named fields in
  [blindGuestFields](../../apps/server/src/matter/guests/blindGuestFields.ts). Add a new kind there
  only once nothing old can reach it. A guest's message never steers into a run they can't see.
  A restart continues the latest run, not the one that owned the lost background work, so such a
  continuation shows only when every owner it names is known and shown.
  Ids, ordinals and cursors are masked because they count the hidden part; the stream's own
  sequence numbers are the host's, as on every link, so they do show that something else happens.
- **Work Claude resumes by itself never shares a turn with such a guest.** Claude can start a turn
  of its own when old background work ends. The guest's run stays queued while one is open, checked
  when the queue picks it and again under the adapter's message lock, since a turn can open in
  between ([guestWakeGate](../../apps/server/src/matter/guests/guestWakeGate.ts)). Output that
  arrives before Claude confirms the guest's prompt belongs to Claude's own turn. A request from an
  agent the turn didn't start carries no run id, so only the owner sees and answers it.
  Guests see the owner's new turns too, so while such a link is live those keep clear of Claude's
  own turn as well. The owner never waits for it to end: once its run starts, their waiting message
  is steered into it. Claude's own runs are exempt, or each would wait for itself.
- **A link that ended sends nothing.** Closing or replacing one cancels its queued messages in the
  same commit; expiry and archiving are caught when the queue would start them.
- [Outside MCP](../../apps/server/src/auth/McpOAuth.ts) uses PKCE and stateless registration.
  Reject this audience outside `/mcp` except dedicated [peer routes](05_remote.md#peer-links).
  Declare [tool access](../../apps/server/src/mcp/McpToolAccess.ts) and enforce thread-only access
  in handlers. Workflows choose their own modes, so mutations and webhook paths require the
  highest mode allowed here. Narrower callers may read runs.
- Local MCP credentials belong to one current provider session. Worktrees share discovery files.
  Never write credentials, arguments or environment settings there.
- [Layout commands](../../apps/server/src/workspace/TaskFolders.ts) require human approval of
  exact text per project via a `terminal:operate` client. Recheck caller, policy, file and approval
  after waiting. Never run cleanup for a refused creation. Below Full access, agents get neither
  layout nor setup scripts. Missing threads and modes above the administrative ceiling fail closed.
- Below Full access keep Git hooks disabled throughout PR creation except for a human-approved
  push. Cover configured and file hooks, including known shim inputs. Recheck the digest immediately
  before push. Ask again on changes and fail on unreadable inputs. Isolate approved launchers outside
  checkouts and verify executability where supported. Approval covers named inputs only.
- [Elicitation](../../apps/server/src/mcp/McpClientInput.ts) can restart a sessionless tool.
  Consume the reply before side effects. Decline or cancellation always stops the push.
  Where the app asks the person, require their recorded one-use answer for that exact request
  and state. Never accept an adapter's substitute. Without elicitation keep hooks off.

### Desktop frontend selection

Only the [native picker](../../apps/desktop/src/window/DesktopFrontendPicker.ts) may grant bridge access
to a new source. Pin a canonical folder or origin plus worktree key. A port can change hands.
[Verify fresh proofs](../../apps/desktop/src/electron/FrontendServer.ts) for connections and assets.
Keep signing keys outside the served tree. The renderer may restore the bundled frontend.

### Reusable dev credential

The [dev token](../operations/00_development.md#reusable-dev-credential) grants admin access on
web dev servers only. Keep signing and revocation independent per host. Never fall back to it
after another credential fails.

## The environment is the filesystem boundary

`filesystem:read` covers the OS user's readable files. [Writes](../../apps/server/src/workspace/WorkspaceFileSystem.ts)
must stay under the workspace root after resolving symlinks.

[Signed assets](../../apps/server/src/assets/AssetAccess.ts) remain valid until expiry after revocation.
Recheck canonical file identity on serve. Only workspace HTML may load additional files beneath
its folder. Exclude hidden paths and links escaping the folder.
