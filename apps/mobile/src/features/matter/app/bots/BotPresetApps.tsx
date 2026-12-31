import {
  botIntegrationStatus,
  botPresetSetup,
  buildIntegrationGalleryOverview,
  connectBotPreset,
  filterIntegrationPresets,
  INTEGRATION_GALLERY_CATEGORIES,
  integrationPresetGoogleService,
  type BotPresetStep,
  type IntegrationGalleryCategory,
} from "@t3tools/client-runtime/matter/bot-app-search";
import type { MatterBotConnectionsState } from "@t3tools/contracts/matterBotConnections";
import type { MatterBotMcpPreset } from "@t3tools/contracts/matterBotMcpPresets";
import { useGT } from "gt-react-native";
import { useState } from "react";
import { Keyboard, Linking, Pressable, ScrollView, StyleSheet } from "react-native";
import * as Dialog from "../../../../components/ui/Dialog";
import { botConnections, type ConnectionOwner } from "../api/matterBotConnections";
import { MTextFieldRow } from "../settings/kit/MSettingsRows";
import { MButton } from "../ui/MButton";
import { MRow, MSection } from "../ui/MList";
import { MText } from "../ui/MText";
import { MatterColors } from "../ui/tokens";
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
  state,
  disabled,
  presetsEnabled = true,
  onConnectGoogle,
  onOpenCustom,
  onConnected,
}: {
  initialQuery: string;
  owner: ConnectionOwner;
  state: MatterBotConnectionsState;
  disabled: boolean;
  presetsEnabled?: boolean;
  onConnectGoogle?: (service: "gmail" | "calendar") => void;
  onOpenCustom?: () => void;
  onConnected: () => void;
}) {
  const gt = useGT();
  const [query, setQuery] = useState(initialQuery);
  const [category, setCategory] = useState<IntegrationGalleryCategory>("all");
  const { connect, pending, panel } = useBotPresetConnect(owner, onConnected);

  const labels: Record<IntegrationGalleryCategory, string> = {
    all: gt({ context: "integrations gallery category filter" })`All`,
    productivity: gt({ context: "integrations gallery category filter" })`Productivity`,
    communication: gt({ context: "integrations gallery category filter" })`Communication`,
    developer: gt({ context: "integrations gallery category filter" })`Developer`,
    design: gt({ context: "integrations gallery category filter" })`Design`,
    data: gt({ context: "integrations gallery category filter" })`Data`,
    docs: gt({ context: "integrations gallery category filter" })`Documentation`,
  };

  if (panel) return <MSection>{panel}</MSection>;

  const handlePress = (preset: MatterBotMcpPreset) => {
    const googleService = integrationPresetGoogleService(preset.id);
    if (
      googleService &&
      onConnectGoogle &&
      (state.googleConfigured || botPresetSetup(preset, state) === "google_key")
    ) {
      onConnectGoogle(googleService);
      return;
    }
    if (!presetsEnabled) {
      Dialog.alert(
        preset.name,
        gt`Matter on this machine is too old to add apps here. Update it, or add an MCP server instead.`,
      );
      return;
    }
    void connect(preset);
  };

  const renderPresetRow = (preset: MatterBotMcpPreset) => {
    const status = botIntegrationStatus(preset, state.connections);
    const needsKey = botPresetSetup(preset, state) === "google_key";
    const activeAccounts = status.accounts.filter((account) => account.listError === null);
    const subtitle =
      activeAccounts.length === 1
        ? activeAccounts[0]!.email
        : activeAccounts.length > 1
          ? gt`${{ email: activeAccounts[0]!.email }} + ${{ count: activeAccounts.length - 1 }} more`
          : needsKey
            ? gt`Uses your own Google key`
            : preset.description;
    const googleService = integrationPresetGoogleService(preset.id);
    return (
      <MRow
        key={preset.id}
        title={preset.name}
        subtitle={subtitle}
        subtitleLines={2}
        value={
          status.connected
            ? status.count > 1
              ? gt`Connected · ${{ count: status.count }}`
              : gt`Connected`
            : null
        }
        onPress={
          status.connected && googleService && onConnectGoogle
            ? () => onConnectGoogle(googleService)
            : undefined
        }
        accessory={
          status.connected ? (
            "check"
          ) : (
            <MButton
              size="small"
              variant="tinted"
              title={
                needsKey
                  ? gt({ context: "button that opens an app's setup steps" })`Set Up`
                  : gt({ context: "button to add an integration app" })`Add`
              }
              accessibilityLabel={
                needsKey ? gt`Set up ${{ name: preset.name }}` : gt`Add ${{ name: preset.name }}`
              }
              loading={pending === preset.id}
              disabled={disabled || !!pending}
              onPress={() => handlePress(preset)}
            />
          )
        }
      />
    );
  };

  const trimmedQuery = query.trim();
  const filtered =
    trimmedQuery !== "" || category !== "all"
      ? filterIntegrationPresets(query, category, state)
      : null;
  const overview = buildIntegrationGalleryOverview(state);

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
      </MSection>

      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.pillBar}
        keyboardShouldPersistTaps="handled"
      >
        {INTEGRATION_GALLERY_CATEGORIES.map((cat) => {
          const active = category === cat;
          return (
            <Pressable
              key={cat}
              accessibilityRole="button"
              accessibilityState={{ selected: active }}
              onPress={() => setCategory(cat)}
              style={({ pressed }) => [
                styles.pill,
                active ? styles.pillActive : styles.pillInactive,
                pressed ? styles.pillPressed : null,
              ]}
            >
              <MText
                variant="footnote"
                weight={active ? "600" : "500"}
                style={active ? styles.pillTextActive : styles.pillTextInactive}
              >
                {labels[cat]}
              </MText>
            </Pressable>
          );
        })}
      </ScrollView>

      {filtered !== null ? (
        <MSection header={trimmedQuery ? gt`Results` : labels[category]}>
          {filtered.length ? (
            filtered.map(renderPresetRow)
          ) : (
            <>
              <MRow title={gt`No Matching Apps`} />
              {onOpenCustom ? (
                <MRow
                  action
                  title={gt`Add Custom Server…`}
                  accessory="none"
                  onPress={onOpenCustom}
                />
              ) : null}
            </>
          )}
        </MSection>
      ) : (
        <>
          <MSection header={gt`Core Apps`}>{overview.core.map(renderPresetRow)}</MSection>
          <MSection header={gt`Recommended`}>{overview.recommended.map(renderPresetRow)}</MSection>
          {overview.sections.map((section) => (
            <MSection key={section.category} header={labels[section.category]}>
              {section.presets.map(renderPresetRow)}
              <MRow
                action
                title={gt`View All`}
                accessory="disclosure"
                onPress={() => setCategory(section.category)}
              />
            </MSection>
          ))}
        </>
      )}
    </>
  );
}

const styles = StyleSheet.create({
  pillBar: {
    paddingHorizontal: 16,
    paddingBottom: 8,
    gap: 8,
    alignItems: "center",
  },
  pill: {
    paddingHorizontal: 13,
    paddingVertical: 6,
    borderRadius: 999,
  },
  pillActive: {
    backgroundColor: MatterColors.label,
  },
  pillInactive: {
    backgroundColor: MatterColors.fill,
  },
  pillPressed: {
    opacity: 0.78,
  },
  pillTextActive: {
    color: MatterColors.background,
  },
  pillTextInactive: {
    color: MatterColors.secondaryLabel,
  },
});
