// Entry of the bundled voyage planner (M2R.1): the only modules a planner
// worker needs, compiled ahead of time to plain JavaScript by
// scripts/host/bundle-planner.mjs (Node worker threads) and by Vite's
// worker build (browser module worker). No world state, no I/O.
export { planVoyage, planner, routeDigest, searchWork } from "./plan";
export { worldOf } from "../biosphere/authority";
