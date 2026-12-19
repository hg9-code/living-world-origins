// Module Web Worker entry for terrain patch generation (Phase 12A.1R.2-OPT.2).
// Imports only headless modules; replies transfer every geometry buffer.
import { terrainRuntime } from "./terrain-runtime";
import { transfers } from "../workers/protocol";

const handle = terrainRuntime();
self.onmessage = (e: MessageEvent) => {
  const reply = handle(e.data);
  (self as unknown as Worker).postMessage(reply, transfers(reply.payload));
};
