import { useAtomValue } from "@effect/atom-react";
import { usePreventRemove } from "@react-navigation/native";
import type {
  NativeStackHeaderItem,
  NativeStackHeaderItemMenuAction,
} from "@react-navigation/native-stack";
import { AuthOrchestrationOperateScope, AuthOrchestrationReadScope } from "@t3tools/contracts";
import {
  artifactClient,
  latestArtifact,
  reviewArtifact,
  saveReview,
  type ArtifactDetail,
  type ArtifactOwner,
  type EditorReview,
} from "../api/artifactClient";
import { chatArtifacts } from "../api/chatArtifacts";
import * as Option from "effect/Option";
import { artifactSourceView } from "@t3tools/shared/matterArtifactMedia";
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
import { appAtomRegistry } from "../../../../state/atom-registry";
import {
  environmentPresentations,
  useEnvironmentPresentation,
} from "../../../../state/presentation";
import {
  environmentSession,
  readEnvironmentScope,
  useEnvironmentScope,
  usePreparedConnection,
} from "../../../../state/session";
import { artifactFile, artifactWordName, artifactWordCopy } from "../api/artifactSharing";
import { botArtifacts } from "../api/matterBotArtifacts";
import {
  isBotReadCurrent,
  isMachineReadCurrent,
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
import { BotArtifactComparison } from "./BotArtifactComparison";
import { BotArtifactOutline } from "./BotArtifactOutline";
import {
  type ArtifactPreview,
  BotArtifactPreview,
  BotUiArtifactPreview,
  openArtifactPreview,
} from "./BotArtifactPreview";
import { BotArtifactTable } from "./BotArtifactTable";
import { exceedsArtifactLimit, tableAttachment } from "./BotArtifactTable.logic";
import type { ArtifactStackParams } from "./BotArtifactsSheet";
import { describeArtifactError } from "./botErrors";
import { useBotRequest } from "./useBotRequest";

type Draft = Pick<ArtifactDetail, "title" | "content">;

type EditorSnapshot = {
  draft: Draft | null;
  conflict: "changed" | "missing" | null;
  latest: ArtifactDetail | null;
  comparison: EditorReview | "unsupported" | "history" | null;
};

function initialSnapshot(draft: Draft | null): EditorSnapshot {
  return { draft, conflict: null, latest: null, comparison: null };
}

type PdfCopy = {
  readonly pdf: ArtifactDetail;
  readonly sessionId: string;
  readonly origin: string;
};

type Copy = "file" | "text" | "docx" | PdfCopy | (() => ReturnType<typeof tableAttachment>);

function useArtifactConnection({ environmentId, botId }: ArtifactOwner) {
  const session = useAtomValue(environmentSession.sessionStateValueAtom(environmentId));
  const expired = useDeadlinePassed(session?.expiresAt?.epochMilliseconds ?? null);
  const read = useEnvironmentScope(environmentId, AuthOrchestrationReadScope);
  const operate = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const origin = Option.getOrNull(usePreparedConnection(environmentId))?.httpBaseUrl;
  return read && (botId !== undefined || operate) && !expired && session?.sessionId && origin
    ? { sessionId: session.sessionId, origin }
    : null;
}

function useArtifactTarget(
  { environmentId, botId, threadId }: ArtifactOwner,
  shown: ArtifactDetail | null,
  connection: ReturnType<typeof useArtifactConnection>,
) {
  const bot = useMachineBot(environmentId, botId ?? "");
  const target = useBotConversationTarget(bot, threadId);
  const roster = useMatterBots();
  if (botId === undefined)
    return !shown || ("threadId" in shown && shown.threadId === threadId) ? connection : null;
  return (!shown || ("botId" in shown && shown.botId === botId)) &&
    connection &&
    bot &&
    (threadId === undefined || target !== undefined) &&
    !roster.failedIds.includes(environmentId)
    ? connection
    : null;
}

function currentReader(owner: ArtifactOwner, expected: { sessionId: string; origin: string }) {
  return owner.botId === undefined
    ? isMachineReadCurrent(owner, expected) &&
        readEnvironmentScope(owner.environmentId, AuthOrchestrationOperateScope)
    : isBotReadCurrent(owner, expected);
}
async function shareArtifactCopy(
  copy: Copy,
  shown: ArtifactDetail | null,
  owner: ArtifactOwner,
  signal: AbortSignal,
) {
  const cancelled = () =>
    signal.aborted || (typeof copy === "object" && !currentReader(owner, copy));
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
    if (owner.botId === undefined && "threadId" in copy.pdf)
      fileCopy = await chatArtifacts(owner).pdf(copy.pdf, signal);
    else if (owner.botId !== undefined && "botId" in copy.pdf)
      fileCopy = await botArtifacts.pdf(owner, copy.pdf, signal);
    else return false;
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
  const read = useBotRequest<ArtifactDetail>(
    () => artifactClient(owner).read(id!),
    id !== undefined && connection !== null,
    key,
  );
  // A reconnect can fail after editing began. Keep the same editor mounted for this reader.
  const [cached, setCached] = useState({ key, value: read.value });
  if (cached.key !== key || (read.value && cached.value !== read.value)) {
    setCached({ key, value: read.value });
  }
  const initial = read.value ?? (cached.key === key ? cached.value : null);
  if (id !== undefined && initial === null) {
    return <ArtifactPending offline={!connection} error={read.error} retry={read.reload} />;
  }
  const denied =
    isMatterBotsRequestError(read.error) &&
    (read.error.status === 401 || read.error.status === 403);
  return (
    <Editor
      key={key}
      {...params}
      connection={denied ? null : connection}
      initial={initial}
      denied={denied ? read.error : null}
      retry={read.reload}
    />
  );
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
              ? gt`Check your connection and try again.`
              : describeArtifactError(props.error, gt)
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

const accessVersion = (revision: ArtifactDetail | null | undefined) =>
  revision?.botAccessVersion ?? -1;

type EditAction = "save" | "compare" | "copy" | "load" | "keep";

async function resolveEdit({
  action,
  owner,
  current,
  known,
  kind,
  snapshot,
  problem,
  allowed,
}: {
  action: EditAction;
  owner: ArtifactOwner;
  current: ArtifactDetail | null;
  known: ArtifactDetail | null;
  kind: ArtifactDetail["kind"];
  snapshot: EditorSnapshot;
  problem: EditorSnapshot["conflict"];
  allowed: () => boolean;
}) {
  const { draft, comparison } = snapshot;
  const reading = action === "compare" || action === "load";
  let copySource: ArtifactDetail | null = null;
  try {
    let result: ArtifactDetail | null;
    if (reading) {
      if (!current || !known) return;
      result = await latestArtifact(owner, known, allowed);
      if (!allowed()) return;
      if (problem === "changed" && result.version <= current.version)
        throw new Error("Stale artifact");
      if (action === "compare") {
        const review = draft ? reviewArtifact(known, result, draft) : "history";
        if (review === "invalid") throw new Error("Invalid artifact review");
        return { type: "compare", latest: result, comparison: review } as const;
      }
    } else if (action === "keep") {
      if (!comparison || typeof comparison === "string" || !draft) return;
      result = await saveReview(owner, comparison, allowed);
    } else {
      if (!draft) return;
      const input = { title: draft.title.trim(), content: draft.content };
      if (action === "save" && current) {
        result = await artifactClient(owner).update(
          current.id,
          { ...input, expectedVersion: current.version },
          allowed,
        );
      } else {
        const source: ArtifactDetail | null =
          action === "copy" && known && problem === "changed"
            ? await latestArtifact(owner, known, allowed)
            : known;
        if (!allowed()) return;
        if (action === "copy") copySource = source;
        result =
          owner.botId === undefined
            ? await chatArtifacts(owner).create({ ...input, kind }, allowed)
            : await botArtifacts.create(
                owner,
                { ...input, kind },
                current?.botReadOnly || known?.botReadOnly || source?.botReadOnly,
                allowed,
              );
        if (result.id === current?.id) throw new Error("Invalid artifact copy");
      }
    }

    return result ? ({ type: "adopt", result } as const) : undefined;
  } catch (error) {
    return { type: "failed", error, copySource } as const;
  }
}

function Editor(
  props: ArtifactStackParams["Artifact"] & {
    initial: ArtifactDetail | null;
    denied: unknown;
    retry: () => void;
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
  const [snapshot, setSnapshot] = useState(() => ({
    ...initialSnapshot(current ? null : (props.starter ?? { title: "", content: "" })),
    inputKey: Symbol(),
  }));
  const { draft, comparison, conflict, latest, inputKey } = snapshot;
  // Input, alert and native bar callbacks can run in one batch before React commits.
  const live = useRef(snapshot);
  const confirming = useRef<symbol | null>(null);
  const replace = useStableCallback((next: EditorSnapshot, key: symbol = Symbol()) => {
    confirming.current = null;
    const updated = { ...next, inputKey: key };
    live.current = updated;
    setSnapshot(updated);
  });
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
  const previous = useBotRequest<ArtifactDetail | null>(
    () =>
      savedId !== undefined && version !== null
        ? artifactClient(owner).read(savedId, version)
        : Promise.resolve(null),
    savedId !== undefined && version !== null && !!props.connection,
    JSON.stringify([owner.environmentId, owner.botId, savedId, version]),
  );
  const shown = version === null ? current : previous.value;
  // Historical reads carry the current policy, even when the content is older.
  const refreshed = props.initial?.id === savedId ? props.initial : null;
  const policy =
    accessVersion(previous.value) > accessVersion(refreshed) ? previous.value : refreshed;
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
  const target = useArtifactTarget(owner, current, props.connection);
  const pdfCopy =
    shown?.kind === "doc" && shown.canExportPdf === true && target
      ? { pdf: shown, ...target }
      : null;
  const { presentation } = useEnvironmentPresentation(owner.environmentId);
  const connected = target !== null && presentation?.connection.phase === "connected";
  const canManage = operate && connected;
  const newer = current && refreshed && refreshed.version > current.version ? refreshed : current;
  const head = latest && newer && latest.version >= newer.version ? latest : newer;
  const known =
    head && "botId" in head && current && accessVersion(current) > accessVersion(head)
      ? { ...head, botReadOnly: current.botReadOnly!, botAccessVersion: current.botAccessVersion! }
      : head;
  const invalidate = useStableCallback(() => replace({ ...live.current, comparison: null }));
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- A native confirmation can outlive focus, access or the saved revision it described.
  useLayoutEffect(() => {
    invalidate();
    const unsubscribe = navigation.addListener("blur", invalidate);
    const subscription = AppState.addEventListener("change", (state) => {
      if (state !== "active") invalidate();
    });
    return () => {
      unsubscribe();
      subscription.remove();
    };
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- A new host snapshot or permission invalidates pending native callbacks.
  }, [navigation, invalidate, current, shown, refreshed, version, connected, operate]);
  const accessFile =
    canManage &&
    !editing &&
    version === null &&
    current?.botReadOnly !== undefined &&
    current.botAccessVersion !== undefined
      ? current
      : null;
  const [exportingPdf, setExportingPdf] = useState(false);
  const [sourceView] = useState(artifactSourceView);
  const kind = current?.kind ?? props.kind;
  const dirty =
    draft !== null &&
    (draft.title !== (current?.title ?? "") || draft.content !== (current?.content ?? ""));
  const tooLong = draft !== null && exceedsArtifactLimit(draft.content);
  const problem =
    conflict ?? (dirty && current && newer && newer.version > current.version ? "changed" : null);
  const validDraft = !!draft?.title.trim() && !tooLong && dirty;
  const canSave = operate && !busy && validDraft && !problem && !comparison;
  const title =
    kind === "doc"
      ? gt`Document`
      : kind === "html"
        ? editing
          ? gt`HTML Source`
          : gt`HTML Page`
        : kind === "ui"
          ? editing
            ? gt`UI JSON`
            : gt`Interactive UI`
          : editing
            ? gt`React Source`
            : gt`React App`;

  const showVersion = useStableCallback((number: number | null) => {
    if ((pending.current && !sharing.current) || live.current.draft || live.current.comparison)
      return;
    invalidate();
    setTableIndex(null);
    setVersion(number);
  });
  const canManageSnapshot = useStableCallback(
    (file: ArtifactDetail) =>
      mounted.current &&
      accessFile === file &&
      live.current === snapshot &&
      canManage &&
      target !== null &&
      navigation.isFocused() &&
      AppState.currentState === "active" &&
      currentReader(owner, target) &&
      readEnvironmentScope(owner.environmentId, AuthOrchestrationOperateScope),
  );
  const allowed = () =>
    mounted.current &&
    live.current === snapshot &&
    navigation.isFocused() &&
    AppState.currentState === "active" &&
    target !== null &&
    currentReader(owner, target) &&
    (!draft ||
      (operate && readEnvironmentScope(owner.environmentId, AuthOrchestrationOperateScope))) &&
    ((!problem && !comparison && !!draft) ||
      (connected &&
        appAtomRegistry.get(environmentPresentations.connectionPhaseAtom(owner.environmentId)) ===
          "connected"));

  const perform = async (action: EditAction) => {
    if (pending.current || confirming.current !== null || !allowed()) return;
    if ((action === "save" || action === "copy") && !validDraft) return;
    pending.current = true;
    setBusy(true);
    Keyboard.dismiss();
    const outcome = await resolveEdit({
      action,
      owner,
      current,
      known,
      kind,
      snapshot,
      problem,
      allowed,
    });
    pending.current = false;
    if (mounted.current) setBusy(false);
    if (!outcome || !allowed()) return;
    if (outcome.type === "compare") {
      replace({ ...snapshot, latest: outcome.latest, comparison: outcome.comparison });
      return;
    }
    if (outcome.type === "adopt") {
      const { result } = outcome;
      replace(initialSnapshot(null));
      setCurrent(result);
      setTableIndex(null);
      setVersion(null);
      successHaptic();
    } else {
      const { error, copySource } = outcome;
      const reading = action === "compare" || action === "load";
      errorHaptic();
      const failure = isMatterBotsRequestError(error) ? error : null;
      const missing = failure?.code === "not_found" && problem !== "missing";
      // A failed copy can still reveal a newer protected revision. Keep that policy even if
      // the original disappears when we try again.
      const retained = copySource ? { ...snapshot, latest: copySource } : snapshot;
      if (
        draft &&
        current &&
        (missing || (failure?.status === 409 && (action === "save" || action === "keep")))
      ) {
        replace({ ...retained, conflict: missing ? "missing" : "changed", comparison: null });
        AccessibilityInfo.announceForAccessibility(
          missing ? gt`This artifact is no longer available.` : gt`Changed Since You Opened It`,
        );
        return;
      }
      replace({
        ...retained,
        comparison: action === "keep" || action === "copy" ? null : comparison,
      });
      Dialog.alert(
        reading ? gt`Couldn’t Open the File` : gt`Couldn’t Save the File`,
        owner.botId !== undefined && failure?.code === "limit"
          ? gt`This bot has reached its artifact storage limit.`
          : describeArtifactError(error, gt),
      );
    }
  };
  const save = useStableCallback((key: symbol) => {
    if (canSave && live.current.inputKey === key) void perform("save");
  });
  const closeComparison = useStableCallback((expected: ArtifactDetail | null) => {
    if (
      !mounted.current ||
      !navigation.isFocused() ||
      pending.current ||
      live.current !== snapshot ||
      latest !== expected
    )
      return;
    if (comparison === "history" && latest) setCurrent(latest);
    invalidate();
  });
  const resolve = (action: "keep" | "load") => {
    if (pending.current || confirming.current !== null || !allowed() || !known || !draft) return;
    if (action === "keep" && comparison && typeof comparison !== "string" && comparison.identical) {
      void perform("keep");
      return;
    }
    const prompt = Symbol();
    confirming.current = prompt;
    Dialog.confirm({
      title:
        action === "load"
          ? gt`Discard Your Edits?`
          : gt`Save a New Version of “${{ title: known.title }}”?`,
      message:
        action === "load"
          ? gt`Loading the latest version will discard your unsaved changes.`
          : gt`Your entire draft will become the latest version. Version ${{ version: known.version }} will stay in history.`,
      confirmText: action === "load" ? gt`Load Latest` : gt`Save New Version`,
      destructive: action === "load",
      onCancel: () => {
        if (confirming.current === prompt) confirming.current = null;
      },
      onConfirm: () => {
        if (confirming.current !== prompt) return;
        confirming.current = null;
        void perform(action);
      },
    });
  };
  const edit = useStableCallback(() => {
    if (
      shown &&
      operate &&
      !pending.current &&
      !live.current.draft &&
      !live.current.comparison &&
      mounted.current &&
      navigation.isFocused()
    ) {
      replace(initialSnapshot({ title: shown.title, content: shown.content }));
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
  const confirmAccess = useStableCallback((file: ArtifactDetail) => {
    if (
      owner.botId === undefined ||
      !("botId" in file) ||
      pending.current ||
      !canManageSnapshot(file)
    )
      return;
    const protect = !file.botReadOnly;
    const change = async (reload: boolean) => {
      if (
        owner.botId === undefined ||
        !("botId" in file) ||
        pending.current ||
        !canManageSnapshot(file)
      )
        return;
      pending.current = true;
      setBusy(true);
      const request = reload
        ? artifactClient(owner).read(file.id)
        : botArtifacts.setBotAccess(owner, file, protect);
      const updated = await request.catch((error: unknown) => ({ error }));
      pending.current = false;
      setBusy(false);
      if (!canManageSnapshot(file)) return;
      if (!("error" in updated)) {
        if (updated.version !== file.version) setTableIndex(null);
        setCurrent(updated);
        if (!reload) {
          successHaptic();
          AccessibilityInfo.announceForAccessibility(
            protect ? gt`Read-only for bot` : gt`Bot edits allowed`,
          );
        }
        return;
      }
      const { error } = updated;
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
          describeArtifactError(error, gt),
        );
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
      live.current.comparison ||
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
      if (currentReader(owner, copy)) {
        Dialog.alert(
          gt`Couldn’t Share This Version`,
          gt`PDF export failed. Try again or share a Word document.`,
        );
      }
    } else if (!shared) {
      Dialog.alert(gt`Couldn’t Share This Version`, gt`Could not open the share sheet. Try again.`);
    }
  });
  usePreventRemove(dirty || busy || !!comparison, ({ data }) => {
    if (pending.current || live.current !== snapshot) return;
    if (comparison) return closeComparison(latest);
    if (confirming.current !== null) return;
    const prompt = Symbol();
    confirming.current = prompt;
    Dialog.confirm({
      title: gt`Discard Changes?`,
      message: gt`Your unsaved changes will be lost.`,
      cancelText: gt`Keep Editing`,
      confirmText: gt`Discard Changes`,
      destructive: true,
      onCancel: () => {
        if (confirming.current === prompt) confirming.current = null;
      },
      onConfirm: () => {
        if (confirming.current !== prompt) return;
        confirming.current = null;
        if (
          mounted.current &&
          navigation.isFocused() &&
          !pending.current &&
          live.current === snapshot
        )
          navigation.dispatch(data.action);
      },
    });
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the sheet swipe belongs to the parent, the native back button to the editor
  useLayoutEffect(() => {
    const sheet = navigation.getParent();
    if (!dirty && !busy) return;
    sheet?.setOptions({ gestureEnabled: false });
    return () => sheet?.setOptions({ gestureEnabled: true });
  }, [navigation, dirty, busy]);

  const finishEditing = useStableCallback((key: symbol) => {
    if (
      live.current.inputKey !== key ||
      dirty ||
      !draft ||
      !mounted.current ||
      !navigation.isFocused() ||
      pending.current ||
      live.current !== snapshot
    )
      return;
    setTableIndex(null);
    replace(initialSnapshot(null));
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the version menu and editing actions are native bar items
  useLayoutEffect(() => {
    const items: NativeStackHeaderItem[] = [];
    if (comparison) {
      items.push({
        type: "button",
        label: editing ? gt`Keep Editing` : gt`Done`,
        disabled: busy,
        onPress: () => closeComparison(latest),
      });
    } else if (editing) {
      const done = !dirty && current !== null;
      items.push({
        type: "button",
        label: done ? gt`Done` : busy ? gt`Saving…` : gt`Save`,
        disabled: !done && !canSave,
        variant: done || canSave ? "done" : "plain",
        tintColor: done || canSave ? fill : undefined,
        onPress: () => (done ? finishEditing(inputKey) : save(inputKey)),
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
    navigation.setOptions({
      title: comparison ? gt`Compare` : title,
      unstable_headerRightItems: () => (props.connection ? items : []),
    });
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
    inputKey,
    edit,
    comparison,
    closeComparison,
    latest,
    finishEditing,
  ]);

  // Inputs from one editing session can deliver multiple changes before the next render.
  const patchDraft = (patch: Partial<Draft>) => {
    const active = live.current;
    if (
      active.inputKey === inputKey &&
      mounted.current &&
      operate &&
      !pending.current &&
      !busy &&
      active.draft &&
      !active.comparison
    )
      replace({ ...active, draft: { ...active.draft, ...patch } }, inputKey);
  };
  const updateContent = (text: string) => patchDraft({ content: sourceView.edited(text) });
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
  const protection = known?.botReadOnly ? gt`Read-only for bot` : null;
  if (!props.connection)
    return <ArtifactPending offline={!props.denied} error={props.denied} retry={props.retry} />;
  if (comparison === "history" && latest && shown && !draft && connected) {
    return <BotArtifactComparison latest={latest} earlier={shown} />;
  }
  const review = typeof comparison === "object" ? comparison : null;
  const recovery =
    problem && draft ? (
      <MSection
        header={
          comparison
            ? ""
            : problem === "missing"
              ? gt`This artifact is no longer available.`
              : gt`Changed Since You Opened It`
        }
        captionInk={MatterColors.secondaryInk}
        footer={
          comparison === "unsupported"
            ? gt`This computer can’t verify bot access. You can still save a separate copy or load the latest version.`
            : undefined
        }
      >
        {review ? (
          <MRow
            action
            title={review.identical ? gt`Use Saved Version` : gt`Save My Draft as a New Version`}
            subtitle={
              review.identical
                ? gt`No new version will be created.`
                : gt`Both versions stay in history. Links that include future edits can show your new version.`
            }
            detailColor="secondaryInk"
            disabled={busy || !canManage}
            accessory={busy ? "spinner" : "none"}
            onPress={() => resolve("keep")}
          />
        ) : !comparison && problem === "changed" ? (
          <MRow
            action
            title={gt`Compare Latest`}
            disabled={!validDraft || busy || !canManage}
            accessory={busy ? "spinner" : "chevron"}
            onPress={() => void perform("compare")}
          />
        ) : null}
        <MRow
          action
          title={gt`Save a Copy`}
          disabled={!validDraft || busy || !canManage}
          accessory="none"
          onPress={() => void perform("copy")}
        />
        {problem === "changed" && !review?.identical ? (
          <MRow
            destructive
            title={gt`Load Latest`}
            disabled={busy || !canManage}
            accessory="none"
            onPress={() => resolve("load")}
          />
        ) : null}
      </MSection>
    ) : null;
  if (draft && comparison && latest && canManage) {
    return (
      <BotArtifactComparison
        latest={latest}
        draft={review?.draft ?? { ...draft, kind, title: draft.title.trim() }}
      >
        {recovery}
      </BotArtifactComparison>
    );
  }
  if (draft) {
    return (
      <MGroupedScreen key={problem ?? "editor"} keyboard scrollRef={form}>
        {recovery}
        <MSection
          captionInk={tooLong ? MatterColors.errorInk : MatterColors.secondaryInk}
          header={[
            protection,
            tooLong
              ? gt`Keep the text under 256 KB, and under 3 MB with pictures and sound.`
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
            onChangeText={(title) => patchDraft({ title })}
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
              value={sourceView.show(draft.content)}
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
      owner={owner}
      protection={protection}
      latestVersion={version !== null && current ? current.version : null}
      operate={operate}
      onLatest={() => showVersion(null)}
      onCompare={() => void perform("compare")}
      canCompare={connected && !busy}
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
          {sourceView.show(shown.content)}
        </MText>
      )}
    </SavedRevision>
  );
}

function SavedRevision(props: {
  readonly shown: ArtifactDetail;
  readonly owner: ArtifactOwner;
  readonly protection: string | null;
  readonly latestVersion: number | null;
  readonly operate: boolean;
  readonly onLatest: () => void;
  readonly onCompare: () => void;
  readonly canCompare: boolean;
  readonly tables: ReactNode;
  readonly scrollRef: Ref<ComponentRef<typeof ScrollView>>;
  readonly children: ReactNode;
}) {
  const gt = useGT();
  const { shown, latestVersion } = props;
  const [preview, setPreview] = useState<ArtifactPreview | "failed" | "unsupported" | null>(null);
  // A new page gets a new web view, so nothing of the last one can still answer for it.
  const [opening, setOpening] = useState(0);
  const { environmentId, botId, threadId } = props.owner;
  const chatId = useMachineBot(environmentId, botId ?? "")?.bot.mainThreadId;
  const chatThreadId = threadId ?? chatId;
  const [showSource, setShowSource] = useState(false);
  const versionLabel = [
    latestVersion !== null
      ? gt`Version ${{ version: shown.version }} of ${{ count: latestVersion }}`
      : gt`Version ${{ version: shown.version }}`,
    props.protection,
  ]
    .filter(Boolean)
    .join(" · ");
  const open = async () => {
    if (shown.kind !== "html" && shown.kind !== "react") return;
    setPreview(await openArtifactPreview(shown.kind, shown.content, shown.id));
    setOpening((n) => n + 1);
  };
  if (preview && typeof preview === "object") {
    return (
      <BotArtifactPreview
        key={opening}
        document={preview}
        id={shown.id}
        onStartOver={() => void open()}
        chat={chatThreadId ? { environmentId, threadId: chatThreadId } : null}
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
        {latestVersion !== null ? (
          <MRow
            action
            title={gt`Compare with Latest`}
            onPress={props.onCompare}
            disabled={!props.canCompare}
          />
        ) : null}
        {kind === "ui" ? (
          <View style={styles.page}>
            <BotUiArtifactPreview content={content} />
          </View>
        ) : null}
        {kind !== "doc" &&
          kind !== "ui" &&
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
                  : gt`App scripts and network requests are blocked. What you pick and type stays on this device.`
              }
              detailColor="secondaryInk"
              accessory="none"
              onPress={() => void open()}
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
