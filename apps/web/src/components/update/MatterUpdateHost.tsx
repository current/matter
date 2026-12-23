import { matterWhatsNewPictureUrl, mergeMatterWhatsNew } from "@t3tools/shared/matterWhatsNew";
import { useEffect, useState } from "react";

import { useOnceWanted } from "../../lib/matterOnDemand";
import { useDesktopUpdateState } from "../../state/desktopUpdate";
import {
  matterUpdateNews,
  openMatterUpdate,
  useMatterUpdateView,
  useMatterUpdateWait,
} from "./matterUpdate";
import { MatterUpdateCard } from "./MatterUpdateCard";
import { MatterUpdateDialog } from "./MatterUpdateDialog";
import { useMatterUpdateRestart } from "./useMatterUpdateRestart";

/** The update dialog, the wait for this computer's chats and the card after the restart. */
export function MatterUpdateHost() {
  const state = useDesktopUpdateState();
  const view = useMatterUpdateView();
  const [waits] = useMatterUpdateWait();
  const dialog = useOnceWanted(view !== null);
  const notes = mergeMatterWhatsNew(state?.releaseNotes ?? [], "mac");
  const [news] = useState(matterUpdateNews);
  const [read, setRead] = useState(false);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the menu bar's Check for Updates lives in the main process
  useEffect(
    () =>
      window.desktopBridge?.onMenuAction?.((action) => {
        if (action === "matter-update") openMatterUpdate();
      }),
    [],
  );
  const picture = notes.main;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- fetches the picture before the dialog opens
  useEffect(() => {
    if (picture === null) return;
    for (const theme of ["light", "dark"] as const) {
      new Image().src = matterWhatsNewPictureUrl(picture, theme);
    }
  }, [picture]);

  return (
    <>
      {waits ? <Restart notes={notes} /> : null}
      {dialog ? <MatterUpdateDialog view={view} notes={view === "notes" ? news : notes} /> : null}
      {news !== null && !read ? (
        <MatterUpdateCard news={news} onDismiss={() => setRead(true)} />
      ) : null}
    </>
  );
}

function Restart({ notes }: { readonly notes: Parameters<typeof useMatterUpdateRestart>[0] }) {
  useMatterUpdateRestart(notes);
  return null;
}
