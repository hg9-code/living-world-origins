// Explicit world-model migration of a checkpoint file (Phase 12A.1R.2).
// Never writes over its input: writes a verified backup, the migrated
// checkpoint and a JSON report, and re-runs the migration to prove it is
// deterministic. Outputs are written to `<name>.partial` and renamed into
// place only after verification, so an interrupted run leaves no output
// that could be mistaken for a finished one (a rerun removes its own stale
// `.partial` files). Rollback: `--rollback <backup> --out <file>` verifies
// a backup against the hash recorded in its name and its checkpoint
// integrity, then restores it to a NEW path (never over the source).
// Import the result into a NEW host directory with
//   npm run sim:host -- fork --import <out> --dir <new dir>
import { createServer } from "vite";
import { parseArgs } from "node:util";
import {
  readFileSync,
  writeFileSync,
  existsSync,
  statSync,
  renameSync,
  unlinkSync,
} from "node:fs";
import { basename } from "node:path";
import { createHash } from "node:crypto";

const usage = `Usage: npm run world:migrate -- --import <checkpoint.json> --out <file>
  --model compatible|natural|natural2|natural3|natural4|natural5|natural6|natural7|natural8|natural9|natural10|natural11
                               Target rules (fixture+relief-1+trunks-1, continents-1,
                               OPT.4 continents-2+relief-2+trunks-2, OPT.4R natural3
                               or natural4: continents-4 highlands, relief-3 water,
                               trunks-3 vegetation and wildlife-1; natural5 (M1):
                               continents-5 plateaus, trunks-4 alpine plants and
                               founders-1 continental founders, R >= 128);
                               natural6 (M2): natural5 plus vessels-1 and
                               cargo-1 transport (an empty fleet is added;
                               leaving it is refused while anyone is aboard);
                               natural7 (M2R): natural5 plus vessels-2 (asynchronous
                               hull-aware planning, reservations) and cargo-1;
                               natural6 <-> natural7 keeps the fleet (leaving
                               natural7 is refused while a route is being planned);
                               natural8 (S2): natural7 plus survival-1, forage-1 and
                               fauna-diet-1 (food from edible flora, fresh-water
                               drinking, carries; leaving natural8 is refused once
                               food was harvested, grazed, carried or learned);
                               natural9 (S2R): natural8 with forage-2 (private
                               spatial memory, loop recovery); leaving natural9
                               is refused once anything was remembered;
                               natural10 (S2R.1): natural9 with habitat-1 (safe
                               spawn sites for entities created later; nobody
                               moves); natural11: natural10 plus reserve-1
                               (finite reserves granted once; leaving it is
                               refused once any reserve was used)
  [--radius 32|128|512]        Planet radius (default: keep)
  [--stranded hold|nearest|anchor]
                               Actors that cannot stand under the new rules (default hold;
                               anchor = nearest standable point around the region's site)
  [--max-metres <n>]           Search distance for --stranded nearest (default 6)
  [--dry-run]                  Report only; write nothing
       npm run world:migrate -- --rollback <checkpoint.backup-<sha12>.json> --out <file>
                               Verify a migration backup and restore it to a new file`;
let values;
try {
  ({ values } = parseArgs({
    strict: true,
    options: {
      import: { type: "string" },
      rollback: { type: "string" },
      out: { type: "string" },
      model: { type: "string" },
      radius: { type: "string" },
      stranded: { type: "string" },
      "max-metres": { type: "string" },
      "dry-run": { type: "boolean" },
      help: { type: "boolean", short: "h" },
    },
  }));
} catch (e) {
  console.error("world:migrate: " + e.message + "\n" + usage);
  process.exit(1);
}
if (values.help) {
  console.log(usage);
  process.exit(0);
}
const fail = (m) => {
  console.error("world:migrate: " + m + "\n" + usage);
  process.exit(1);
};
if (values.rollback) {
  if (values.import || values.model || values.radius || values.stranded)
    fail("--rollback takes only --out");
  if (!values.out) fail("--rollback requires --out");
} else {
  if (!values.import || (!values.out && !values["dry-run"]))
    fail("--import and --out are required");
  if (!["compatible", "natural", "natural2", "natural3", "natural4", "natural5", "natural6", "natural7", "natural8", "natural9", "natural10", "natural11"].includes(values.model))
    fail("--model must be compatible, natural, natural2, natural3, natural4, natural5, natural6, natural7, natural8, natural9, natural10 or natural11");
}
if (values.radius && !["32", "128", "512"].includes(values.radius))
  fail("--radius must be 32, 128 or 512");
