import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { IMessageEnrollment, IMessageSettings } from "@t3tools/contracts/matterBotIMessage";
import { T, useGT } from "gt-react";
import { useId, useState } from "react";
import {
  matterApiRequest,
  useMatterApiConfig,
  type MatterApiConfig,
} from "../../../addons/matterApi";
import { requestConfirmDialog } from "../../../confirmDialog";
import { useEnvironments, usePrimaryEnvironmentId } from "../../../state/environments";
import { SettingsRow, SettingsSection } from "../../settings/settingsLayout";
import { Button } from "../../ui/button";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../../ui/select";
import { Textarea } from "../../ui/textarea";
import { matterBotErrorMessage, useMatterBotsQuery } from "./matterBotsApi";

type Permissions = { disk: string | null; automation: string | null };
const macPath = "/api/mattr/imessage";
const post = <A,>(config: MatterApiConfig, path: string, body: unknown = {}) =>
  matterApiRequest<A>(config, path, { method: "POST", body });

export function MatterBotIMessageSection({ config, id }: { config: MatterApiConfig; id: string }) {
  const gt = useGT();
  const handlesHelp = useId();
  const path = `/api/mattr/native-bots/${encodeURIComponent(id)}/imessage`;
  const load = useMatterBotsQuery(config.baseUrl + path, () =>
    matterApiRequest<IMessageSettings>(config, path),
  );
  const [saved, setSaved] = useState<IMessageSettings | null>(null);
  const [editing, setEditing] = useState(false);
  const [draftMac, setDraftMac] = useState<EnvironmentId | null>(null);
  const [draftHandles, setDraftHandles] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);
  const [permissions, setPermissions] = useState<Permissions | null>(null);
  const { environments } = useEnvironments();
  const macs = environments.filter((e) => e.serverConfig?.environment.platform.os === "darwin");
  const current = saved ?? load.data;
  const selected = editing ? draftMac : current?.bridgeId;
  const mac = useMatterApiConfig(selected);
  const macName = environments.find((e) => e.environmentId === selected)?.label ?? selected;
  const active = Boolean(current?.bridgeId);
  const onThisMac = usePrimaryEnvironmentId() === selected;
  const perform = async (action: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (e) {
      setError(matterBotErrorMessage(e));
    }
    setChecking(false);
    setBusy(false);
  };
  const begin = () => {
    setDraftMac(current?.bridgeId ?? macs[0]?.environmentId ?? null);
    setDraftHandles(current?.handles.join("\n") ?? "");
    setPermissions(null);
    setError(null);
    setEditing(true);
  };
  const check = async () => {
    if (!selected || !mac) return;
    setChecking(true);
    setPermissions(await post<Permissions>(mac, macPath + "/permissions"));
    setSaved(await matterApiRequest<IMessageSettings>(config, path));
  };
  const save = async () => {
    if (!selected || !mac) return;
    const handles = draftHandles
      .split(/[,\n]/u)
      .map((h) => h.trim())
      .filter(Boolean);
    const normalize = (value: string) =>
      value.includes("@") ? value.toLowerCase() : value.replace(/[ ().-]/g, "");
    const normalizedHandles = new Set(handles.map(normalize));
    const ownerHandles = current?.ownerHandles?.filter((handle) =>
      normalizedHandles.has(normalize(handle)),
    );
    const enrollment = await post<IMessageEnrollment>(config, path + "/prepare", {
      bridgeId: selected,
      handles,
      ...(ownerHandles !== undefined ? { ownerHandles } : {}),
    });
    await post(mac, macPath + "/authorize", enrollment);
    setSaved(
      await post<IMessageSettings>(config, path, { channel: { bridgeId: selected, enrollment } }),
    );
    setEditing(false);
    await check();
  };
  const disconnect = async () => {
    const message = `${gt`Disconnect iMessage?`}\n${gt`This bot will stop receiving and sending iMessages. To reconnect, choose a Mac and enter the allowed handles again.`}`;
    const confirmed =
      (await requestConfirmDialog(message, {
        variant: "destructive",
        confirmLabel: gt`Disconnect`,
      })) ?? window.confirm(message);
    if (!confirmed) return;
    await perform(async () => {
      setSaved(await post<IMessageSettings>(config, path, { channel: null }));
      setEditing(false);
      setPermissions(null);
    });
  };
  const permissionSummary = checking
    ? gt`Checking Mac permissions…`
    : !permissions
      ? gt`Matter needs Full Disk Access to read new messages and Automation to send them.`
      : permissions.disk && permissions.automation
        ? gt`Two permissions need attention on the bridge Mac.`
        : permissions.disk
          ? gt`Full Disk Access needs attention on the bridge Mac.`
          : permissions.automation
            ? gt`Automation needs attention on the bridge Mac.`
            : gt`Full Disk Access and Automation are available.`;
  const problem = error ?? (load.error ? matterBotErrorMessage(load.error) : current?.error);
  if (!load.loading && !active && !editing && macs.length === 0) return null;
  return (
    <SettingsSection title={gt`iMessage`}>
      {!editing && (
        <SettingsRow
          title={active ? (macName ?? gt`Bridge Mac`) : gt`Messages on Mac`}
          description={
            active
              ? current?.handles.join(", ")
              : gt`Send and receive iMessages with people you choose.`
          }
          control={
            <Button size="sm" variant="outline" disabled={busy || !current} onClick={begin}>
              {active ? gt`Edit…` : gt`Connect…`}
            </Button>
          }
        />
      )}
      {editing && (
        <>
          <SettingsRow
            title={gt`Bridge Mac`}
            description={
              macs.length
                ? gt`Use the Mac signed in to Messages.`
                : gt`Connect a Mac to Matter to use Messages.`
            }
            control={
              <Select
                value={draftMac ?? ""}
                onValueChange={(v) => {
                  setDraftMac(macs.find((e) => e.environmentId === v)?.environmentId ?? null);
                  setPermissions(null);
                }}
                disabled={busy || !macs.length}
              >
                <SelectTrigger size="sm" aria-label={gt`Bridge Mac`}>
                  <SelectValue>{macName ?? gt`Choose Mac`}</SelectValue>
                </SelectTrigger>
                <SelectPopup>
                  {macs.map((e) => (
                    <SelectItem key={e.environmentId} value={e.environmentId}>
                      {e.label}
                    </SelectItem>
                  ))}
                </SelectPopup>
              </Select>
            }
          />
          <SettingsRow
            title={gt`Allowed handles`}
            description={
              <span id={handlesHelp}>
                <T>
                  Enter one phone number with country code or email address per line. For group
                  chats, include everyone.
                </T>
              </span>
            }
          >
            <Textarea
              className="mt-2 min-h-16"
              aria-label={gt`Allowed handles`}
              aria-describedby={handlesHelp}
              value={draftHandles}
              disabled={busy}
              onChange={(e) => setDraftHandles(e.target.value)}
            />
          </SettingsRow>
          <div className="flex flex-wrap items-center justify-end gap-2 px-3.5 py-2">
            {active && (
              <Button
                variant="destructive-outline"
                size="sm"
                disabled={busy}
                onClick={() => void disconnect()}
              >
                <T>Disconnect…</T>
              </Button>
            )}
            <Button
              size="sm"
              variant="ghost"
              disabled={busy}
              onClick={() => {
                setEditing(false);
                setError(null);
                setPermissions(null);
              }}
            >
              <T>Cancel</T>
            </Button>
            <Button
              size="sm"
              disabled={busy || !selected || !mac || !draftHandles.trim()}
              onClick={() => void perform(save)}
            >
              {active ? gt`Save` : gt`Connect`}
            </Button>
          </div>
        </>
      )}
      {active && !editing && (
        <SettingsRow
          title={gt`Mac permissions`}
          description={
            <span role="status" aria-atomic="true">
              {permissionSummary}
            </span>
          }
          control={
            <Button
              variant="outline"
              size="sm"
              disabled={busy || !selected || !mac}
              onClick={() => void perform(check)}
            >
              {permissions ? gt`Check again` : gt`Check access`}
            </Button>
          }
        />
      )}
      {permissions &&
        (["disk", "automation"] as const).map((pane) =>
          permissions[pane] ? (
            <SettingsRow
              key={pane}
              title={pane === "disk" ? gt`Full Disk Access` : gt`Automation`}
              description={permissions[pane]}
              control={
                <Button
                  variant="outline"
                  size="sm"
                  disabled={busy || !mac}
                  onClick={(event) =>
                    void perform(async () => {
                      const guide = window.desktopBridge?.guidePermissions;
                      if (pane === "disk" && onThisMac && guide) {
                        // A keyboard press has no point on screen to fly from.
                        const from = event.detail
                          ? { from: { x: event.clientX, y: event.clientY } }
                          : {};
                        if (await guide({ permissions: ["full-disk-access"], ...from })) return;
                      }
                      if (mac) await post(mac, macPath + "/settings", { pane });
                    })
                  }
                >
                  {pane === "disk" ? gt`Open Full Disk Access` : gt`Open Automation`}
                </Button>
              }
            />
          ) : null,
        )}
      {problem && (
        <p role="alert" className="px-3.5 py-2 text-sm text-destructive-foreground">
          {problem}
        </p>
      )}
    </SettingsSection>
  );
}
