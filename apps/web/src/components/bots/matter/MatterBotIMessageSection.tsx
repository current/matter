import type { EnvironmentId, IMessageEnrollment, IMessageSettings } from "@t3tools/contracts";
import { T, useGT } from "gt-react";
import { useState } from "react";
import {
  matterApiRequest,
  useMatterApiConfig,
  type MatterApiConfig,
} from "../../../addons/matterApi";
import { useEnvironments } from "../../../state/environments";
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
  const [permissions, setPermissions] = useState<Permissions | null>(null);
  const { environments } = useEnvironments();
  const macs = environments.filter((e) => e.serverConfig?.environment.platform.os === "darwin");
  const current = saved ?? load.data;
  const selected = editing ? draftMac : current?.bridgeId;
  const mac = useMatterApiConfig(selected);
  const macName = environments.find((e) => e.environmentId === selected)?.label ?? selected;
  const active = Boolean(current?.bridgeId);
  const perform = async (action: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (e) {
      setError(matterBotErrorMessage(e));
    }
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
    setPermissions(await post<Permissions>(mac, macPath + "/permissions"));
    setSaved(await matterApiRequest<IMessageSettings>(config, path));
  };
  const save = async () => {
    if (!selected || !mac) return;
    const handles = draftHandles
      .split(/[,\n]/u)
      .map((h) => h.trim())
      .filter(Boolean);
    const enrollment = await post<IMessageEnrollment>(config, path + "/prepare", {
      bridgeId: selected,
      handles,
    });
    await post(mac, macPath + "/authorize", enrollment);
    setSaved(
      await post<IMessageSettings>(config, path, { channel: { bridgeId: selected, enrollment } }),
    );
    setEditing(false);
    await check();
  };
  const problem = error ?? (load.error ? matterBotErrorMessage(load.error) : current?.error);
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
            description={gt`Enter one phone number with country code or email address per line. For group chats, include everyone.`}
          >
            <Textarea
              className="mt-2 min-h-16"
              aria-label={gt`Allowed handles`}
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
                onClick={() =>
                  void perform(async () => {
                    setSaved(await post<IMessageSettings>(config, path, { channel: null }));
                    setEditing(false);
                    setPermissions(null);
                  })
                }
              >
                <T>Disconnect</T>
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
            permissions && !permissions.disk && !permissions.automation
              ? gt`Full Disk Access and Automation are available.`
              : gt`Matter needs Full Disk Access to read new messages and Automation to send them.`
          }
          control={
            <Button
              variant="outline"
              size="sm"
              disabled={busy || !selected || !mac}
              onClick={() => void perform(check)}
            >
              <T>Check access</T>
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
                  onClick={() =>
                    void perform(async () => {
                      if (mac) await post(mac, macPath + "/settings", { pane });
                    })
                  }
                >
                  <T>Open System Settings</T>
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
