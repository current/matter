// oxlint-disable effecttsgo/node-builtin-import -- Runs inside electron-updater's own promise chain.
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";

import { MacUpdater } from "electron-updater";

interface DownloadedEvent {
  readonly downloadedFile: string;
}

interface DownloadTask {
  readonly fileInfo: unknown;
  readonly downloadUpdateOptions: { readonly disableDifferentialDownload?: boolean };
  readonly done: (event: DownloadedEvent) => Promise<unknown>;
}

interface MacUpdaterInternals {
  executeDownload: (task: DownloadTask) => Promise<unknown>;
  readonly updateDownloaded: (fileInfo: unknown, event: DownloadedEvent) => Promise<unknown>;
  readonly downloadedUpdateHelper: { readonly cacheDir: string } | null;
}

// MacUpdater writes a verified download out a second time as `update.zip`, the file the next
// download is compared with. A second name for the same file does that job without the write:
// electron-updater only ever replaces or removes either name, never edits the file behind it.
export const keepOneUpdateFile = (macUpdater: MacUpdater) => {
  const updater = macUpdater as unknown as MacUpdaterInternals;
  const { executeDownload } = MacUpdater.prototype as unknown as MacUpdaterInternals;
  updater.executeDownload = (task) =>
    executeDownload.call(updater, {
      ...task,
      done: async (event) => {
        const cacheDir = updater.downloadedUpdateHelper?.cacheDir;
        if (cacheDir === undefined || task.downloadUpdateOptions.disableDifferentialDownload) {
          return task.done(event);
        }
        const previous = NodePath.join(cacheDir, "update.zip");
        try {
          await NodeFSP.rm(previous, { force: true });
          await NodeFSP.link(event.downloadedFile, previous);
        } catch {
          // A disk without hard links gets electron-updater's copy.
          return task.done(event);
        }
        return updater.updateDownloaded(task.fileInfo, event);
      },
    });
};
