import { NativeAppBarExample } from "./NativeAppBarExample";
import { Toast } from "../../components/ui/Toast";
import { Progress } from "../../components/ui/Progress";
import { useNavigation } from "@react-navigation/native";
import { useRef, useState } from "react";
import { View, type TextInputInstance } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppText, AppTextInput } from "../../components/ui/AppText";
import { Sheet } from "../../components/ui/Sheet";
import { Chip } from "../../components/ui/Chip";
import { Menu } from "../../components/ui/Menu";
import { ListActionRow } from "../../components/ui/ListActionRow";
import { ListChoiceRow } from "../../components/ui/ListChoiceRow";
import { ListInputRow } from "../../components/ui/ListInputRow";
import { ListRow } from "../../components/ui/ListRow";
import { ListSection } from "../../components/ui/ListSection";
import { ListToggleRow } from "../../components/ui/ListToggleRow";
import { Button } from "../../components/ui/Button";
import { IconButton } from "../../components/ui/IconButton";
import { FloatingActionButton } from "../../components/ui/FloatingActionButton";
import { SearchField } from "../../components/ui/SearchField";
import { Notice } from "../../components/ui/Notice";
import { EmptyState } from "../../components/ui/EmptyState";
import { FormField, FormSection } from "../../components/ui/FormSection";
import { SheetIntro } from "../../components/ui/SheetIntro";
import { StatusPill } from "../../components/StatusPill";
import { connectionTone } from "../connection/connectionTone";
import { MatterNotice } from "../matter/kit/MatterNotice.matter";
import { MatterToneGlyph } from "../matter/kit/MatterToneGlyph.matter";
import type { MatterKitTone } from "../matter/kit/matterKitTones";
import { PullRequestGlyph } from "../pull-requests/pullRequestGlyphs";
import { NumberField } from "../../components/ui/NumberField";
import { AppBar } from "../../components/ui/AppBar";
import { ScreenScrollView } from "../../components/ui/ScreenScrollView";
import { SegmentedControl } from "../../components/ui/SegmentedControl";
import { SliderRow } from "../../components/ui/SliderRow";
import * as Dialog from "../../components/ui/Dialog";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import { MOBILE_THEME_IDS } from "../../lib/mobileTheme";

const KIT_TONES: readonly MatterKitTone[] = ["neutral", "info", "success", "warning", "danger"];
const CONNECTION_STATES = [
  "connected",
  "reconnecting",
  "connecting",
  "unsupported",
  "error",
  "offline",
  "available",
] as const;

const CHOICES = [
  { value: "overview", label: "Overview" },
  { value: "activity", label: "Activity" },
];

