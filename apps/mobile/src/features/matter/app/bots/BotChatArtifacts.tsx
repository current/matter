import { useIsFocused } from "@react-navigation/native";
import { stripReplyMarkdownToPlainText } from "@t3tools/client-runtime/matter/message-reply";
import type { MatterBotArtifact, MatterBotArtifactTurn } from "@t3tools/contracts";
import { useGT } from "gt-react-native";
import { createContext, use, type ReactNode } from "react";
import { Pressable, StyleSheet, View } from "react-native";

import { botArtifacts, type ArtifactOwner } from "../api/matterBotArtifacts";
import { useBotForChat } from "../api/matterBots";
import { useChatGround } from "../chat/chatColors";
import { useMatterRootNavigation, type ChatParams } from "../navigation/matterRoutes";
import { tapHaptic } from "../ui/haptics";
import { MChevron, MRowTile } from "../ui/MList";
import { MText } from "../ui/MText";
import { artifactIcons } from "./artifactIcons";
import { useBotRequest } from "./useBotRequest";

type Revision = MatterBotArtifactTurn & Pick<MatterBotArtifact, "id" | "kind">;
const Revisions = createContext<{
  owner: ArtifactOwner;
  byRun: ReadonlyMap<string, readonly Revision[]>;
} | null>(null);

function indexRevisions(artifacts: readonly MatterBotArtifact[]) {
  const byRun = new Map<string, Revision[]>();
  for (const { id, kind, turns } of artifacts) {
    for (const turn of turns ?? []) {
      const existing = byRun.get(turn.runId) ?? [];
      existing.push({ ...turn, id, kind });
      byRun.set(turn.runId, existing);
    }
  }
  return byRun;
}

// One metadata request per focused bot chat, refreshed when a run finishes. Older hosts
// omit turn references, so their files stay available through the chat's Artifacts menu.
export function BotChatArtifacts(props: {
  chat: ChatParams;
  working: boolean;
  children: ReactNode;
}) {
  const bot = useBotForChat(props.chat);
  const focused = useIsFocused();
  const owner = bot && { environmentId: bot.environmentId, botId: bot.bot.id };
  const list = useBotRequest(
    () => botArtifacts.list(owner!),
    owner !== null && focused && !props.working,
    JSON.stringify([owner?.environmentId, owner?.botId]),
  );
  const value = owner && list.value ? { owner, byRun: indexRevisions(list.value) } : null;
  return <Revisions value={value}>{props.children}</Revisions>;
}

export function ChatArtifactLinks({ runId }: { runId: string }) {
  const revisions = use(Revisions);
  const matches = revisions?.byRun.get(runId);
  if (!revisions || !matches) return null;
  return matches.map((revision) => (
    <ArtifactLink key={revision.id} owner={revisions.owner} revision={revision} />
  ));
}

function ArtifactLink({ owner, revision }: { owner: ArtifactOwner; revision: Revision }) {
  const gt = useGT();
  const root = useMatterRootNavigation();
  const { card } = useChatGround();
  const { id, kind, version, title, excerpt } = revision;
  const type = kind === "doc" ? gt`Document` : kind === "html" ? gt`HTML Page` : gt`React App`;
  const preview = kind === "doc" ? stripReplyMarkdownToPlainText(excerpt).trim() : "";
  const detail = [type, gt`Version ${{ version }}`].join(" · ");
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={[title, detail, preview].filter(Boolean).join(", ")}
      accessibilityHint={gt`Opens this saved version of the artifact.`}
      onPress={() => {
        tapHaptic();
        root.navigate("BotArtifacts", {
          ...owner,
          screen: "Artifact",
          initial: false,
          params: { owner, id, kind, version },
        });
      }}
      style={({ pressed }) => [styles.card, { backgroundColor: card, opacity: pressed ? 0.6 : 1 }]}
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
      <MChevron />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  card: {
    marginTop: 10,
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    padding: 14,
    borderRadius: 18,
    borderCurve: "continuous",
  },
  words: { flex: 1, gap: 2 },
  preview: { marginTop: 4 },
});
