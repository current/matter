import * as NodeWorkerThreads from "node:worker_threads";
import { type ArtifactRevision, prepareReaderPage } from "@t3tools/shared/matterArtifactReader";

const port = NodeWorkerThreads.parentPort!;
port.on("message", (revision: ArtifactRevision) => port.postMessage(prepareReaderPage(revision)));
port.postMessage("ready");
