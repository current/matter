import { ComputerMoveError } from "@t3tools/client-runtime/matter/bot-transfer";
import { formatBytes } from "@t3tools/shared/formatBytes";
import { DocumentMoveError } from "@t3tools/shared/matterBotTransferDocuments";
import * as Schema from "effect/Schema";
import { useGT, part, plural } from "gt-react-native";
import { useState } from "react";
import { View } from "react-native";

import { isMatterBotsRequestError } from "../api/matterBots";
import { MButton } from "../ui/MButton";
import { MRow, MSection } from "../ui/MList";
import { MatterColors, usePageMargins } from "../ui/tokens";
import type { MovePlan, MoveProgress } from "./botMove";

export function MoveAction(props: Parameters<typeof MButton>[0]) {
  const { left, right } = usePageMargins();
  return (
    <View style={{ paddingLeft: left, paddingRight: right }}>
      <MButton {...props} />
    </View>
  );
}

export function MoveReview({
  plan,
  project,
  model,
  account,
  onEdit,
  onMove,
  disabled,
}: {
  plan: MovePlan;
  project: string;
  model: string;
  account: string;
  onEdit: () => void;
  onMove: () => void;
  disabled: boolean;
}) {
  const gt = useGT();
  const [details, setDetails] = useState(false);
  const { choices, inventory, bot, portable, routines, versions, protectedCount } = plan;
  const { handle, history, documents } = choices;
  const { files, artifacts } = inventory;
  const skipped = routines.filter((task) => !portable.includes(task));
  return (
    <>
      <MSection
        header={gt`Review Move`}
        footer={gt`The copy starts paused with no permissions. Your instructions, memory and files may contain private information.`}
        captionInk={MatterColors.secondaryInk}
      >
        <MRow title={bot.name} subtitle={`@${handle}`} accessory="none" />
        <MRow title={gt`Project`} value={project} accessory="none" />
        <MRow title={model} subtitle={account} accessory="none" />
      </MSection>
      <MSection
        header={gt`What Moves`}
        footer={
          bot.avatar.kind === "image"
            ? gt`A blue mascot will replace the original image.`
            : undefined
        }
      >
        <MRow
          title={gt`Memory files`}
          subtitle={gt`The profile includes instructions, voice and daily limit.`}
          value={String(files.length)}
          accessory="none"
        />
        <MRow
          title={gt`Artifacts`}
          value={String(artifacts.length)}
          subtitle={
            history
              ? gt`All versions (${{ versions }}) · ${{ count: protectedCount }} protected`
              : gt`Latest versions only · ${{ count: protectedCount }} protected`
          }
          accessory="none"
        />
        {documents.length ? (
          <MRow
            title={gt`Documents`}
            value={String(documents.length)}
            subtitle={formatBytes(documents.reduce((sum, file) => sum + file.bytes, 0))}
            accessory="none"
          />
        ) : null}
        <MRow
          title={gt`Routines`}
          value={String(portable.length)}
          subtitle={gt`Copied routines start disabled. Check their local times before turning them on.`}
          accessory="none"
        />
        {files.length || artifacts.length || routines.length || documents.length ? (
          <MRow
            action
            title={details ? gt`Hide Details` : gt`Show Details`}
            accessory="none"
            onPress={() => setDetails(!details)}
          />
        ) : null}
      </MSection>
      {details ? (
        <>
          {files.length ? (
            <MSection header={gt`Memory`}>
              {files.map((f) => (
                <MRow key={f.path} title={f.path} value={formatBytes(f.bytes)} accessory="none" />
              ))}
            </MSection>
          ) : null}
          {artifacts.length ? (
            <MSection header={gt`Artifacts`}>
              {artifacts.map((a) => (
                <MRow
                  key={a.id}
                  title={a.title}
                  value={`v${a.version}`}
                  subtitle={a.botReadOnly ? gt`Read-only for bot` : null}
                  accessory="none"
                />
              ))}
            </MSection>
          ) : null}
          {documents.length ? (
            <MSection header={gt`Documents`}>
              {documents.map((file) => (
                <MRow
                  key={file.name}
                  title={file.name}
                  value={formatBytes(file.bytes)}
                  accessory="none"
                />
              ))}
            </MSection>
          ) : null}
          {portable.length ? (
            <MSection header={gt`Disabled Copies`}>
              {portable.map((task) => (
                <MRow key={task.id} title={task.title} accessory="none" />
              ))}
            </MSection>
          ) : null}
          {skipped.length ? (
            <MSection header={gt`Skipped Routines`}>
              {skipped.map((task) => (
                <MRow key={task.id} title={task.title} accessory="none" />
              ))}
            </MSection>
          ) : null}
        </>
      ) : null}
      <MSection
        header={gt`Stays on the Original`}
        footer={gt`Keep this screen open. Matter verifies the copy before pausing the original. Both bots stay paused until you choose which one to use.`}
        captionInk={MatterColors.secondaryInk}
      >
        <MRow
          title={gt`Chats, rooms and connections`}
          subtitle={gt`Project folders, signed-in accounts, public links, Trash and unselected files stay here too.`}
          accessory="none"
        />
        <MRow
          title={gt`Skipped routines`}
          value={String(skipped.length)}
          subtitle={gt`Checks, one-time runs and routines tied to saved files stay here. Reminders also stay here.`}
          accessory="none"
        />
      </MSection>
      <MoveAction
        title={choices.resume ? gt`Verify and Finish Move` : gt`Move Bot`}
        onPress={onMove}
        disabled={disabled}
      />
      <MoveAction title={gt`Back`} variant="plain" onPress={onEdit} />
    </>
  );
}

const isComputerMoveError = Schema.is(ComputerMoveError);
const isDocumentMoveError = Schema.is(DocumentMoveError);
export function moveError(error: unknown, gt: ReturnType<typeof useGT>) {
  if (isComputerMoveError(error)) {
    if (error.reason === "apps")
      return gt`Save your work and close Desktop apps on the original computer first.`;
    if (error.reason === "control")
      return gt`Finish signing in and give control back to the bot before moving it.`;
    return gt`Couldn’t check the original bot’s computer. Reconnect and try again.`;
  }
  if (isDocumentMoveError(error)) {
    if (error.reason === "conflict")
      return gt`A document with that name has different contents on the destination. No file was replaced.`;
    return gt`Check the selected documents and Desktop apps access on both computers.`;
  }
  if (isMatterBotsRequestError(error) && error.status === 409)
    return gt`The handle may be taken, or the source has changed. Check both computers.`;
  return gt`Check both connections, the saved bot, its files and its routines before trying again.`;
}

export function moveProgress(
  { step, verified, total }: MoveProgress,
  gt: ReturnType<typeof useGT>,
) {
  if (verified !== undefined && total !== undefined)
    return step === "documents"
      ? gt`${plural({ total }, { one: part`Verified ${{ verified }} of ${{ total }} document`, other: part`Verified ${{ verified }} of ${{ total }} documents` })}`
      : gt`${plural({ total }, { one: part`Verified ${{ verified }} of ${{ total }} artifact version`, other: part`Verified ${{ verified }} of ${{ total }} artifact versions` })}`;
  switch (step) {
    case "profile":
      return gt`Checking the paused copy…`;
    case "memory":
      return gt`Copying memory…`;
    case "documents":
      return gt`Checking documents…`;
    case "artifacts":
      return gt`Checking artifacts…`;
    case "routines":
      return gt`Checking routines…`;
    case "verify":
      return gt`Verifying the copy…`;
    case "pause":
      return gt`Pausing the original and checking both bots…`;
  }
}
