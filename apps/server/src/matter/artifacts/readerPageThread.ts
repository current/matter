import * as NodeWorkerThreads from "node:worker_threads";

// Builds replace this file: they carry the worker as text (matter/readerWorker.ts), because neither a
// single executable nor Electron's archive has a file a thread could start from.
export const startReaderThread = (options: NodeWorkerThreads.WorkerOptions) =>
  new NodeWorkerThreads.Worker(new URL("./readerPageWorker.ts", import.meta.url), options);
