import { useAtomValue } from "@effect/atom-react";
import { usePreventRemove } from "@react-navigation/native";
import type {
  NativeStackHeaderItem,
  NativeStackHeaderItemMenuAction,
} from "@react-navigation/native-stack";
import {
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  type MatterBotArtifactDetail,
} from "@t3tools/contracts";
import * as Option from "effect/Option";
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
  AccessibilityInfo,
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
import { useDeadlinePassed } from "../../../../lib/clock";
import { useStableCallback } from "../../../../lib/useStableCallback";
import { useEnvironmentPresentation } from "../../../../state/presentation";
import {
  environmentSession,
  readEnvironmentScope,
  useEnvironmentScope,
  usePreparedConnection,
} from "../../../../state/session";
import { artifactFile, artifactWordName, artifactWordCopy } from "../api/artifactSharing";
import { botArtifacts, type ArtifactOwner } from "../api/matterBotArtifacts";
import {
  isBotReadCurrent,
  isMatterBotsRequestError,
  useBotConversationTarget,
  useMachineBot,
  useMatterBots,
} from "../api/matterBots";
import { artifactPdfName } from "@t3tools/shared/matterArtifactFile";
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

type PdfCopy = {
  readonly pdf: MatterBotArtifactDetail;
  readonly sessionId: string;
  readonly origin: string;
};

type Copy = "file" | "text" | "docx" | PdfCopy | (() => ReturnType<typeof tableAttachment>);

function useArtifactConnection({ environmentId }: ArtifactOwner) {
  const session = useAtomValue(environmentSession.sessionStateValueAtom(environmentId));
  const expired = useDeadlinePassed(session?.expiresAt?.epochMilliseconds ?? null);
  const read = useEnvironmentScope(environmentId, AuthOrchestrationReadScope);
  const origin = Option.getOrNull(usePreparedConnection(environmentId))?.httpBaseUrl;
  return read && !expired && session?.sessionId && origin
    ? { sessionId: session.sessionId, origin }
    : null;
}

function useArtifactTarget(
  { environmentId, botId, threadId }: ArtifactOwner,
  shown: MatterBotArtifactDetail | null,
  connection: ReturnType<typeof useArtifactConnection>,
) {
  const bot = useMachineBot(environmentId, botId);
  const target = useBotConversationTarget(bot, threadId);
  const roster = useMatterBots();
  return shown?.botId === botId &&
    connection &&
    bot &&
    (threadId === undefined || target !== undefined) &&
    !roster.failedIds.includes(environmentId)
    ? connection
    : null;
}

async function shareArtifactCopy(
  copy: Copy,
  shown: MatterBotArtifactDetail | null,
  owner: ArtifactOwner,
  signal: AbortSignal,
) {
  const cancelled = () =>
    signal.aborted || (typeof copy === "object" && !isBotReadCurrent(owner, copy));
  if (cancelled()) return false;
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
  } else if (typeof copy === "object") {
    fileCopy = await botArtifacts.pdf(owner, copy.pdf, signal);
  } else if (copy === "docx") {
    if (!shown || signal.aborted) return false;
    fileCopy = await artifactWordCopy(shown);
  } else {
    if (!shown) return false;
    fileCopy = { attachment: artifactFile(shown), bytes: new TextEncoder().encode(shown.content) };
  }
  if (cancelled()) return false;
  const file = await writeGeneratedAttachmentFile(fileCopy);
  try {
    if (!cancelled()) await file.share(signal);
    return true;
  } finally {
    file.dispose();
  }
}

export function BotArtifactEditor() {
  const { params, key: routeKey } = useMatterRoute<ArtifactStackParams, "Artifact">();
  const { owner, id } = params;
  const connection = useArtifactConnection(owner);
  // Keep edits through a transient disconnect, but never carry a document to a different session.
  const scope = connection ? JSON.stringify([connection.sessionId, connection.origin]) : null;
  const [reader, setReader] = useState(scope);
  if (scope !== null && scope !== reader) setReader(scope);
  const key = JSON.stringify([
    routeKey,
    reader,
    owner.environmentId,
    owner.botId,
    owner.threadId,
    id,
    params.version,
  ]);
  const read = useBotRequest(
    () => botArtifacts.read(owner, id!),
    id !== undefined && connection !== null,
    key,
  );
  if (id !== undefined && read.value === null) {
    return <ArtifactPending offline={!connection} error={read.error} retry={read.reload} />;
  }
  return <Editor key={key} {...params} connection={connection} initial={read.value} />;
}

