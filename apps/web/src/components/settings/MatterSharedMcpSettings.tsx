import type { MatterSharedMcpScope } from "@t3tools/contracts/matterSharedMcp";
import { DEFAULT_SERVER_SETTINGS } from "@t3tools/contracts/settings";
import { suggestedSharedMcpScope } from "@t3tools/shared/matterSharedMcp";
import { useGT } from "gt-react";

import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { Switch } from "../ui/switch";
import { useSearchableSetting } from "./settingsSearch";
import { useSettingsScope } from "./SettingsScopeContext";
import { SettingResetButton, SettingsRow } from "./settingsLayout";
import {
  useScopedSettings,
  useScopedSettingsMixed,
  useUpdateScopedSettings,
} from "./useScopedSettings";

const SCOPES: ReadonlyArray<MatterSharedMcpScope> = ["machine", "project", "off"];

/** Matter: one copy of each stdio MCP server per machine or project, instead of one per chat. */
export function MatterSharedMcpSettings() {
  const gt = useGT();
  const searchableSetting = useSearchableSetting();
  const { scope } = useSettingsScope();
  const settings = useScopedSettings();
  const updateSettings = useUpdateScopedSettings();
  const mixed = useScopedSettingsMixed(["matterSharedMcpEnabled"]);
  if (scope.kind === "project" || scope.kind === "checkout") return null;
  const enabled = settings.matterSharedMcpEnabled;
  const defaultEnabled = DEFAULT_SERVER_SETTINGS.matterSharedMcpEnabled;
  const label = (value: MatterSharedMcpScope) =>
    value === "machine"
      ? gt`One for all chats`
      : value === "project"
        ? gt`One per project`
        : gt`One per chat`;
  const servers = Object.entries(settings.mcpServers)
    .flatMap(([name, server]) =>
      server.transport.type === "stdio" ? [{ name, transport: server.transport }] : [],
    )
    .toSorted((left, right) => left.name.localeCompare(right.name));
  return (
    <SettingsRow
      serverScoped
      settingKeys={["matterSharedMcpEnabled", "matterSharedMcpScopes"]}
      mixed={mixed}
      {...searchableSetting("matter-shared-mcp")}
      description={gt`Run one copy of each command-line MCP server in Settings → MCP servers and let Claude and Codex chats share it, instead of starting a copy in every chat. Saves memory and makes new chats start faster. Open chats switch over when their agent restarts.`}
      resetAction={
        enabled !== defaultEnabled ? (
          <SettingResetButton
            ariaLabel={gt`Reset shared MCP servers to default`}
            onClick={() => updateSettings({ matterSharedMcpEnabled: defaultEnabled })}
          />
        ) : null
      }
      control={
        <Switch
          aria-label={gt`Shared MCP servers`}
          mixed={mixed}
          checked={mixed ? false : enabled}
          onCheckedChange={(next) => updateSettings({ matterSharedMcpEnabled: next })}
        />
      }
    >
      {enabled && !mixed ? (
        <div className="mb-2 border-l-2 border-border/60 ps-3">
          {servers.length === 0 ? (
            <p className="pt-1 text-xs text-muted-foreground">
              {gt`No command-line servers in Settings → MCP servers yet. Add the ones Claude or Codex load from their own config there to share them.`}
            </p>
          ) : (
            servers.map(({ name, transport }) => {
              const suggested = suggestedSharedMcpScope(transport);
              const current = settings.matterSharedMcpScopes[name] ?? suggested;
              return (
                <div
                  key={name}
                  className="flex items-start justify-between gap-3 border-t border-border/40 pt-2 pb-1 first:border-t-0"
                >
                  <span className="min-w-0">
                    <span className="block truncate text-sm text-foreground">{name}</span>
                    <span className="block text-xs text-muted-foreground">
                      {current === "off"
                        ? gt`Each chat starts its own copy. Keep this for servers that hold a browser, a device or a conversation.`
                        : current === "project"
                          ? gt`Chats in one project share a copy that runs in the project folder.`
                          : gt`Every chat on this machine shares one copy.`}
                    </span>
                  </span>
                  <Select
                    value={current}
                    onValueChange={(value) => {
                      if (value === "machine" || value === "project" || value === "off") {
                        updateSettings({ matterSharedMcpScopes: { [name]: value } });
                      }
                    }}
                  >
                    <SelectTrigger
                      size="sm"
                      className="w-40 shrink-0"
                      aria-label={gt`Sharing for ${name}`}
                    >
                      <SelectValue>{label(current)}</SelectValue>
                    </SelectTrigger>
                    <SelectPopup align="end" alignItemWithTrigger={false}>
                      {SCOPES.map((value) => (
                        <SelectItem key={value} value={value}>
                          {value === suggested ? gt`${label(value)} (suggested)` : label(value)}
                        </SelectItem>
                      ))}
                    </SelectPopup>
                  </Select>
                </div>
              );
            })
          )}
        </div>
      ) : null}
    </SettingsRow>
  );
}
