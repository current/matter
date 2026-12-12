import { usePreventRemove } from "@react-navigation/native";
import type { NativeStackHeaderItem } from "@react-navigation/native-stack";
import { AuthOrchestrationOperateScope, type MatterBotArtifactDetail } from "@t3tools/contracts";
import { useGT } from "gt-react-native";
import { type ComponentRef, useLayoutEffect, useRef, useState } from "react";
import { ActivityIndicator, Share, StyleSheet, TextInput, View } from "react-native";

import * as Dialog from "../../../../components/ui/Dialog";
import { writeGeneratedAttachmentFile } from "../../../../lib/attachmentDownload";
import { useStableCallback } from "../../../../lib/useStableCallback";
import { SelectableMarkdownText } from "../../../../native/SelectableMarkdownText";
import { useEnvironmentScope } from "../../../../state/session";
import { artifactFile } from "../api/artifactSharing";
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
import type { ArtifactStackParams } from "./BotArtifactsSheet";
import { describeBotError } from "./botErrors";
import { useBotRequest } from "./useBotRequest";

type Draft = Pick<MatterBotArtifactDetail, "title" | "content">;
const MAX_BYTES = 256 * 1024;

async function shareArtifactFile(artifact: MatterBotArtifactDetail, isFocused: () => boolean) {
  const file = await writeGeneratedAttachmentFile({
    attachment: artifactFile(artifact),
    bytes: new TextEncoder().encode(artifact.content),
  });
  try {
    if (isFocused()) await file.share(new AbortController().signal);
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
  const [draft, setDraft] = useState<Draft | null>(current ? null : { title: "", content: "" });
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const body = useRef<ComponentRef<typeof TextInput>>(null);
  const previous = useBotRequest(
    () => botArtifacts.read(owner, current!.id, version!),
    current !== null && version !== null,
    JSON.stringify([owner.environmentId, owner.botId, current?.id, version]),
  );
  const shown = version === null ? current : previous.value;
  const kind = current?.kind ?? props.kind;
  const dirty =
    draft !== null &&
    (draft.title !== (current?.title ?? "") || draft.content !== (current?.content ?? ""));
  const tooLong =
    draft !== null &&
    draft.content.length * 3 > MAX_BYTES &&
    new TextEncoder().encode(draft.content).length > MAX_BYTES;
  const canSave = operate && !busy && !!draft?.title.trim() && !tooLong && dirty;
  const editing = draft !== null;
  const title =
    kind === "doc" ? gt`Document` : kind === "html" ? gt`HTML Source` : gt`React Source`;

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
        setVersion(null);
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
  const shareCopy = useStableCallback(async (format: "file" | "text") => {
    if (!shown || pending.current) return;
    pending.current = true;
    try {
      if (format === "text") {
        await Share.share({ message: shown.content });
      } else {
        await shareArtifactFile(shown, navigation.isFocused);
      }
    } catch {
      Dialog.alert(gt`Couldn’t Share This Version`, gt`Could not open the share sheet. Try again.`);
    }
    pending.current = false;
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
        onPress: () => (done ? setDraft(null) : void save()),
      });
    } else {
      if (current && current.version > 1) {
        items.push({
          type: "menu",
          label: gt`Version History`,
          icon: { type: "sfSymbol", name: "clock.arrow.circlepath" },
          menu: {
            title: gt`Version History`,
            items: Array.from({ length: current.version }, (_, index) => {
              const number = current.version - index;
              return {
                type: "action",
                label:
                  index === 0
                    ? gt`Version ${{ version: number }} (Latest)`
                    : gt`Version ${{ version: number }}`,
                state: (version ?? current.version) === number ? "on" : "off",
                onPress: () => setVersion(index === 0 ? null : number),
              };
            }),
          },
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
    save,
    edit,
  ]);

  const code =
    kind !== "doc" ? { fontFamily: markdown.monoFontFamily, fontSize: 15, letterSpacing: 0 } : null;
  if (draft) {
    return (
      <MGroupedScreen keyboard>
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
            autoFocus={!current}
            editable={!busy}
            accessibilityLabel={gt`Title`}
            placeholder={gt`Title`}
            placeholderTextColor={MatterColors.placeholder}
            selectionColor={tint}
            maxLength={160}
            returnKeyType="next"
            onSubmitEditing={() => body.current?.focus()}
            value={draft.title}
            onChangeText={(title) => setDraft((text) => text && { ...text, title })}
            style={styles.title}
          />
          <TextInput
            ref={body}
            accessibilityLabel={title}
            placeholder={kind === "doc" ? "Markdown" : title}
            placeholderTextColor={MatterColors.placeholder}
            multiline
            textAlignVertical="top"
            editable={!busy}
            autoCapitalize={kind === "doc" ? "sentences" : "none"}
            autoCorrect={kind === "doc"}
            spellCheck={kind === "doc"}
            selectionColor={tint}
            scrollEnabled={false}
            value={draft.content}
            onChangeText={(content) => setDraft((text) => text && { ...text, content })}
            style={[styles.input, code]}
          />
        </MSection>
      </MGroupedScreen>
    );
  }
  if (!shown) return <ArtifactPending error={previous.error} retry={previous.reload} />;
  return (
    <MGroupedScreen key={shown.version}>
      <MSection>
        <View style={styles.page}>
          <MText accessibilityRole="header" variant="title2">
            {shown.title}
          </MText>
          <MText variant="footnote" color="secondaryInk">
            {[
              version !== null && current
                ? gt`Version ${{ version }} of ${{ count: current.version }}`
                : gt`Version ${{ version: shown.version }}`,
              new Date(shown.updatedAt).toLocaleString([], {
                dateStyle: "medium",
                timeStyle: "short",
              }),
            ].join(" · ")}
          </MText>
        </View>
        {version !== null && current ? (
          <MRow
            action
            title={gt`Show Latest Version`}
            subtitle={
              operate
                ? gt`You’re viewing an earlier version. Edits will be saved as a new version.`
                : gt`You’re viewing an earlier version.`
            }
            detailColor="secondaryInk"
            accessory="none"
            onPress={() => setVersion(null)}
          />
        ) : null}
        <View style={styles.page}>
          {kind === "doc" ? (
            <SelectableMarkdownText
              markdown={shown.content}
              textStyle={markdown}
              renderImage={({ alt }) => <MText color="secondaryInk">{alt ?? gt`Image`}</MText>}
              onLinkPress={() => {}}
            />
          ) : (
            <MText selectable style={code}>
              {shown.content}
            </MText>
          )}
        </View>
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
