import { msg, useGT, useMessages, type Msg } from "gt-react";
import {
  DEFAULT_UNIFIED_SETTINGS,
  MAX_SHELL_BLUR,
  MAX_SHELL_GRAIN,
  MAX_SHELL_TRANSPARENCY,
  MIN_SHELL_BLUR,
  MIN_SHELL_GRAIN,
  MIN_SHELL_TRANSPARENCY,
  type ShellGlassStyle,
  type ShellMaterial,
} from "@t3tools/contracts/settings";
import { SHELL_COLOR_PRESETS } from "../../../../../matter/shellTint";
import { isElectron } from "../../env";
import { isMacPlatform, isWindowsPlatform } from "../../lib/utils";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { Switch } from "../ui/switch";
import { DEFAULT_MATTER_GOOEY_VOICE, useMatterGooeyVoiceSetting } from "../../matterGooeyVoice";
import {
  DEFAULT_MATTER_THREAD_RIBBON,
  useMatterThreadRibbonSetting,
} from "../chat/matterThreadRibbon.logic";
import {
  DEFAULT_MATTER_STATUS_BAR,
  useMatterStatusBarSetting,
} from "../matter/statusbar/matterStatusBarStore";
import { MatterAppIconSetting } from "./MatterAppIconSetting";
import {
  AppearanceSlider,
  ColorSwatch,
  CustomColorSwatch,
  SHELL_COLOR_LABELS,
} from "./MatterAppearanceControls";
import { SettingResetButton, SettingsRow, SettingsSection } from "./settingsLayout";
import { useSearchableSetting } from "./settingsSearch";
import { useScopedSettings, useUpdateScopedSettings } from "./useScopedSettings";

const SHELL_MATERIAL_LABELS: Record<ShellMaterial, string | Msg> = {
  solid: msg({ context: "window shell material" })`Solid`,
  transparent: msg({ context: "window shell material" })`Transparent`,
  blur: msg({ context: "window shell material" })`Blur`,
  "liquid-glass": msg({ context: "window shell material" })`Liquid Glass`,
};

const WINDOWS_MICA_LABEL = msg({ context: "window shell material on Windows" })`Mica`;

const SHELL_GLASS_STYLE_LABELS: Record<ShellGlassStyle, string | Msg> = {
  regular: msg({ context: "Liquid Glass style" })`Regular`,
  clear: msg({ context: "Liquid Glass style" })`Clear`,
};

/** Linux paints a solid window and browsers have none, so only these two can pick a material. */
function supportsShellMaterial() {
  return isElectron && (isMacPlatform(navigator.platform) || isWindowsPlatform(navigator.platform));
}

function shellMaterialLabel(material: ShellMaterial): string | Msg {
  return material === "liquid-glass" && isWindowsPlatform(navigator.platform)
    ? WINDOWS_MICA_LABEL
    : SHELL_MATERIAL_LABELS[material];
}

function isShellMaterial(value: unknown): value is ShellMaterial {
  return (
    value === "solid" || value === "transparent" || value === "blur" || value === "liquid-glass"
  );
}

function isShellGlassStyle(value: unknown): value is ShellGlassStyle {
  return value === "regular" || value === "clear";
}

/** The window's look in one pick, plus the Dock icon on a Mac. Browsers and Linux have neither. */
export function MatterWindowSettings() {
  const searchableSetting = useSearchableSetting();
  const gt = useGT();
  const m = useMessages();
  const settings = useScopedSettings();
  const updateSettings = useUpdateScopedSettings();
  const material = settings.shellMaterial;
  if (!supportsShellMaterial()) return null;
  return (
    <SettingsSection title={gt`Window`} hideTitle>
      <SettingsRow
        {...searchableSetting("shell-material")}
        description={gt`Choose how the outer window frame and sidebar blend with your desktop.`}
        resetAction={
          material !== DEFAULT_UNIFIED_SETTINGS.shellMaterial ? (
            <SettingResetButton
              ariaLabel={gt`Reset window material to default`}
              onClick={() =>
                updateSettings({ shellMaterial: DEFAULT_UNIFIED_SETTINGS.shellMaterial })
              }
            />
          ) : null
        }
        control={
          <div className="w-full sm:w-40">
            <Select
              value={material}
              onValueChange={(value) => {
                if (isShellMaterial(value)) {
                  updateSettings({ shellMaterial: value });
                }
              }}
            >
              <SelectTrigger size="sm" className="w-full min-w-0" aria-label={gt`Window material`}>
                <SelectValue>{m(shellMaterialLabel(material))}</SelectValue>
              </SelectTrigger>
              <SelectPopup align="end" alignItemWithTrigger={false}>
                {(["solid", "transparent", "blur", "liquid-glass"] as const).map((value) => {
                  const label = m(shellMaterialLabel(value));
                  return (
                    <SelectItem key={value} value={value}>
                      {value === DEFAULT_UNIFIED_SETTINGS.shellMaterial
                        ? gt`${{ label }} (default)`
                        : label}
                    </SelectItem>
                  );
                })}
              </SelectPopup>
            </Select>
          </div>
        }
      />
      {isMacPlatform(navigator.platform) && window.desktopBridge?.dockIcon ? (
        <MatterAppIconSetting dockIcon={window.desktopBridge.dockIcon} />
      ) : null}
    </SettingsSection>
  );
}