function ArtifactPending(props: { offline: boolean; error: unknown; retry: () => void }) {
  const gt = useGT();
  const navigation = useMatterNavigation<ArtifactStackParams>();
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- A reused native route keeps the previous file's toolbar until it is replaced.
  useLayoutEffect(() => {
    navigation.setOptions({ title: gt`Artifact`, unstable_headerRightItems: () => [] });
  }, [navigation, gt]);
  return (
    <MGroupedScreen>
      {props.error === null && !props.offline ? (
        <ActivityIndicator style={{ marginTop: 64 }} />
      ) : (
        <MEmptyState
          symbol="exclamationmark.triangle"
          title={gt`Couldn’t Open the File`}
          description={
            props.offline
              ? gt`Check your connection and access to this bot.`
              : isMatterBotsRequestError(props.error) && props.error.status === 404
                ? gt`This artifact is no longer available.`
                : describeBotError(props.error, gt)
          }
        >
          {!props.offline ? (
            <MButton title={gt`Try Again`} size="small" variant="tinted" onPress={props.retry} />
          ) : null}
        </MEmptyState>
      )}
    </MGroupedScreen>
  );
}

function Editor(
  props: ArtifactStackParams["Artifact"] & {
    initial: MatterBotArtifactDetail | null;
    connection: ReturnType<typeof useArtifactConnection>;
  },
) {
  const gt = useGT();
  const navigation = useMatterNavigation<ArtifactStackParams>();
  const { owner } = props;
  const operate =
    useEnvironmentScope(owner.environmentId, AuthOrchestrationOperateScope) && !!props.connection;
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
  const mounted = useRef(false);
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
    savedId !== undefined && version !== null && !!props.connection,
    JSON.stringify([owner.environmentId, owner.botId, savedId, version]),
  );
  const shown = version === null ? current : previous.value;
  // Historical reads carry the current policy, even when the content is older.
  const policy = version === null ? props.initial : previous.value;
  if (
    current &&
    policy?.id === current.id &&
    policy.botReadOnly !== undefined &&
    policy.botAccessVersion !== undefined &&
    current.botAccessVersion !== undefined &&
    current.botReadOnly !== undefined &&
    policy.botAccessVersion > current.botAccessVersion
  ) {
    setCurrent({
      ...current,
      botReadOnly: policy.botReadOnly,
      botAccessVersion: policy.botAccessVersion,
    });
  }
  const target = useArtifactTarget(owner, shown, props.connection);
  const pdfCopy =
    shown?.kind === "doc" && shown.canExportPdf === true && target
      ? { pdf: shown, ...target }
      : null;
  const { presentation } = useEnvironmentPresentation(owner.environmentId);
  const canManage = operate && target !== null && presentation?.connection.phase === "connected";
  const accessFile =
    canManage &&
    !editing &&
    version === null &&
    current?.botReadOnly !== undefined &&
    current.botAccessVersion !== undefined
      ? current
      : null;
  const [exportingPdf, setExportingPdf] = useState(false);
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
    if (pending.current && !sharing.current) return;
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
  const canManageSnapshot = useStableCallback(
    (file: MatterBotArtifactDetail, expectedDraft: Draft | null) =>
      mounted.current &&
      (expectedDraft === null ? accessFile : current) === file &&
      draft === expectedDraft &&
      canManage &&
      target !== null &&
      navigation.isFocused() &&
      AppState.currentState === "active" &&
      isBotReadCurrent(owner, target) &&
      readEnvironmentScope(owner.environmentId, AuthOrchestrationOperateScope),
  );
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
    const create = () => {
      if (current && !canManageSnapshot(current, draft)) return;
      perform(() => botArtifacts.create(owner, { ...input, kind }, current?.botReadOnly), failed);
    };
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
        const reload = () => {
          if (!canManageSnapshot(current, draft)) return;
          perform(
            () => botArtifacts.read(owner, current.id),
            (error) => Dialog.alert(gt`Couldn’t Open the File`, describeBotError(error, gt)),
          );
        };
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
    mounted.current = true;
    return () => {
      mounted.current = false;
      sharing.current?.abort();
    };
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- Switching drafts, revisions or tables also invalidates an in-flight export.
  }, [shown, draft, tableIndex, operate, pdfCopy?.origin, pdfCopy?.sessionId]);
  const confirmAccess = useStableCallback((file: MatterBotArtifactDetail) => {
    if (pending.current || !canManageSnapshot(file, null)) return;
    const protect = !file.botReadOnly;
    const change = async (reload: boolean) => {
      if (pending.current || !canManageSnapshot(file, null)) return;
      pending.current = true;
      setBusy(true);
      try {
        const updated = reload
          ? await botArtifacts.read(owner, file.id)
          : await botArtifacts.setBotAccess(owner, file, protect);
        if (!canManageSnapshot(file, null)) return;
        if (updated.version !== file.version) setTableIndex(null);
        setCurrent(updated);
        if (!reload) {
          successHaptic();
          AccessibilityInfo.announceForAccessibility(
            protect ? gt`Read-only for bot` : gt`Bot edits allowed`,
          );
        }
      } catch (error) {
        if (!canManageSnapshot(file, null)) return;
        errorHaptic();
        if (!reload && isMatterBotsRequestError(error) && error.status === 409) {
          Dialog.confirm({
            title: gt`Changed Since You Opened It`,
            message: gt`Reload to see the latest version and bot access.`,
            confirmText: gt`Reload`,
            onConfirm: () => void change(true),
          });
        } else {
          Dialog.alert(
            reload ? gt`Couldn’t Open the File` : gt`Couldn’t Change Bot Access`,
            isMatterBotsRequestError(error) && error.status === 404
              ? gt`This artifact is no longer available.`
              : describeBotError(error, gt),
          );
        }
      } finally {
        pending.current = false;
        setBusy(false);
      }
    };
    Dialog.confirm({
      title: protect
        ? gt`Protect “${{ title: file.title }}” from Bot Edits?`
        : gt`Allow Bot Edits to “${{ title: file.title }}”?`,
      message: protect
        ? gt`The bot and its routines can still read all versions of this artifact. People with edit access can change it.`
        : gt`The bot and its routines can edit this artifact again. People with edit access can still change it.`,
      confirmText: protect ? gt`Protect from Bot Edits` : gt`Allow Bot Edits`,
      onConfirm: () => void change(false),
    });
  });
  const shareCopy = useStableCallback(async (copy: Copy, expected = shown) => {
    if (
      !mounted.current ||
      !props.connection ||
      expected !== shown ||
      pending.current ||
      !navigation.isFocused() ||
      AppState.currentState !== "active"
    )
      return;
    if (draft && (!operate || typeof copy !== "function")) return;
    if (typeof copy === "object") {
      // Native menu callbacks can outlive the revision or the account that opened them.
      if (
        !pdfCopy ||
        copy.pdf !== shown ||
        copy.sessionId !== pdfCopy.sessionId ||
        copy.origin !== pdfCopy.origin
      ) {
        return;
      }
      setExportingPdf(true);
    }
    const controller = new AbortController();
    sharing.current = controller;
    pending.current = true;
    const unsubscribe = navigation.addListener("blur", () => controller.abort());
    const appState = AppState.addEventListener("change", (state) => {
      if (state !== "active") controller.abort();
    });
    const shared = await shareArtifactCopy(copy, shown, owner, controller.signal).catch(
      () => false,
    );
    unsubscribe();
    appState.remove();
    sharing.current = null;
    pending.current = false;
    if (typeof copy === "object") setExportingPdf(false);
    if (controller.signal.aborted) return;
    if (shared === "tableError") {
      Dialog.alert(
        gt`Couldn’t Share This Table`,
        gt`Couldn’t export this table to Excel. Try CSV instead.`,
      );
    } else if (!shared && typeof copy === "object") {
      if (isBotReadCurrent(owner, copy)) {
        Dialog.alert(
          gt`Couldn’t Share This Version`,
          gt`PDF export failed. Try again or share a Word document.`,
        );
      }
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
          disabled: busy,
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
          disabled: busy,
          icon: { type: "sfSymbol", name: "clock.arrow.circlepath" },
          menu: { title: gt`Version History`, items: history },
        });
      }
      if (shown && props.connection) {
        const file = artifactFile(shown);
        const accessActions: NativeStackHeaderItemMenuAction[] = accessFile
          ? [
              {
                type: "action",
                label: accessFile.botReadOnly ? gt`Allow Bot Edits` : gt`Protect from Bot Edits`,
                icon: { type: "sfSymbol", name: accessFile.botReadOnly ? "lock.open" : "lock" },
                onPress: () => confirmAccess(accessFile),
              },
            ]
          : [];
        items.push({
          type: "menu",
          label: exportingPdf ? gt`Exporting PDF…` : gt`Share`,
          ...(accessFile && !exportingPdf ? { accessibilityLabel: gt`Share and Bot Access` } : {}),
          disabled: exportingPdf || busy,
          icon: { type: "sfSymbol", name: exportingPdf ? "hourglass" : "square.and.arrow.up" },
          menu: {
            title: gt`Version ${{ version: shown.version }}`,
            items: [
              {
                type: "action",
                label: gt`Share File`,
                description: file.name,
                icon: { type: "sfSymbol", name: "doc" },
                onPress: () => void shareCopy("file", shown),
              },
              ...(shown.kind === "doc"
                ? [
                    {
                      type: "action" as const,
                      label: gt`Share Word Document`,
                      description: artifactWordName(shown),
                      icon: { type: "sfSymbol" as const, name: "doc.text" as const },
                      onPress: () => void shareCopy("docx", shown),
                    },
                  ]
                : []),
              ...(pdfCopy
                ? [
                    {
                      type: "action" as const,
                      label: gt`Share PDF`,
                      description: artifactPdfName(shown),
                      icon: { type: "sfSymbol" as const, name: "doc.richtext" as const },
                      onPress: () => void shareCopy(pdfCopy, shown),
                    },
                  ]
                : []),
              {
                type: "action",
                label: gt`Share Text`,
                disabled: !shown.content,
                icon: { type: "sfSymbol", name: "text.alignleft" },
                onPress: () => void shareCopy("text", shown),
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
              ...accessActions,
            ],
          },
        });
      }
      if (operate && shown) {
        items.push({
          type: "button",
          label: gt`Edit`,
          disabled: exportingPdf || busy,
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
    props.connection,
    owner,
    accessFile,
    confirmAccess,
    shareCopy,
    pdfCopy,
    exportingPdf,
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
  const protection = current?.botReadOnly ? gt`Read-only for bot` : null;
  if (draft) {
    return (
      <MGroupedScreen keyboard scrollRef={form}>
        <MSection
          captionInk={tooLong ? MatterColors.errorInk : MatterColors.secondaryInk}
          header={[
            protection,
            tooLong
              ? gt`Keep the content under 256 KB.`
              : version !== null
                ? gt`Saving version ${{ version }} creates a new version.`
                : null,
          ]
            .filter(Boolean)
            .join(" · ")}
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
  if (!shown) {
    return (
      <ArtifactPending offline={!props.connection} error={previous.error} retry={previous.reload} />
    );
  }
  return (
    <SavedRevision
      key={`${shown.id}:${shown.version}`}
      shown={shown}
      protection={protection}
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
  readonly protection: string | null;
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
  const versionLabel = [
    latestVersion !== null
      ? gt`Version ${{ version: shown.version }} of ${{ count: latestVersion }}`
      : gt`Version ${{ version: shown.version }}`,
    props.protection,
  ]
    .filter(Boolean)
    .join(" · ");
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
