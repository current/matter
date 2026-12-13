import { usePreventRemove } from "@react-navigation/native";
import type {
  NativeStackHeaderItem,
  NativeStackHeaderItemMenuAction,
} from "@react-navigation/native-stack";
import { AuthOrchestrationOperateScope, type MatterBotArtifactDetail } from "@t3tools/contracts";
import { useGT } from "gt-react-native";
import {
  type ComponentRef,
  type ReactNode,
  type Ref,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import {
  ActivityIndicator,
  AppState,
  Keyboard,
  Platform,
  type ScrollView,
  Share,
  StyleSheet,
  TextInput,
  View,
} from "react-native";

import * as Dialog from "../../../../components/ui/Dialog";
import { writeGeneratedAttachmentFile } from "../../../../lib/attachmentDownload";
import { useStableCallback } from "../../../../lib/useStableCallback";
import { useEnvironmentScope } from "../../../../state/session";
import { artifactFile, artifactWordName, artifactWordCopy } from "../api/artifactSharing";
import { botArtifacts } from "../api/matterBotArtifacts";
import { isMatterBotsRequestError } from "../api/matterBots";
import { useChatMarkdownStyle } from "../chat/chatMarkdown";
import { useMatterNavigation, useMatterRoute } from "../navigation/matterRoutes";
import { errorHaptic, successHaptic } from "../ui/haptics";
import { MButton } from "../ui/MButton";
import { MEmptyState } from "../ui/MEmptyState";
import { MRow, MSection } from "../ui/MList";
import { MGroupedScreen } from "../ui/MScreen";
import { MText } from "../ui/MText";
import { MatterColors, useMatterTint, useMatterTintFill } from "../ui/tokens";
import { prepareArtifactPreview } from "./artifactPreview";
import { BotArtifactOutline } from "./BotArtifactOutline";
import { BotArtifactPreview } from "./BotArtifactPreview";
import { BotArtifactTable } from "./BotArtifactTable";
import { exceedsArtifactLimit, tableAttachment } from "./BotArtifactTable.logic";
import type { ArtifactStackParams } from "./BotArtifactsSheet";
import { describeBotError } from "./botErrors";
import { useBotRequest } from "./useBotRequest";

type Draft = Pick<MatterBotArtifactDetail, "title" | "content">;

type Copy = "file" | "text" | "docx" | (() => ReturnType<typeof tableAttachment>);

async function shareArtifactCopy(
  copy: Copy,
  shown: MatterBotArtifactDetail | null,
  signal: AbortSignal,
) {
  if (copy === "text") {
    if (!shown) return false;
    await Share.share({ message: shown.content });
    return true;
  }
  let fileCopy: Parameters<typeof writeGeneratedAttachmentFile>[0];
  if (typeof copy === "function") {
    try {
      fileCopy = await copy();
    } catch {
      return "tableError";
    }
  } else if (copy === "docx") {
    if (!shown || signal.aborted) return false;
    fileCopy = await artifactWordCopy(shown);
  } else {
    if (!shown) return false;
    fileCopy = { attachment: artifactFile(shown), bytes: new TextEncoder().encode(shown.content) };
  }
  if (signal.aborted) return false;
  const file = await writeGeneratedAttachmentFile(fileCopy);
  try {
    if (!signal.aborted) await file.share(signal);
    return true;
  } finally {
    file.dispose();
  }
}

export function BotArtifactEditor() {
  const { params } = useMatterRoute<ArtifactStackParams, "Artifact">();
  const { owner, id } = params;
  const key = JSON.stringify([owner.environmentId, owner.botId, id]);
  const read = useBotRequest(() => botArtifacts.read(owner, id!), id !== undefined, key);
  if (id !== undefined && read.value === null) {
    return <ArtifactPending error={read.error} retry={read.reload} />;
  }
  return <Editor key={key} {...params} initial={read.value} />;
}

function ArtifactPending(props: { error: unknown; retry: () => void }) {
  const gt = useGT();
  return (
    <MGroupedScreen>
      {props.error === null ? (
        <ActivityIndicator style={{ marginTop: 64 }} />
      ) : (
        <MEmptyState
          symbol="exclamationmark.triangle"
          title={gt`Couldn’t Open the File`}
          description={
            isMatterBotsRequestError(props.error) && props.error.status === 404
              ? gt`This artifact is no longer available.`
              : describeBotError(props.error, gt)
          }
        >
          <MButton title={gt`Try Again`} size="small" variant="tinted" onPress={props.retry} />
        </MEmptyState>
      )}
    </MGroupedScreen>
  );
}

function Editor(
  props: ArtifactStackParams["Artifact"] & { initial: MatterBotArtifactDetail | null },
) {
  const gt = useGT();
  const navigation = useMatterNavigation<ArtifactStackParams>();
  const { owner } = props;
  const operate = useEnvironmentScope(owner.environmentId, AuthOrchestrationOperateScope);
  const tint = useMatterTint();
  const fill = useMatterTintFill();
  const markdown = useChatMarkdownStyle();
  const [current, setCurrent] = useState(props.initial);
  const [version, setVersion] = useState<number | null>(
    props.version !== undefined && props.version !== props.initial?.version ? props.version : null,
  );
  const [draft, setDraft] = useState<Draft | null>(
    current ? null : (props.starter ?? { title: "", content: "" }),
  );
  const [tableIndex, setTableIndex] = useState<number | null>(
    props.openTable && !current ? 0 : null,
  );
  const sharing = useRef<AbortController | null>(null);
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const body = useRef<ComponentRef<typeof TextInput>>(null);
  const editing = draft !== null;
  const [sections, setSections] = useState<NativeStackHeaderItemMenuAction[]>([]);
  const form = useRef<ComponentRef<typeof ScrollView>>(null);
  const revealCell = useStableCallback(() => {
    const scroll = form.current;
    const frame = scroll?.getNativeScrollRef();
    const content = scroll?.getInnerViewRef();
    const input = TextInput.State.currentlyFocusedInput();
    const keyboard = Keyboard.metrics();
    if (!scroll || !content || !input || !frame || !keyboard) return;
    frame.measureInWindow((_x, top, _width, height) => {
      // iOS sheets report a window origin at the sheet's top, while the keyboard uses the full screen.
      const inset = Platform.OS === "ios" ? keyboard.height : 0;
      const bottom = Math.min(top + height - inset, keyboard.screenY) - 12;
      input.measureInWindow((_left, y, _w, h) => {
        if (y + h <= bottom) return;
        input.measureLayout(content, (_cellX, cellY) => {
          if (form.current === scroll && input === TextInput.State.currentlyFocusedInput()) {
            scroll.scrollTo({ y: cellY - Math.max(0, bottom - top - h), animated: true });
          }
        });
      });
    });
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Native keyboard insets only reveal the caret of a multiline cell.
  useLayoutEffect(() => {
    if (tableIndex === null || !editing) return;
    const listener = Keyboard.addListener("keyboardDidShow", revealCell);
    return () => listener.remove();
  }, [tableIndex, editing, revealCell]);
  const savedId = current?.id;
  const previous = useBotRequest(
    () =>
      savedId !== undefined && version !== null
        ? botArtifacts.read(owner, savedId, version)
        : Promise.resolve(null),
    savedId !== undefined && version !== null,
    JSON.stringify([owner.environmentId, owner.botId, savedId, version]),
  );
  const shown = version === null ? current : previous.value;
  const kind = current?.kind ?? props.kind;
  const dirty =
    draft !== null &&
    (draft.title !== (current?.title ?? "") || draft.content !== (current?.content ?? ""));
  const tooLong = draft !== null && exceedsArtifactLimit(draft.content);
  const canSave = operate && !busy && !!draft?.title.trim() && !tooLong && dirty;
  const title =
    kind === "doc"
      ? gt`Document`
      : kind === "html"
        ? editing
          ? gt`HTML Source`
          : gt`HTML Page`
        : editing
          ? gt`React Source`
          : gt`React App`;

  const showVersion = useStableCallback((number: number | null) => {
    setTableIndex(null);
    setVersion(number);
  });
  const perform = (
    request: () => Promise<MatterBotArtifactDetail>,
    onError: (error: unknown) => void,
  ) => {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    void request().then(
      (artifact) => {
        pending.current = false;
        setBusy(false);
        setCurrent(artifact);
        showVersion(null);
        setDraft(null);
        successHaptic();
      },
      (error: unknown) => {
        pending.current = false;
        setBusy(false);
        errorHaptic();
        onError(error);
      },
    );
  };
  const save = useStableCallback(() => {
    if (!canSave || !draft) return;
    const input = { title: draft.title.trim(), content: draft.content };
    const failed = (error: unknown) =>
      Dialog.alert(
        gt`Couldn’t Save the File`,
        isMatterBotsRequestError(error) && error.code === "limit"
          ? gt`This bot has reached its artifact storage limit.`
          : describeBotError(error, gt),
      );
    const create = () => perform(() => botArtifacts.create(owner, { ...input, kind }), failed);
    if (!current) return create();
    perform(
      () => botArtifacts.update(owner, current.id, { ...input, expectedVersion: current.version }),
      (error) => {
        if (
          !isMatterBotsRequestError(error) ||
          (error.status !== 409 && error.code !== "not_found")
        ) {
          return failed(error);
        }
        const conflict = error.status === 409;
        const reload = () =>
          perform(
            () => botArtifacts.read(owner, current.id),
            (error) => Dialog.alert(gt`Couldn’t Open the File`, describeBotError(error, gt)),
          );
        Dialog.alert(
          conflict ? gt`Changed Since You Opened It` : gt`This artifact is no longer available.`,
          conflict ? gt`Loading the newer version will discard your edits.` : undefined,
          [
            { text: gt`Keep Editing`, style: "cancel" },
            { text: gt`Save a Copy`, onPress: create },
            ...(conflict
              ? [{ text: gt`Load Newer Version`, style: "destructive" as const, onPress: reload }]
              : []),
          ],
        );
      },
    );
  });
  const edit = useStableCallback(() => {
    if (shown && operate && !pending.current) {
      setDraft({ title: shown.title, content: shown.content });
    }
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Cancel a pending native handoff when the editor closes.
  useLayoutEffect(() => {
    return () => sharing.current?.abort();
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- Switching drafts, revisions or tables also invalidates an in-flight export.
  }, [shown, draft, tableIndex, operate]);
  const shareCopy = useStableCallback(async (copy: Copy) => {
    if (pending.current || !navigation.isFocused() || AppState.currentState !== "active") return;
    if (draft && (!operate || typeof copy === "string")) return;
    const controller = new AbortController();
    sharing.current = controller;
    pending.current = true;
    const unsubscribe = navigation.addListener("blur", () => controller.abort());
    const appState = AppState.addEventListener("change", (state) => {
      if (state !== "active") controller.abort();
    });
    const shared = await shareArtifactCopy(copy, shown, controller.signal).catch(() => false);
    unsubscribe();
    appState.remove();
    sharing.current = null;
    pending.current = false;
    if (controller.signal.aborted) return;
    if (shared === "tableError") {
      Dialog.alert(
        gt`Couldn’t Share This Table`,
        gt`Couldn’t export this table to Excel. Try CSV instead.`,
      );
    } else if (!shared) {
      Dialog.alert(gt`Couldn’t Share This Version`, gt`Could not open the share sheet. Try again.`);
    }
  });
  usePreventRemove(dirty || busy, ({ data }) => {
    if (pending.current) return;
    Dialog.confirm({
      title: gt`Discard Changes?`,
      message: gt`Your unsaved changes will be lost.`,
      cancelText: gt`Keep Editing`,
      confirmText: gt`Discard Changes`,
      destructive: true,
      onConfirm: () => navigation.dispatch(data.action),
    });
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the sheet swipe belongs to the parent, the native back button to the editor
  useLayoutEffect(() => {
    const sheet = navigation.getParent();
    if (!dirty && !busy) return;
    sheet?.setOptions({ gestureEnabled: false });
    return () => sheet?.setOptions({ gestureEnabled: true });
  }, [navigation, dirty, busy]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the version menu and editing actions are native bar items
  useLayoutEffect(() => {
    const items: NativeStackHeaderItem[] = [];
    if (editing) {
      const done = !dirty && current !== null;
      items.push({
        type: "button",
        label: done ? gt`Done` : busy ? gt`Saving…` : gt`Save`,
        disabled: !done && !canSave,
        variant: done || canSave ? "done" : "plain",
        tintColor: done || canSave ? fill : undefined,
        onPress: () => {
          if (!done) return save();
          setTableIndex(null);
          setDraft(null);
        },
      });
    } else {
      const history: NativeStackHeaderItemMenuAction[] =
        current && current.version > 1
          ? Array.from({ length: current.version }, (_, index) => {
              const number = current.version - index;
              return {
                type: "action",
                label:
                  index === 0
                    ? gt`Version ${{ version: number }} (Latest)`
                    : gt`Version ${{ version: number }}`,
                state: (version ?? current.version) === number ? "on" : "off",
                onPress: () => showVersion(index === 0 ? null : number),
              };
            })
          : [];
      if (sections.length) {
        items.push({
          type: "menu",
          label: gt`Jump to Section`,
          accessibilityLabel: history.length
            ? gt`Sections and Version History`
            : gt`Jump to Section`,
          icon: { type: "sfSymbol", name: "list.bullet" },
          menu: {
            title: gt`Jump to Section`,
            items: history.length
              ? [
                  {
                    type: "submenu",
                    label: gt`Version History`,
                    icon: { type: "sfSymbol", name: "clock.arrow.circlepath" },
                    items: history,
                  },
                  ...sections,
                ]
              : sections,
          },
        });
      } else if (history.length) {
        items.push({
          type: "menu",
          label: gt`Version History`,
          icon: { type: "sfSymbol", name: "clock.arrow.circlepath" },
          menu: { title: gt`Version History`, items: history },
        });
      }
      if (shown) {
        const file = artifactFile(shown);
        items.push({
          type: "menu",
          label: gt`Share`,
          icon: { type: "sfSymbol", name: "square.and.arrow.up" },
          menu: {
            title: gt`Version ${{ version: shown.version }}`,
            items: [
              {
                type: "action",
                label: gt`Share File`,
                description: file.name,
                icon: { type: "sfSymbol", name: "doc" },
                onPress: () => void shareCopy("file"),
              },
              ...(shown.kind === "doc"
                ? [
                    {
                      type: "action" as const,
                      label: gt`Share Word Document`,
                      description: artifactWordName(shown),
                      icon: { type: "sfSymbol" as const, name: "doc.text" as const },
                      onPress: () => void shareCopy("docx"),
                    },
                  ]
                : []),
              {
                type: "action",
                label: gt`Share Text`,
                disabled: !shown.content,
                icon: { type: "sfSymbol", name: "text.alignleft" },
                onPress: () => void shareCopy("text"),
              },
              ...(operate && version === null
                ? [
                    {
                      type: "action" as const,
                      label: gt`Read-Only Link…`,
                      icon: { type: "sfSymbol" as const, name: "link" as const },
                      onPress: () =>
                        navigation.push("ArtifactLink", {
                          owner,
                          id: shown.id,
                          title: shown.title,
                          version: shown.version,
                        }),
                    },
                  ]
                : []),
            ],
          },
        });
      }
      if (operate && shown) {
        items.push({
          type: "button",
          label: gt`Edit`,
          onPress: edit,
        });
      }
    }
    navigation.setOptions({ title, unstable_headerRightItems: () => items });
  }, [
    navigation,
    title,
    gt,
    current,
    version,
    shown,
    editing,
    dirty,
    busy,
    canSave,
    fill,
    operate,
    owner,
    shareCopy,
    sections,
    showVersion,
    save,
    edit,
  ]);

  const updateContent = useStableCallback((content: string) => {
    if (operate && !busy) setDraft((text) => text && { ...text, content });
  });
  const source = draft ?? shown;
  const tables =
    kind === "doc" && source && (editing || source.content.includes("|")) ? (
      <>
        <MRow
          title={
            tableIndex === null
              ? editing
                ? gt`Edit Tables`
                : gt`View Tables`
              : editing
                ? gt`Edit Markdown`
                : gt`View Document`
          }
          icon={
            tableIndex === null
              ? { name: "tablecells", tile: MatterColors.green }
              : { name: "doc.text.fill", tile: MatterColors.blue }
          }
          accessory="none"
          disabled={busy || (tooLong && tableIndex === null)}
          onPress={() => setTableIndex(tableIndex === null ? 0 : null)}
        />
        {tableIndex !== null ? (
          <BotArtifactTable
            content={source.content}
            selected={tableIndex}
            onFocus={revealCell}
            onSelect={setTableIndex}
            onChange={editing && operate ? updateContent : null}
            disabled={busy || (editing && !operate)}
            onShare={(table, number, format) =>
              void shareCopy(() =>
                tableAttachment(
                  source.title,
                  draft ? null : (shown?.version ?? null),
                  table,
                  number,
                  format,
                ),
              )
            }
          />
        ) : null}
      </>
    ) : null;
  const code =
    kind !== "doc" ? { fontFamily: markdown.monoFontFamily, fontSize: 15, letterSpacing: 0 } : null;
  if (draft) {
    return (
      <MGroupedScreen keyboard scrollRef={form}>
        <MSection
          captionInk={tooLong ? MatterColors.errorInk : MatterColors.secondaryInk}
          header={
            tooLong
              ? gt`Keep the content under 256 KB.`
              : version !== null
                ? gt`Saving version ${{ version }} creates a new version.`
                : undefined
          }
        >
          <TextInput
            autoFocus={!current && !props.starter}
            editable={operate && !busy}
            accessibilityLabel={gt`Title`}
            placeholder={gt`Title`}
            placeholderTextColor={MatterColors.placeholder}
            selectionColor={tint}
            maxLength={160}
            returnKeyType={tableIndex === null ? "next" : "done"}
            onSubmitEditing={() => body.current?.focus()}
            value={draft.title}
            onChangeText={(title) => setDraft((text) => text && { ...text, title })}
            style={styles.title}
          />
          {tables}
          {tableIndex === null ? (
            <TextInput
              ref={body}
              accessibilityLabel={title}
              placeholder={kind === "doc" ? "Markdown" : title}
              placeholderTextColor={MatterColors.placeholder}
              multiline
              textAlignVertical="top"
              editable={operate && !busy}
              autoCapitalize={kind === "doc" ? "sentences" : "none"}
              autoCorrect={kind === "doc"}
              spellCheck={kind === "doc"}
              selectionColor={tint}
              scrollEnabled={false}
              value={draft.content}
              onChangeText={updateContent}
              style={[styles.input, code]}
            />
          ) : null}
        </MSection>
      </MGroupedScreen>
    );
  }
  if (!shown) return <ArtifactPending error={previous.error} retry={previous.reload} />;
  return (
    <SavedRevision
      key={`${shown.id}:${shown.version}`}
      shown={shown}
      latestVersion={version !== null && current ? current.version : null}
      operate={operate}
      onLatest={() => showVersion(null)}
      tables={tables}
      scrollRef={form}
    >
      {tableIndex !== null ? null : shown.kind === "doc" ? (
        <BotArtifactOutline
          markdown={shown.content}
          textStyle={markdown}
          scrollRef={form}
          onSections={setSections}
        />
      ) : (
        <MText selectable style={code}>
          {shown.content}
        </MText>
      )}
    </SavedRevision>
  );
}

function SavedRevision(props: {
  readonly shown: MatterBotArtifactDetail;
  readonly latestVersion: number | null;
  readonly operate: boolean;
  readonly onLatest: () => void;
  readonly tables: ReactNode;
  readonly scrollRef: Ref<ComponentRef<typeof ScrollView>>;
  readonly children: ReactNode;
}) {
  const gt = useGT();
  const { shown, latestVersion } = props;
  const [preview, setPreview] = useState<ReturnType<typeof prepareArtifactPreview> | null>(null);
  const [showSource, setShowSource] = useState(false);
  const versionLabel =
    latestVersion !== null
      ? gt`Version ${{ version: shown.version }} of ${{ count: latestVersion }}`
      : gt`Version ${{ version: shown.version }}`;
  if (preview && typeof preview === "object") {
    return (
      <BotArtifactPreview
        document={preview}
        versionLabel={versionLabel}
        onStop={() => {
          setPreview(null);
          setShowSource(true);
        }}
        onFailure={() => setPreview("failed")}
      />
    );
  }

  const { kind, content } = shown;
  return (
    <MGroupedScreen scrollRef={props.scrollRef}>
      <MSection>
        <View style={styles.page}>
          <MText accessibilityRole="header" variant="title2">
            {shown.title}
          </MText>
          <MText variant="footnote" color="secondaryInk">
            {[
              versionLabel,
              new Date(shown.updatedAt).toLocaleString([], {
                dateStyle: "medium",
                timeStyle: "short",
              }),
            ].join(" · ")}
          </MText>
        </View>
        {latestVersion !== null ? (
          <MRow
            action
            title={gt`Show Latest Version`}
            subtitle={
              props.operate
                ? gt`You’re viewing an earlier version. Edits will be saved as a new version.`
                : gt`You’re viewing an earlier version.`
            }
            detailColor="secondaryInk"
            accessory="none"
            onPress={props.onLatest}
          />
        ) : null}
        {kind !== "doc" &&
          (preview === "unsupported" ? (
            <MRow
              title={gt`Preview Unavailable`}
              subtitle={
                kind === "react"
                  ? gt`Offline previews support simple JSX with local data and controls. You can read the source below.`
                  : gt`This page needs visible HTML that works without scripts or external files. You can read the source below.`
              }
              detailColor="secondaryInk"
            />
          ) : (
            <MRow
              action
              icon={{ name: "play.fill", tile: MatterColors.blue }}
              title={preview === "failed" ? gt`Try Again` : gt`Open Offline Preview`}
              subtitle={
                preview === "failed"
                  ? gt`Couldn’t load the preview. You can read the source below.`
                  : gt`App scripts and network requests are blocked. Changes disappear when you stop.`
              }
              detailColor="secondaryInk"
              accessory="none"
              onPress={() => setPreview(prepareArtifactPreview(kind, content))}
            />
          ))}
        {kind !== "doc" && preview === null ? (
          <MRow
            title={showSource ? gt`Hide Source` : gt`View Source`}
            icon={{ name: "chevron.left.forwardslash.chevron.right", tile: MatterColors.indigo }}
            accessory="none"
            onPress={() => setShowSource((opened) => !opened)}
          />
        ) : null}
        {props.tables}
        {props.children && (kind === "doc" || preview !== null || showSource) ? (
          <View style={styles.page}>{props.children}</View>
        ) : null}
      </MSection>
    </MGroupedScreen>
  );
}

const styles = StyleSheet.create({
  page: { padding: 16, gap: 6 },
  title: {
    minHeight: 56,
    paddingHorizontal: 16,
    paddingVertical: 14,
    fontSize: 22,
    fontWeight: "700",
    color: MatterColors.label,
  },
  input: {
    minHeight: 300,
    paddingHorizontal: 16,
    paddingVertical: 14,
    fontSize: 17,
    lineHeight: 24,
    color: MatterColors.label,
  },
});