export function MatterWindowDetailSettings() {
  const searchableSetting = useSearchableSetting();
  const gt = useGT();
  const m = useMessages();
  const settings = useScopedSettings();
  const updateSettings = useUpdateScopedSettings();
  const material = settings.shellMaterial;
  // Blur amount and glass style drive macOS-only native calls; Windows maps materials to
  // acrylic and mica, which have no such knobs; Linux desktop paints a solid background.
  const isMacDesktop = isElectron && isMacPlatform(navigator.platform);
  const shellColor = settings.shellColor;
  const isCustomColor =
    shellColor !== null && !SHELL_COLOR_PRESETS.some((preset) => preset.color === shellColor);
  return (
    <>
      {supportsShellMaterial() && material !== "solid" ? (
        <SettingsRow
          {...searchableSetting("setting-shell-transparency")}
          description={gt`How much of your desktop shows through the frame and sidebar.`}
          resetAction={
            settings.shellTransparency !== DEFAULT_UNIFIED_SETTINGS.shellTransparency ? (
              <SettingResetButton
                ariaLabel={gt`Reset window transparency to default`}
                onClick={() =>
                  updateSettings({
                    shellTransparency: DEFAULT_UNIFIED_SETTINGS.shellTransparency,
                  })
                }
              />
            ) : null
          }
          control={
            <AppearanceSlider
              id="shell-transparency"
              label={gt`Window transparency`}
              value={settings.shellTransparency}
              min={MIN_SHELL_TRANSPARENCY}
              max={MAX_SHELL_TRANSPARENCY}
              display={`${settings.shellTransparency}%`}
              onChange={(shellTransparency) => updateSettings({ shellTransparency })}
            />
          }
        />
      ) : null}
      {isMacDesktop && material === "blur" ? (
        <SettingsRow
          {...searchableSetting("setting-shell-blur")}
          description={gt`How strongly the desktop behind the frame is blurred.`}
          resetAction={
            settings.shellBlur !== DEFAULT_UNIFIED_SETTINGS.shellBlur ? (
              <SettingResetButton
                ariaLabel={gt`Reset blur amount to default`}
                onClick={() => updateSettings({ shellBlur: DEFAULT_UNIFIED_SETTINGS.shellBlur })}
              />
            ) : null
          }
          control={
            <AppearanceSlider
              id="shell-blur"
              label={gt`Blur amount`}
              value={settings.shellBlur}
              min={MIN_SHELL_BLUR}
              max={MAX_SHELL_BLUR}
              display={settings.shellBlur === 0 ? gt`Off` : `${settings.shellBlur}%`}
              onChange={(shellBlur) => updateSettings({ shellBlur })}
            />
          }
        />
      ) : null}
      {isMacDesktop && material === "liquid-glass" ? (
        <SettingsRow
          {...searchableSetting("shell-glass-style")}
          description={gt`Regular glass frosts what's behind it; Clear keeps it sharp.`}
          resetAction={
            settings.shellGlassStyle !== DEFAULT_UNIFIED_SETTINGS.shellGlassStyle ? (
              <SettingResetButton
                ariaLabel={gt`Reset glass style to default`}
                onClick={() =>
                  updateSettings({ shellGlassStyle: DEFAULT_UNIFIED_SETTINGS.shellGlassStyle })
                }
              />
            ) : null
          }
          control={
            <div className="w-full sm:w-40">
              <Select
                value={settings.shellGlassStyle}
                onValueChange={(value) => {
                  if (isShellGlassStyle(value)) {
                    updateSettings({ shellGlassStyle: value });
                  }
                }}
              >
                <SelectTrigger size="sm" className="w-full min-w-0" aria-label={gt`Glass style`}>
                  <SelectValue>{m(SHELL_GLASS_STYLE_LABELS[settings.shellGlassStyle])}</SelectValue>
                </SelectTrigger>
                <SelectPopup align="end" alignItemWithTrigger={false}>
                  <SelectItem value="regular">{m(SHELL_GLASS_STYLE_LABELS.regular)}</SelectItem>
                  <SelectItem value="clear">{m(SHELL_GLASS_STYLE_LABELS.clear)}</SelectItem>
                </SelectPopup>
              </Select>
            </div>
          }
        />
      ) : null}
      <SettingsRow
        {...searchableSetting("shell-color")}
        description={gt`Tint the window frame and sidebar. Colors adapt to light and dark so text stays readable.`}
        resetAction={
          shellColor !== null ? (
            <SettingResetButton
              ariaLabel={gt`Reset window color to default`}
              onClick={() => updateSettings({ shellColor: null })}
            />
          ) : null
        }
        control={
          <div
            role="group"
            aria-label={gt`Window color`}
            className="flex flex-wrap items-center gap-2 py-0.5"
          >
            <ColorSwatch
              label={gt`Default`}
              color={null}
              selected={shellColor === null}
              className="bg-sidebar"
              onSelect={() => updateSettings({ shellColor: null })}
            />
            {SHELL_COLOR_PRESETS.map((preset) => (
              <ColorSwatch
                key={preset.id}
                label={m(SHELL_COLOR_LABELS[preset.id] ?? preset.id)}
                color={preset.color}
                selected={shellColor === preset.color}
                style={{ backgroundColor: preset.color }}
                onSelect={() => updateSettings({ shellColor: preset.color })}
              />
            ))}
            <CustomColorSwatch
              value={shellColor}
              selected={isCustomColor}
              onChange={(next) => updateSettings({ shellColor: next })}
            />
          </div>
        }
      />
      <SettingsRow
        {...searchableSetting("setting-shell-grain")}
        description={gt`Add a light film grain to the window frame and sidebar.`}
        resetAction={
          settings.shellGrain !== DEFAULT_UNIFIED_SETTINGS.shellGrain ? (
            <SettingResetButton
              ariaLabel={gt`Reset window grain to default`}
              onClick={() => updateSettings({ shellGrain: DEFAULT_UNIFIED_SETTINGS.shellGrain })}
            />
          ) : null
        }
        control={
          <AppearanceSlider
            id="shell-grain"
            label={gt`Window grain`}
            value={settings.shellGrain}
            min={MIN_SHELL_GRAIN}
            max={MAX_SHELL_GRAIN}
            display={settings.shellGrain === 0 ? gt`Off` : `${settings.shellGrain}%`}
            onChange={(shellGrain) => updateSettings({ shellGrain })}
          />
        }
      />
    </>
  );
}

