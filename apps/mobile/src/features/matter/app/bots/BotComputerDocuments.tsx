import {
  MATTER_DESKTOP_FILE_BYTES,
  type MatterDesktopFile,
  type EnvironmentId,
} from "@t3tools/contracts";
import { formatBytes } from "@t3tools/shared/formatBytes";
import type { SFSymbol } from "expo-symbols";
import { useGT } from "gt-react-native";
import { useLayoutEffect, useRef, useState } from "react";
import { ActivityIndicator, Pressable, StyleSheet, View } from "react-native";

import * as Dialog from "../../../../components/ui/Dialog";
import { useStableCallback } from "../../../../lib/useStableCallback";
import { NativeScrollView } from "../../../../native/NativeScrollViewMarker";
import { usePreparedConnection } from "../../../../state/session";
import { botDocuments } from "../api/matterBotDocuments";
import { isMatterBotsRequestError, isMatterBotsUnreachable } from "../api/matterBots";
import { successHaptic } from "../ui/haptics";
import { MEmptyState } from "../ui/MEmptyState";
import { MRow, MSection } from "../ui/MList";
import { MSymbol } from "../ui/MSymbol";
import { MText } from "../ui/MText";
import {
  MatterColors,
  MatterSpace,
  readableColumn,
  useMatterTint,
  usePageMargins,
} from "../ui/tokens";
import { describeBotError } from "./botErrors";
import { useBotRequest } from "./useBotRequest";

type Props = {
  readonly host: EnvironmentId;
  readonly botId: string;
  readonly allowUpload: boolean;
  readonly onClose: () => void;
};

export function BotComputerDocuments(props: Props) {
  const connected = usePreparedConnection(props.host)._tag === "Some";
  return (
    <DocumentsPane
      key={JSON.stringify([props.host, props.botId, connected])}
      {...props}
      connected={connected}
    />
  );
}

function documentError(error: unknown, gt: ReturnType<typeof useGT>) {
  if (isMatterBotsRequestError(error)) {
    switch (error.status) {
      case 401:
      case 403:
        return gt`This device no longer has access to these documents.`;
      case 404:
        return gt`The file or folder is no longer available. Refresh Documents and try again.`;
      case 409:
        return gt`That file name is taken or control of the computer changed. Check who’s in control or rename the file.`;
      case 413:
        return gt`Files must be 8 MB or smaller and fit in the computer’s available storage.`;
    }
  }
  return describeBotError(error, gt);
}