if (values.stranded && !["hold", "nearest", "anchor"].includes(values.stranded))
  fail("--stranded must be hold, nearest or anchor");
const maxMetres = Number(values["max-metres"] ?? 6);
if (!(maxMetres > 0 && maxMetres <= 50))
  fail("--max-metres must be in (0, 50]");
if (values.out && existsSync(values.out))
  fail("Refusing to overwrite " + values.out);
const partials = values.out
  ? [values.out + ".partial", values.out + ".report.json.partial"]
  : [];
if (values.out && existsSync(values.out + ".report.json"))
  fail("Refusing to overwrite " + values.out + ".report.json");
// Recovery from an interrupted run: stale partial outputs are only ever
// ours (the final names do not exist yet), so they are discarded.
for (const f of partials)
  if (existsSync(f)) {
    console.error("world:migrate: removing stale " + f + " from an interrupted run");
    unlinkSync(f);
  }
const input = values.rollback ?? values.import;
if (statSync(input).size >= 128000) fail("Checkpoint too large");
/** Write `data` to `path` atomically: exclusive partial file, then rename. */
function commit(path, data) {
  writeFileSync(path + ".partial", data, { flag: "wx", mode: 0o600 });
  if (existsSync(path)) fail("Refusing to overwrite " + path);
  renameSync(path + ".partial", path);
}

const loader = await createServer({
  configFile: false,
  server: { middlewareMode: true, ws: false, watch: null, hmr: false },
  optimizeDeps: { noDiscovery: true },
});
const { engine } = await loader.ssrLoadModule("/src/host/engine.ts");
const { models } = await loader.ssrLoadModule("/src/biosphere/authority.ts");
await loader.close();
const sim = await engine(readFileSync("public/models/q1.json", "utf8"));
const digest = (s) => createHash("sha256").update(s).digest("hex");
if (values.rollback) {
  const raw = readFileSync(values.rollback, "utf8");
  const m = /\.backup-([0-9a-f]{12})\.json$/.exec(basename(values.rollback));
  if (!m) fail("--rollback expects a <checkpoint>.backup-<sha12>.json file");
  if (digest(raw).slice(0, 12) !== m[1])
    fail("Backup content does not match the hash in its name");
  await sim.restore(JSON.parse(raw)); // integrity + schema check
  commit(values.out, raw);
  if (readFileSync(values.out, "utf8") !== raw) fail("Restored copy differs");
  console.log(
    JSON.stringify(
      { rollback: values.rollback, out: values.out, sha256: digest(raw), verified: true },
      null,
      2,
    ),
  );
  process.exit(0);
}
const raw = readFileSync(values.import, "utf8");
const source = JSON.parse(raw);
await sim.restore(source); // integrity + schema check of the input
const policy = {
  stranded: values.stranded ?? "hold",
  maxMetres,
  ...(values.radius ? { radius: Number(values.radius) } : {}),
};
// A refused migration (for example vessels aboard or routes being planned)
// writes nothing and says why.
const attempt = () => sim.migrateWorld(source, models[values.model], policy).catch((e) => fail("Migration refused: " + e.message));
const a = await attempt();
const b = await attempt();
if (a.snapshot.data !== b.snapshot.data) fail("Migration is not deterministic");
const summary = {
  source: values.import,
  sourceHash: source.hash,
  target: a.report.target,
  resultHash: a.snapshot.hash,
  actors: a.report.actors,
  unchanged: a.report.unchanged.length,
  relocated: a.report.relocated.map(
    (r) => `${r.id} ${r.metres} m (${r.reason})`,
  ),
  stranded: a.report.stranded.map((r) => `${r.id} (${r.reason})`),
  patchesReanchored: a.report.patches.length,
  invalidPatches: a.report.invalidPatches,
  deterministic: true,
};
if (!values["dry-run"]) {
  const backup =
    values.import + ".backup-" + digest(raw).slice(0, 12) + ".json";
  if (!existsSync(backup))
    writeFileSync(backup, raw, { flag: "wx", mode: 0o600 });
  if (readFileSync(backup, "utf8") !== raw) fail("Backup verification failed");
  // Verify the migrated checkpoint before it gets its final name; the
  // report is written last, so a report file implies a finished migration.
  const data = JSON.stringify(a.snapshot);
  await sim.restore(JSON.parse(data));
  commit(values.out, data);
  commit(values.out + ".report.json", JSON.stringify(a.report, null, 2));
  summary.backup = backup;
  summary.out = values.out;
  summary.report = values.out + ".report.json";
}
console.log(JSON.stringify(summary, null, 2));