export function ComponentCatalogScreen() {
  const insets = useSafeAreaInsets();
  const navigation = useNavigation();
  const appearance = useAppearancePreferences();
  const [page, setPage] = useState("controls");
  const [tab, setTab] = useState("overview");
  const [enabled, setEnabled] = useState(true);
  const [value, setValue] = useState(3);
  const [text, setText] = useState("");
  const [search, setSearch] = useState("");
  const [sheet, setSheet] = useState(false);
  const [notice, setNotice] = useState(true);
  const searchRef = useRef<TextInputInstance>(null);
  const announceAction = () => setNotice(true);
  const confirm = () => {
    Dialog.confirm({
      title: "Discard changes?",
      message: "This example only changes local catalog state.",
      confirmText: "Discard",
      destructive: true,
      onConfirm: () => setText(""),
    });
  };
  return (
    <View className="flex-1 bg-screen">
      <AppBar title="UI components" onBack={() => navigation.goBack()} />
      <ScreenScrollView
        contentInsetAdjustmentBehavior="automatic"
        contentContainerClassName="px-5"
        contentContainerStyle={{ paddingTop: 16, gap: 20, paddingBottom: 40 }}
        keyboardShouldPersistTaps="handled"
      >
        <View className="gap-3">
          <AppText className="text-sm text-foreground-muted">Theme preview</AppText>
          <View className="flex-row flex-wrap gap-2">
            {MOBILE_THEME_IDS.filter(
              (id) => id !== "material-you" || appearance.systemColorsAvailable,
            ).map((id) => (
              <Chip
                key={id}
                label={id}
                selected={appearance.themeId === id}
                onPress={() => appearance.setThemeIdForBothAppearances(id)}
              />
            ))}
          </View>
          <SegmentedControl
            options={[
              { value: "light", label: "Light" },
              { value: "dark", label: "Dark" },
            ]}
            selected={appearance.themeAppearance}
            onSelect={appearance.setThemeMode}
            size="compact"
          />
        </View>
        <SegmentedControl
          options={[
            { value: "controls", label: "Controls" },
            { value: "forms", label: "Forms" },
            { value: "feedback", label: "Feedback" },
            { value: "kit", label: "Kit" },
          ]}
          selected={page}
          onSelect={setPage}
          size="compact"
        />
        {page === "controls" ? (
          <>
            <View className="gap-3">
              <AppText className="text-lg font-t3-semibold">Lists and selection</AppText>
              <ListSection separated footer="Input rows of a form">
                <ListInputRow label="Name" value={text} onChangeText={setText} />
                <ListInputRow label="Token" value={text} onChangeText={setText} secret stored />
              </ListSection>
              <ListSection>
                <View className="p-4">
                  <SegmentedControl
                    variant="card"
                    options={CHOICES}
                    selected={tab}
                    onSelect={setTab}
                    size="compact"
                    role="tab"
                  />
                </View>
                <ListRow icon="folder" label="Projects" detail="4" onPress={() => setSheet(true)} />
                <ListToggleRow
                  icon="bell.badge"
                  label="Notifications"
                  description="Updates from your active threads"
                  value={enabled}
                  onValueChange={setEnabled}
                />
                <ListChoiceRow label="Selected option" selected onPress={announceAction} />
                <ListActionRow
                  icon="trash"
                  label="Discard changes"
                  tone="danger"
                  onPress={confirm}
                />
              </ListSection>
              <SegmentedControl
                options={CHOICES}
                selected={tab}
                onSelect={setTab}
                size="compact"
                role="tab"
              />
              <View className="flex-row flex-wrap gap-2">
                <Chip
                  label="Selected filter"
                  selected={enabled}
                  onPress={() => setEnabled(!enabled)}
                />
                <Chip label="Label" size="small" />
                <Chip label="Disabled" disabled onPress={announceAction} />
              </View>
            </View>
            <View className="gap-3">
              <NativeAppBarExample />
              <AppText className="text-lg font-t3-semibold">Buttons</AppText>
              <View className="flex-row flex-wrap gap-2">
                <Button label="Primary" tone="primary" onPress={announceAction} />
                <Button label="Secondary" onPress={announceAction} />
                <Button label="Contrast" tone="contrast" onPress={announceAction} />
              </View>
              <View className="flex-row flex-wrap gap-2">
                <Button label="Disabled" disabled onPress={announceAction} />
                <Button label="Loading" loading onPress={announceAction} />
                <IconButton
                  accessibilityLabel="Open example sheet"
                  icon="plus"
                  variant="tonal"
                  onPress={() => setSheet(true)}
                />
              </View>
            </View>
          </>
        ) : null}
        {page === "forms" ? (
          <View className="gap-3">
            <AppText className="text-lg font-t3-semibold">Forms</AppText>
            <AppTextInput
              accessibilityLabel="Example name"
              placeholder="Name"
              value={text}
              onChangeText={setText}
            />
            <View className="flex-row">
              <SearchField
                inputRef={searchRef}
                accessibilityLabel="Search examples"
                clearAccessibilityLabel="Clear examples search"
                placeholder="Search examples"
                value={search}
                onChangeText={setSearch}
                autoFocus={false}
              />
            </View>
            <View className="flex-row items-center justify-between">
              <AppText>Count</AppText>
              <NumberField
                label="Example count"
                min={1}
                max={10}
                value={value}
                onValueChange={setValue}
              />
            </View>
            <ListSection>
              <SliderRow
                icon="textformat.size"
                label="Example slider"
                valueLabel={String(value)}
                min={1}
                max={10}
                step={1}
                value={value}
                onChange={setValue}
              />
            </ListSection>
          </View>
        ) : null}
        {page === "feedback" ? (
          <View className="gap-3">
            <AppText className="text-lg font-t3-semibold">Feedback and presentation</AppText>
            <Notice message="This action could not finish. Try again." tone="danger" />
            <Button label="Show notice" onPress={announceAction} />
            <View className="flex-row flex-wrap gap-2">
              <Button label="Sheet" onPress={() => setSheet(true)} />
              <Button label="Dialog" onPress={confirm} />
              <Button
                label="Alert"
                onPress={() =>
                  Dialog.alert("Example alert", "Choose an action.", [
                    {
                      text: "More info",
                      onPress: () =>
                        Dialog.alert("More information", "This second alert stays open."),
                    },
                    { text: "Cancel", style: "cancel" },
                    { text: "Continue", onPress: announceAction },
                  ])
                }
              />
              <Button
                label="Prompt"
                onPress={() =>
                  Dialog.prompt({
                    title: "Rename example",
                    initialValue: text,
                    confirmText: "Rename",
                    onConfirm: setText,
                  })
                }
              />
              <Menu
                title="Example menu"
                actions={[
                  { id: "copy", title: "Copy", image: "doc.on.doc" },
                  { id: "discard", title: "Discard", attributes: { destructive: true } },
                ]}
                onPressAction={({ nativeEvent }) =>
                  nativeEvent.event === "discard" ? confirm() : announceAction()
                }
              >
                <Chip label="Menu" trailingIcon="chevron.down" />
              </Menu>
            </View>
            <Progress value={0.6} label="Example upload" />
            <Progress label="Connecting" />
            <View className="items-start">
              <FloatingActionButton
                label="New thread"
                icon="plus"
                variant="extended"
                tone="primary"
                onPress={() => setSheet(true)}
              />
            </View>
          </View>
        ) : null}
        {page === "kit" ? <KitCatalog onAction={announceAction} /> : null}
      </ScreenScrollView>
      {page === "feedback" && notice ? (
        <View
          collapsable={false}
          className="absolute inset-x-3 z-[100]"
          style={{ bottom: insets.bottom + 12 }}
          pointerEvents="box-none"
        >
          <Toast
            message="Changes are ready to review."
            tone="success"
            dismissMode="swipe"
            action={{
              label: "Undo",
              onPress: () => {
                setNotice(false);
                setText("Restored example");
              },
            }}
            onDismiss={() => setNotice(false)}
          />
        </View>
      ) : null}
      {sheet ? (
        <Sheet title="Example sheet" onClose={() => setSheet(false)}>
          <ScreenScrollView
            contentInsetAdjustmentBehavior="automatic"
            contentContainerClassName="p-4"
          >
            <ListSection>
              <ListChoiceRow
                label="Overview"
                selected={tab === "overview"}
                onPress={() => setTab("overview")}
              />
              <ListChoiceRow
                label="Activity"
                selected={tab === "activity"}
                onPress={() => setTab("activity")}
              />
            </ListSection>
          </ScreenScrollView>
        </Sheet>
      ) : null}
    </View>
  );
}

