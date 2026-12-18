// Explicit world-model migration of a checkpoint file (Phase 12A.1R.2).
// Never writes over its input: writes a verified backup, the migrated
// checkpoint and a JSON report, and re-runs the migration to prove it is
// deterministic. Rollback = keep using (or re-import) the untouched source
// or its backup. Import the result into a NEW host directory with
//   npm run sim:host -- fork --import <out> --dir <new dir>
import { createServer } from "vite";
import { parseArgs } from "node:util";
import { readFileSync, writeFileSync, existsSync, statSync } from "node:fs";
import { createHash } from "node:crypto";

const usage = `Usage: npm run world:migrate -- --import <checkpoint.json> --out <file>
  --model compatible|natural   Target rules (fixture+relief+trunks, or natural continents)
  [--radius 32|128|512]        Planet radius (default: keep)
  [--stranded hold|nearest]    Actors that cannot stand under the new rules (default hold)
  [--max-metres <n>]           Search distance for --stranded nearest (default 6)
  [--dry-run]                  Report only; write nothing`;
let values;
try {
  ({ values } = parseArgs({
    strict: true,
    options: {
      import: { type: "string" },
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
if (!values.import || (!values.out && !values["dry-run"]))
  fail("--import and --out are required");
if (!["compatible", "natural"].includes(values.model))
  fail("--model must be compatible or natural");
if (values.radius && !["32", "128", "512"].includes(values.radius))
  fail("--radius must be 32, 128 or 512");
if (values.stranded && !["hold", "nearest"].includes(values.stranded))
  fail("--stranded must be hold or nearest");
const maxMetres = Number(values["max-metres"] ?? 6);
if (!(maxMetres > 0 && maxMetres <= 50))
  fail("--max-metres must be in (0, 50]");
if (values.out && existsSync(values.out))
  fail("Refusing to overwrite " + values.out);
if (statSync(values.import).size >= 128000) fail("Checkpoint too large");

const loader = await createServer({
  configFile: false,
  server: { middlewareMode: true, ws: false, watch: null, hmr: false },
  optimizeDeps: { noDiscovery: true },
});
const { engine } = await loader.ssrLoadModule("/src/host/engine.ts");
const { models } = await loader.ssrLoadModule("/src/biosphere/authority.ts");
await loader.close();
const sim = await engine(readFileSync("public/models/q1.json", "utf8"));
const raw = readFileSync(values.import, "utf8");
const source = JSON.parse(raw);
await sim.restore(source); // integrity + schema check of the input
const policy = {
  stranded: values.stranded ?? "hold",
  maxMetres,
  ...(values.radius ? { radius: Number(values.radius) } : {}),
};
const a = await sim.migrateWorld(source, models[values.model], policy);
const b = await sim.migrateWorld(source, models[values.model], policy);
if (a.snapshot.data !== b.snapshot.data) fail("Migration is not deterministic");
const digest = (s) => createHash("sha256").update(s).digest("hex");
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
  writeFileSync(values.out, JSON.stringify(a.snapshot), {
    flag: "wx",
    mode: 0o600,
  });
  await sim.restore(JSON.parse(readFileSync(values.out, "utf8")));
  writeFileSync(
    values.out + ".report.json",
    JSON.stringify(a.report, null, 2),
    { flag: "wx", mode: 0o600 },
  );
  summary.backup = backup;
  summary.out = values.out;
  summary.report = values.out + ".report.json";
}
console.log(JSON.stringify(summary, null, 2));