export function MatterGooeyVoiceSetting() {
  const searchableSetting = useSearchableSetting();
  const gt = useGT();
  const [gooeyVoice, setGooeyVoice] = useMatterGooeyVoiceSetting();
  return (
    <SettingsRow
      {...searchableSetting("matter-gooey-voice")}
      description={gt`Hover the Dictate button to pop out Voice Mode. Turn off to show both buttons inline.`}
      devicePreference
      resetAction={
        gooeyVoice !== DEFAULT_MATTER_GOOEY_VOICE ? (
          <SettingResetButton
            ariaLabel={gt`Reset gooey voice button to default`}
            onClick={() => setGooeyVoice(DEFAULT_MATTER_GOOEY_VOICE)}
          />
        ) : null
      }
      control={
        <Switch
          checked={gooeyVoice}
          onCheckedChange={(checked) => setGooeyVoice(Boolean(checked))}
          aria-label={gt`Gooey voice button`}
        />
      }
    />
  );
}

/** What frames a chat: the ribbon over it and the bar under it. */
export function MatterChatChromeSettings() {
  const searchableSetting = useSearchableSetting();
  const gt = useGT();
  const [threadRibbon, setThreadRibbon] = useMatterThreadRibbonSetting();
  const [statusBar, setStatusBar] = useMatterStatusBarSetting();
  return (
    <>
      <SettingsRow
        {...searchableSetting("matter-thread-ribbon")}
        description={gt`Show thread actions in the top bar and running agents above the composer. Turn off for the classic details card.`}
        devicePreference
        resetAction={
          threadRibbon !== DEFAULT_MATTER_THREAD_RIBBON ? (
            <SettingResetButton
              ariaLabel={gt`Reset thread ribbon to default`}
              onClick={() => setThreadRibbon(DEFAULT_MATTER_THREAD_RIBBON)}
            />
          ) : null
        }
        control={
          <Switch
            checked={threadRibbon}
            onCheckedChange={(checked) => setThreadRibbon(Boolean(checked))}
            aria-label={gt`Thread ribbon`}
          />
        }
      />
      <SettingsRow
        {...searchableSetting("matter-status-bar")}
        description={gt`Show a bar under the page with the chat's branch, context and usage, and Settings. It replaces the sidebar's footer.`}
        devicePreference
        resetAction={
          statusBar !== DEFAULT_MATTER_STATUS_BAR ? (
            <SettingResetButton
              ariaLabel={gt`Reset status bar to default`}
              onClick={() => setStatusBar(DEFAULT_MATTER_STATUS_BAR)}
            />
          ) : null
        }
        control={
          <Switch
            checked={statusBar}
            onCheckedChange={(checked) => setStatusBar(Boolean(checked))}
            aria-label={gt`Status bar`}
          />
        }
      />
    </>
  );
}