function KitCatalog(props: { readonly onAction: () => void }) {
  const [branch, setBranch] = useState("");
  const [dismissed, setDismissed] = useState(false);
  return (
    <View className="gap-6">
      <View className="gap-3">
        <AppText className="text-lg font-t3-semibold">Content unavailable</AppText>
        <EmptyState
          variant="plain"
          symbol={PullRequestGlyph.pullRequest}
          title="No pull requests"
          detail="Pull requests you open or review on this host show up here."
        />
        <EmptyState
          variant="plain"
          title="Nothing here yet"
          detail="A plain empty state without a symbol."
          actionLabel="Refresh"
          onAction={props.onAction}
        />
        <EmptyState
          symbol="folder"
          title="No projects"
          detail="Add a project from this host to start threads in it."
          actionLabel="Add project"
          onAction={props.onAction}
        />
        <EmptyState
          symbol="terminal"
          title="No terminals"
          detail="A card empty state with a custom action node."
          action={<Button label="Open terminal" onPress={props.onAction} />}
        />
        <EmptyState
          title="No saved machines"
          detail="A card empty state without a symbol, with a long detail that wraps onto several lines at larger text sizes."
        />
      </View>
      <View className="gap-3">
        <AppText className="text-lg font-t3-semibold">Notices</AppText>
        <Notice message="Connected through Tailscale. Pairing links use your tailnet address." />
        {dismissed ? null : (
          <Notice
            message="Your next message starts a fresh session."
            icon="arrow.clockwise"
            onDismiss={() => setDismissed(true)}
          />
        )}
        <Notice tone="danger" message="This connection cannot browse host folders." />
        <MatterNotice
          tone="danger"
          title="Failed to clone nope"
          message="fatal: unable to access 'https://example.invalid/nope.git/': Could not resolve host: example.invalid"
          messageNumberOfLines={3}
          actions={
            <>
              <Button label="Remove project" onPress={props.onAction} />
              <Button label="Retry" onPress={props.onAction} />
            </>
          }
        />
        <Notice
          floating
          icon="exclamationmark.circle"
          iconTone="danger"
          message="The message couldn't be sent. Try again."
          onDismiss={props.onAction}
          dismissLabel="Dismiss error"
        />
        <Notice
          floating
          tone="danger"
          message="The thread couldn't load. Pull to retry."
          onDismiss={props.onAction}
        />
        <Notice
          floating
          icon="arrow.clockwise"
          message="Your next message starts a fresh session. The agent won't see earlier messages in this thread."
          onDismiss={props.onAction}
        />
      </View>
      <View className="gap-3">
        <AppText className="text-lg font-t3-semibold">Status pills</AppText>
        <View className="flex-row flex-wrap gap-2">
          {CONNECTION_STATES.map((state) => (
            <StatusPill key={state} {...connectionTone(state)} size="compact" />
          ))}
          <StatusPill {...connectionTone("reconnecting", true)} size="compact" />
        </View>
        <View className="flex-row flex-wrap gap-2">
          {CONNECTION_STATES.map((state) => (
            <StatusPill key={state} {...connectionTone(state)} />
          ))}
        </View>
      </View>
      <View className="gap-3">
        <AppText className="text-lg font-t3-semibold">Tone glyphs</AppText>
        <View className="flex-row flex-wrap gap-3">
          {KIT_TONES.map((tone) => (
            <MatterToneGlyph key={tone} tone={tone} symbol="bell.badge" />
          ))}
          {KIT_TONES.map((tone) => (
            <MatterToneGlyph key={`${tone}-tile`} tone={tone} shape="tile" symbol="checklist" />
          ))}
        </View>
      </View>
      <View className="gap-3">
        <AppText className="text-lg font-t3-semibold">Form group and sheet intro</AppText>
        <FormSection title="New branch">
          <FormField
            value={branch}
            onChangeText={setBranch}
            placeholder="feature/mobile-polish"
            accessibilityLabel="New branch name"
          />
          <Button label="Create & checkout" tone="primary" fullWidth onPress={props.onAction} />
        </FormSection>
        <FormSection title="New worktree">
          <FormField placeholder="main" accessibilityLabel="Worktree base branch" />
          <FormField
            placeholder="feature/mobile-thread"
            accessibilityLabel="Worktree branch name"
          />
          <Button label="Create worktree" tone="primary" fullWidth onPress={props.onAction} />
        </FormSection>
        <SheetIntro
          eyebrow="Confirm"
          title="Push to origin?"
          description="Pushes 3 commits on feature/mobile-polish to origin."
        />
        <SheetIntro title="Discard changes?" description="A sheet intro without an eyebrow." />
      </View>
    </View>
  );
}
