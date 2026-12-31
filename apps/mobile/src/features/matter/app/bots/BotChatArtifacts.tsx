import { useIsFocused } from "@react-navigation/native";
import { extractReplyExcerpt } from "@t3tools/client-runtime/matter/message-reply";
import { AuthOrchestrationOperateScope, AuthOrchestrationReadScope } from "@t3tools/contracts/auth";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type {
  MatterBotArtifact,
  MatterBotArtifactTurn,
} from "@t3tools/contracts/matterBotArtifacts";
import { useGT } from "gt-react-native";
import { createContext, use, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Pressable, StyleSheet, View } from "react-native";

import * as Dialog from "../../../../components/ui/Dialog";
import {
  readEnvironmentScope,
  useEnvironmentScope,
  useEnvironmentSessionId,
} from "../../../../state/session";
import { artifactClient, type ArtifactOwner } from "../api/artifactClient";
import { knownArtifactExcerpt, loadArtifactExcerpt } from "../api/chatArtifacts";
import { botArtifacts } from "../api/matterBotArtifacts";
import type { MachineBot } from "../api/matterBots";
import { useChatGround } from "../chat/chatColors";
import { useMatterRootNavigation } from "../navigation/matterRoutes";
import { successHaptic, tapHaptic } from "../ui/haptics";
import { MButton } from "../ui/MButton";
import { MChevron, MRowTile } from "../ui/MList";
import { MText } from "../ui/MText";
import { artifactIcons } from "./artifactIcons";
import { addBotArtifactFeedbackToDraft } from "./botDocumentDraft";
import { describeArtifactError } from "./botErrors";
import { useBotRequest } from "./useBotRequest";

type Revision = MatterBotArtifactTurn & Pick<MatterBotArtifact, "id" | "kind" | "botReadOnly">;
const Revisions = createContext<{
  owner: ArtifactOwner & ScopedThreadRef;
  revise: ((revision: Revision) => void) | null;
  byRun: ReadonlyMap<string, readonly Revision[]>;
} | null>(null);

function indexRevisions(artifacts: readonly MatterBotArtifact[]) {
  const byRun = new Map<string, Revision[]>();
  for (const { id, kind, turns, botReadOnly } of artifacts) {
    for (const turn of turns ?? []) {
      const existing = byRun.get(turn.runId) ?? [];
      existing.push({ ...turn, id, kind, ...(botReadOnly ? { botReadOnly: true } : {}) });
      byRun.set(turn.runId, existing);
    }
  }
  return byRun;
}

// One metadata request per focused bot chat, refreshed when a run finishes. Older hosts
// omit turn references, so their files stay available through the chat's Artifacts menu.
export function BotChatArtifacts(props: {
  thread: ScopedThreadRef;
  bot: MachineBot | null;
  working: boolean;
  children: ReactNode;
}) {
  const gt = useGT();
  const { bot, thread } = props;
  const focused = useIsFocused();
  const host = bot?.environmentId ?? null;
  const session = useEnvironmentSessionId(host);
  const read = useEnvironmentScope(host, AuthOrchestrationReadScope);
  const operate = useEnvironmentScope(host, AuthOrchestrationOperateScope);
  const owner = bot && read && session !== null ? { ...thread, botId: bot.bot.id } : null;
  const key = JSON.stringify([host, owner?.botId, thread.threadId, session]);
  const list = useBotRequest(
    () => botArtifacts.list(owner!),
    owner !== null && focused && !props.working,
    key,
  );
  const writable = owner !== null && operate && bot?.bot.enabled === true;
  const active = useRef<{ key: string; signal: AbortSignal } | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- A native feedback prompt can outlive its chat, session or permission to write.
  useLayoutEffect(() => {
    if (!focused || !writable) return;
    const controller = new AbortController();
    active.current = { key, signal: controller.signal };
    return () => controller.abort();
  }, [focused, key, writable]);
  const revise = (revision: Revision) => {
    const signal = active.current?.key === key ? active.current.signal : null;
    if (!signal || signal.aborted) return;
    Dialog.prompt({
      title: gt`Ask Bot to Revise`,
      message: [revision.title, gt`Version ${{ version: revision.version }}`].join(" · "),
      initialValue: "",
      confirmText: gt`Add to Draft`,
      onConfirm: async (feedback) => {
        if (!feedback.trim() || signal.aborted) return;
        const result = await addBotArtifactFeedbackToDraft(
          thread,
          revision,
          feedback,
          () =>
            !signal.aborted &&
            readEnvironmentScope(thread.environmentId, AuthOrchestrationReadScope) &&
            readEnvironmentScope(thread.environmentId, AuthOrchestrationOperateScope),
        ).catch(() => "cancelled");
        if (signal.aborted) return;
        if (result === "added") successHaptic();
        else
          Dialog.alert(
            gt`Couldn’t Add to Chat`,
            result === "editing"
              ? gt`Finish editing the queued message before adding feedback.`
              : gt`The draft or your access changed. Open the chat and try again.`,
          );
      },
    });
  };
  const value =
    owner && list.value
      ? { owner, byRun: indexRevisions(list.value), revise: writable ? revise : null }
      : null;
  return <Revisions value={value}>{props.children}</Revisions>;
}

