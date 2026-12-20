// Browser module Web Worker for vessels-2 voyage planning (M2R.1). Same
// pure planner as the Dedicated Host's worker threads (plan-entry.ts),
// bundled by Vite's worker build. Receives one plain request at a time and
// returns the route with its waypoints packed into a transferred
// Float64Array (no copy of the route on the way back). Holds no world
// state and needs no Web Crypto, so it also runs on plain-HTTP LAN pages.
import { planVoyage, worldOf } from "./plan-entry";
import type { PlanRequest } from "./plan";

type In = { id: string; req: PlanRequest; fault?: "crash" | "hang" };
const scope = self as unknown as { postMessage(m: unknown, t?: Transferable[]): void; onmessage: ((e: MessageEvent<In>) => void) | null };

scope.onmessage = (e) => {
  const { id, req, fault } = e.data;
  // Fault injection for the worker tests only.
  if (fault === "crash") throw new Error("injected planner crash");
  if (fault === "hang") for (;;);
  const t0 = performance.now();
  try {
    const r = planVoyage(worldOf(req.world.radius, req.world.seed, req.world.model), req);
    const points = new Float64Array(r.waypoints.length * 3);
    r.waypoints.forEach((v, i) => points.set(v, i * 3));
    scope.postMessage({ id, result: { ...r, waypoints: [] }, points: points.buffer, ms: performance.now() - t0 }, [points.buffer]);
  } catch (err) {
    scope.postMessage({ id, error: String((err as Error)?.message ?? err).slice(0, 80) });
  }
};
scope.postMessage({ ready: true });