function DocumentsPane({
  host,
  botId,
  allowUpload,
  onClose,
  connected,
}: Props & { readonly connected: boolean }) {
  const gt = useGT();
  const tint = useMatterTint();
  const margins = usePageMargins();
  const modified = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });
  const [revision, setRevision] = useState(0);
  const list = useBotRequest(() => botDocuments.list(host, botId), connected, String(revision));
  const [pending, setPending] = useState<"upload" | MatterDesktopFile | null>(null);
  const active = useRef<{ controller: AbortController; upload: boolean } | null>(null);
  const loading = connected && !list.value && list.error === null;
  const busy = loading || pending !== null;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Never present a late share sheet or send a picked file after leaving this computer.
  useLayoutEffect(() => () => active.current?.controller.abort(), []);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Another device can take control while the native picker is up.
  useLayoutEffect(() => {
    if (!allowUpload && active.current?.upload) active.current.controller.abort();
  }, [allowUpload]);

  const refresh = () => setRevision((value) => value + 1);
  const transfer = useStableCallback(async (file?: MatterDesktopFile) => {
    if (active.current || !list.value || (!file && !allowUpload)) return;
    const controller = new AbortController();
    const { signal } = controller;
    active.current = { controller, upload: !file };
    setPending(file ?? "upload");
    const title = file ? gt`Couldn’t Download File` : gt`Couldn’t Upload File`;
    const request = file
      ? botDocuments.download(host, botId, file, signal)
      : botDocuments.upload(host, botId, signal);
    const result = await request.catch((error: unknown) => {
      if (signal.aborted) return;
      Dialog.alert(title, documentError(error, gt));
      if (isMatterBotsRequestError(error) || isMatterBotsUnreachable(error)) refresh();
    });
    active.current = null;
    setPending(null);
    if (signal.aborted) return;
    switch (result) {
      case "uploaded":
        successHaptic();
        refresh();
        break;
      case "large":
        Dialog.alert(title, gt`Choose a file that’s 8 MB or smaller.`);
        break;
      case "unsupported":
        Dialog.alert(
          title,
          gt`Choose a document, spreadsheet, presentation, text file or image with a valid filename.`,
        );
        break;
      case "unavailable":
        Dialog.alert(title, gt`Saving and sharing files is unavailable on this device.`);
        break;
      case "changed":
        Dialog.alert(title, gt`The file changed. Check the updated list and try again.`);
        refresh();
        break;
    }
  });

  return (
    <View style={{ flex: 1 }}>
      <View accessibilityRole="toolbar" style={[readableColumn(margins), styles.toolbar]}>
        <Tool
          icon="chevron.backward"
          label={gt`Back to Computer`}
          disabled={pending !== null}
          onPress={onClose}
        />
        <MText
          variant="headline"
          accessibilityRole="header"
          maxFontSizeMultiplier={1.2}
          style={{ flex: 1 }}
        >{gt`Documents`}</MText>
        <Tool
          icon="arrow.clockwise"
          label={gt`Refresh Documents`}
          disabled={busy || !connected}
          onPress={refresh}
        />
        <Tool
          icon="arrow.up.doc"
          label={gt`Upload File`}
          disabled={busy || !allowUpload || !list.value}
          loading={pending === "upload"}
          onPress={() => void transfer()}
        />
      </View>
      <NativeScrollView
        style={{ flex: 1 }}
        contentInsetAdjustmentBehavior="never"
        contentContainerStyle={{ paddingTop: 8, paddingBottom: 24 }}
      >
        {!connected || list.error !== null ? (
          <MEmptyState
            symbol="exclamationmark.triangle"
            title={gt`Couldn’t Load Documents`}
            description={
              connected ? documentError(list.error, gt) : gt`The machine couldn’t be reached.`
            }
          />
        ) : !list.value ? (
          <ActivityIndicator accessibilityLabel={gt`Loading Documents`} style={{ marginTop: 64 }} />
        ) : (
          <>
            {!allowUpload || list.value.truncated ? (
              <View style={[readableColumn(margins, 16), { paddingBottom: 12, gap: 4 }]}>
                {!allowUpload ? (
                  <MText
                    variant="footnote"
                    color="secondaryInk"
                  >{gt`Take control of the computer to upload files.`}</MText>
                ) : null}
                {list.value.truncated ? (
                  <MText
                    variant="footnote"
                    color="secondaryInk"
                  >{gt`Only some files are shown.`}</MText>
                ) : null}
              </View>
            ) : null}
            {list.value.files.length === 0 ? (
              <MEmptyState
                symbol="folder"
                title={gt`No Documents`}
                description={gt`Files saved in the computer’s Documents folder appear here.`}
              />
            ) : (
              <MSection>
                {list.value.files.map((file) => {
                  const tooLarge = file.bytes > MATTER_DESKTOP_FILE_BYTES;
                  const date = modified.format(new Date(file.updatedAt));
                  if (tooLarge) {
                    return (
                      <MRow
                        key={file.name}
                        title={file.name}
                        subtitle={[
                          formatBytes(file.bytes),
                          date,
                          gt`Over the 8 MB download limit`,
                        ].join(" · ")}
                        detailColor="secondaryInk"
                      />
                    );
                  }
                  return (
                    <MRow
                      key={file.name}
                      title={file.name}
                      subtitle={[formatBytes(file.bytes), date].join(" · ")}
                      detailColor="secondaryInk"
                      disabled={busy}
                      accessibilityHint={gt`Downloads a copy to save or share.`}
                      accessory={
                        pending === file ? (
                          "spinner"
                        ) : (
                          <MSymbol
                            name="arrow.down.circle"
                            size={22}
                            tintColor={busy ? MatterColors.tertiaryLabel : tint}
                          />
                        )
                      }
                      onPress={() => void transfer(file)}
                    />
                  );
                })}
              </MSection>
            )}
          </>
        )}
      </NativeScrollView>
    </View>
  );
}

function Tool(props: {
  readonly icon: SFSymbol;
  readonly label: string;
  readonly disabled: boolean;
  readonly loading?: boolean;
  readonly onPress: () => void;
}) {
  const tint = useMatterTint();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={props.label}
      accessibilityState={{ disabled: props.disabled, busy: !!props.loading }}
      accessibilityShowsLargeContentViewer
      accessibilityLargeContentTitle={props.label}
      disabled={props.disabled}
      onPress={props.onPress}
      style={({ pressed }) => [styles.tool, pressed ? { opacity: 0.45 } : null]}
    >
      {props.loading ? (
        <ActivityIndicator />
      ) : (
        <MSymbol
          name={props.icon}
          size={20}
          weight="medium"
          tintColor={props.disabled ? MatterColors.tertiaryLabel : tint}
        />
      )}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  toolbar: { flexDirection: "row", alignItems: "center", paddingVertical: 4 },
  tool: {
    height: MatterSpace.hit,
    width: MatterSpace.hit,
    alignItems: "center",
    justifyContent: "center",
  },
});
