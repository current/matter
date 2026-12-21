import {
  botPresetConnected,
  connectBotPreset,
  type BotPresetStep,
} from "@t3tools/client-runtime/matter/bot-app-search";
import {
  MATTER_BOT_MCP_CATEGORIES,
  searchMatterBotMcpPresets,
  type MatterBotConnection,
  type MatterBotMcpCategory,
  type MatterBotMcpPreset,
} from "@t3tools/contracts";
import { useGT } from "gt-react-native";
import { useState } from "react";
import { Keyboard, Linking } from "react-native";
import * as Dialog from "../../../../components/ui/Dialog";
import { botConnections, type ConnectionOwner } from "../api/matterBotConnections";
import { MMenuRow, MTextFieldRow } from "../settings/kit/MSettingsRows";
import { MButton } from "../ui/MButton";
import { MRow, MSection } from "../ui/MList";
import { describeBotError } from "./botErrors";

export function useBotPresetConnect(owner: ConnectionOwner, onConnected?: () => void) {
  const gt = useGT();
  const [pending, setPending] = useState<string | null>(null);
  const [active, setActive] = useState<{ preset: MatterBotMcpPreset; step: BotPresetStep } | null>(
    null,
  );
  const [value, setValue] = useState("");
  const connect = async (preset: MatterBotMcpPreset) => {
    if (pending) return;
    Keyboard.dismiss();
    setPending(preset.id);
    const step = active?.step ?? null;
    try {
      const next = await connectBotPreset(preset, step, value, {
        install: (input) => botConnections.installPreset(owner, input),
        googleFinish: (input) => botConnections.finishGoogleGrant(owner, input),
        read: () => botConnections.read(owner),
      });
      if (next.kind === "problem") Dialog.alert(preset.name, next.message);
      else if (next === step) Dialog.alert(preset.name, gt`Finish signing in, then check again.`);
      else {
        setValue("");
        setActive({ preset, step: next });
        if (next.kind === "authorize") await Linking.openURL(next.url);
        else if (next.kind === "connected") {
          if (onConnected) onConnected();
        }
      }
    } catch (cause) {
      Dialog.alert(preset.name, describeBotError(cause, gt));
    }
    setPending(null);
  };
  const step = active?.step;
  const token = step?.kind === "token";
  const panel =
    active && (step?.kind === "authorize" || token) ? (
      <>
        <MRow
          title={active.preset.name}
          subtitle={
            token
              ? gt`Documentation`
              : step.google
                ? gt`Finish signing in, then check again.`
                : gt`After approving, paste the full address from the sign-in tab, even if the page couldn’t load.`
          }
          subtitleLines={5}
          onPress={() =>
            void Linking.openURL(token ? active.preset.docs : step.url).catch((cause: unknown) =>
              Dialog.alert(active.preset.name, describeBotError(cause, gt)),
            )
          }
        />
        <MTextFieldRow
          secure
          value={value}
          disabled={!!pending}
          title={token ? gt`Bearer Token` : gt`Callback`}
          placeholder={token ? gt`Bearer Token` : gt`Paste the URL from the sign-in tab`}
          onChangeText={setValue}
        />
        <MRow
          action
          title={!token && step.google && !value.trim() ? gt`I Finished Signing In` : gt`Connect`}
          disabled={!!pending || (!value.trim() && (token || !step.google))}
          accessory={pending ? "spinner" : "none"}
          onPress={() => void connect(active.preset)}
        />
        <MRow
          title={gt`Cancel`}
          disabled={!!pending}
          accessory="none"
          onPress={() => {
            setActive(null);
            setValue("");
          }}
        />
      </>
    ) : step?.kind === "connected" ? (
      <MRow title={gt`Connected`} accessory="check" />
    ) : null;
  return { connect, pending, panel };
}

export function BotPresetApps({
  initialQuery,
  owner,
  connections,
  disabled,
  onConnected,
}: {
  initialQuery: string;
  owner: ConnectionOwner;
  connections: readonly MatterBotConnection[];
  disabled: boolean;
  onConnected: () => void;
}) {
  const gt = useGT();
  const [query, setQuery] = useState(initialQuery);
  const [category, setCategory] = useState<MatterBotMcpCategory | "all">("all");
  const { connect, pending, panel } = useBotPresetConnect(owner, onConnected);
  const results = searchMatterBotMcpPresets(query, category === "all" ? undefined : category);
  const labels = {
    all: gt`All Apps`,
    featured: gt`Featured`,
    productivity: gt`Productivity`,
    developer: gt`Developer`,
    design: gt`Design`,
    data: gt`Data`,
    docs: gt`Documentation`,
  };
  if (panel) return <MSection>{panel}</MSection>;
  return (
    <>
      <MSection footer={gt`Tools marked read-only run freely. Other tools ask first.`}>
        <MTextFieldRow
          search
          value={query}
          onChangeText={setQuery}
          placeholder={gt`Search Apps`}
          accessibilityLabel={gt`Search Apps`}
        />
        <MMenuRow
          title={gt`Category`}
          selected={category}
          onSelect={setCategory}
          choices={[
            { value: "all", label: labels.all },
            ...MATTER_BOT_MCP_CATEGORIES.map((value) => ({ value, label: labels[value] })),
          ]}
        />
      </MSection>
      <MSection>
        {results.length ? (
          results.map((preset) => {
            const connected = botPresetConnected(preset, connections);
            return (
              <MRow
                key={preset.id}
                title={preset.name}
                subtitle={preset.description}
                subtitleLines={3}
                value={connected ? gt`Connected` : null}
                accessory={
                  connected ? (
                    "check"
                  ) : (
                    <MButton
                      size="small"
                      variant="tinted"
                      title={gt`Connect`}
                      accessibilityLabel={gt`Connect ${{ name: preset.name }}`}
                      loading={pending === preset.id}
                      disabled={disabled || !!pending}
                      onPress={() => void connect(preset)}
                    />
                  )
                }
              />
            );
          })
        ) : (
          <MRow title={gt`No Matching Apps`} />
        )}
      </MSection>
    </>
  );
}
