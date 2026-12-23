import { Rolldown } from "vite-plus/pack";

const THREAD = /[\\/]src[\\/]matter[\\/]artifacts[\\/]readerPageThread\.ts$/;

/** Bundles the worker that prepares shared pages into the server as text it can start a thread from. */
export const matterReaderWorkerPlugin = (): Rolldown.Plugin => ({
  name: "matter:reader-worker",
  load: {
    filter: { id: THREAD },
    async handler(id) {
      const input = id.replace(THREAD, "/src/matter/artifacts/readerPageWorker.ts");
      const bundle = await Rolldown.rolldown({ input, platform: "node" });
      try {
        const { output } = await bundle.generate({
          format: "cjs",
          minify: true,
          codeSplitting: false,
        });
        for (const file of await bundle.watchFiles) this.addWatchFile(file);
        return `import { Worker } from "node:worker_threads";
export const startReaderThread = (options) => new Worker(${JSON.stringify(output[0].code)}, { ...options, eval: true });`;
      } finally {
        await bundle.close();
      }
    },
  },
});