export function ChatArtifactLinks({ runId }: { runId: string }) {
  const revisions = use(Revisions);
  const matches = revisions?.byRun.get(runId);
  if (!revisions || !matches) return null;
  return matches.map((revision) => (
    <ArtifactLink
      key={revision.id}
      owner={revisions.owner}
      revision={revision}
      revise={revisions.revise}
    />
  ));
}

function ArtifactLink({
  owner,
  revision,
  revise,
}: {
  owner: ArtifactOwner;
  revision: Revision;
  revise: ((revision: Revision) => void) | null;
}) {
  const gt = useGT();
  return (
    <View>
      <ArtifactVersion owner={owner} revision={revision} />
      {revise && !revision.botReadOnly ? (
        <View style={{ alignSelf: "flex-start", marginTop: 6 }}>
          <MButton
            variant="plain"
            size="small"
            icon="square.and.pencil"
            title={gt`Ask Bot to Revise`}
            accessibilityLabel={gt`Ask Bot to Revise ${{ title: revision.title }}`}
            onPress={() => revise(revision)}
          />
        </View>
      ) : null}
    </View>
  );
}

export function ArtifactVersion({
  owner,
  revision,
}: {
  owner: ArtifactOwner;
  revision: (Omit<Revision, "runId" | "excerpt"> & { excerpt?: string }) | null;
}) {
  const gt = useGT();
  const root = useMatterRootNavigation();
  const { card } = useChatGround();
  const { kind, title } = revision ?? { title: gt`Artifacts`, kind: "doc" as const };
  const excerpt = revision?.excerpt;
  const known =
    excerpt ?? (revision ? knownArtifactExcerpt(revision.id, revision.version) : undefined);
  const { environmentId, threadId } = owner;
  const read = useEnvironmentScope(environmentId, AuthOrchestrationReadScope);
  const canShare = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const loaded = useBotRequest(
    async () =>
      revision && threadId
        ? await loadArtifactExcerpt({ environmentId, threadId }, revision.id, revision.version)
        : "",
    read && known === undefined && revision !== null && owner.botId === undefined,
    JSON.stringify([environmentId, threadId, revision?.id, revision?.version]),
  );
  const [sharing, setSharing] = useState(false);
  const type =
    kind === "doc"
      ? gt`Document`
      : kind === "html"
        ? gt`HTML Page`
        : kind === "ui"
          ? gt`Interactive UI`
          : gt`React App`;
  const preview = extractReplyExcerpt(known ?? loaded.value ?? "").trim();
  const detail = !revision
    ? gt`Open`
    : [
        type,
        gt`Version ${{ version: revision.version }}`,
        revision.botReadOnly && gt`Read-only for bot`,
      ]
        .filter(Boolean)
        .join(" · ");
  const open = () => {
    tapHaptic();
    if (!revision) return root.navigate("BotArtifacts", owner);
    root.navigate("BotArtifacts", {
      ...owner,
      screen: "Artifact",
      initial: false,
      params: { owner, id: revision.id, kind, version: revision.version },
    });
  };
  const share = async (id: string) => {
    tapHaptic();
    setSharing(true);
    try {
      // A link shares the newest version, which this card may be behind.
      const latest = await artifactClient(owner).read(id);
      root.navigate("BotArtifacts", {
        ...owner,
        screen: "ArtifactLink",
        initial: false,
        params: { owner, id, title: latest.title, version: latest.version },
      });
    } catch (error) {
      Dialog.alert(gt`Couldn’t Share the Artifact`, describeArtifactError(error, gt));
    }
    setSharing(false);
  };
  return (
    <View style={[styles.card, { backgroundColor: card }]}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={[title, detail, preview].filter(Boolean).join(", ")}
        accessibilityHint={revision ? gt`Opens this saved version of the artifact.` : undefined}
        onPress={open}
        style={({ pressed }) => [styles.lead, { opacity: pressed ? 0.6 : 1 }]}
      >
        <MRowTile icon={artifactIcons[kind]} />
        <View style={styles.words}>
          <MText variant="headline" numberOfLines={2}>
            {title}
          </MText>
          <MText variant="footnote" color="secondaryInk">
            {detail}
          </MText>
          {preview ? (
            <MText variant="subheadline" numberOfLines={2} style={styles.preview}>
              {preview}
            </MText>
          ) : null}
        </View>
        {revision ? null : <MChevron />}
      </Pressable>
      {revision ? (
        <View style={styles.actions}>
          <MButton
            size="small"
            title={gt`Open`}
            accessibilityLabel={gt`Open ${{ title }}`}
            onPress={open}
          />
          {canShare ? (
            <MButton
              size="small"
              variant="tinted"
              icon="square.and.arrow.up"
              title={gt`Share`}
              accessibilityLabel={gt`Share ${{ title }}`}
              loading={sharing}
              onPress={() => void share(revision.id)}
            />
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    marginTop: 10,
    padding: 14,
    gap: 12,
    borderRadius: 18,
    borderCurve: "continuous",
  },
  lead: { flexDirection: "row", alignItems: "center", gap: 12 },
  words: { flex: 1, gap: 2 },
  preview: { marginTop: 4 },
  actions: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
});
