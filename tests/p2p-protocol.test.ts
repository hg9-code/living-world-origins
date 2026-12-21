// Phase 12A.3-H1-P2P: wire protocol, identity, invites, storage and backups.
import { expect, test } from "vitest";
import { Codec, MAX_MESSAGE, validMsg, validStatus } from "../src/p2p/protocol";
import { idOf, newIdentity, signText, transcript, verifyText } from "../src/p2p/identity";
import { inviteCode, newSecret, parseInvite, relayUrl } from "../src/p2p/signaling";
import { CorruptState, MemoryStorage, makeBackup, readBackup, type WorldRecord } from "../src/p2p/store";
import { digest } from "../src/peer/fields";
import { ownerOf } from "../src/p2p/node";

const W = "2a35ef3d-a05c-4dc4-8171-395d53f29cb2";
const A = "a".repeat(32);
const B = "b".repeat(32);
const head = (seq: number, h = "c".repeat(64)) => ({ seq, tick: seq, hash: h, roster: [A, B] });
const status = { role: "PRIMARY_HOST", term: 3, tick: 10, seq: 12, leader: A, health: "running", paused: false, storage: "indexeddb", tps: 3, fps: 60, links: 2 };

test("codec: strict order, replay and duplicate refused, other world refused", () => {
  const tx = new Codec(W, A);
  const rx = new Codec(W, B);
  const m1 = tx.encode("PING", { t: 1 });
  const m2 = tx.encode("PING", { t: 2 });
  expect(rx.decode(m1, A).body).toEqual({ t: 1 });
  expect(() => rx.decode(m1, A)).toThrow(); // replay
  expect(rx.decode(m2, A).seq).toBe(2);
  const other = new Codec("00000000-0000-4000-8000-000000000000", A);
  expect(() => new Codec(W, B).decode(other.encode("PING", { t: 1 }), A)).toThrow();
  // A message claiming another sender than the authenticated link.
  expect(() => new Codec(W, B).decode(new Codec(W, A).encode("PING", { t: 1 }), "d".repeat(32))).toThrow();
});

test("codec: schemas are exact, sizes and rates bounded", () => {
  const tx = new Codec(W, A);
  expect(() => tx.encode("PING", { t: 1, extra: 1 } as never)).toThrow();
  expect(() => tx.encode("STATUS", { ...status, role: "ADMIN" } as never)).toThrow();
  expect(() => tx.encode("BYE", { reason: "x".repeat(500) })).toThrow();
  const rx = new Codec(W, B);
  expect(() => rx.decode("x".repeat(MAX_MESSAGE + 1), A)).toThrow();
  expect(() => rx.decode(JSON.stringify({ v: 1, world: W, from: A, seq: 1, kind: "EVAL", body: {} }), A)).toThrow();
  const limited = new Codec(W, B, 5);
  const t = new Codec(W, A);
  for (let i = 0; i < 5; i++) limited.decode(t.encode("PING", { t: i }), A, 1000);
  expect(() => limited.decode(t.encode("PING", { t: 9 }), A, 1000)).toThrow(/Rate/);
});

test("consensus messages and status are validated", () => {
  expect(validStatus(status)).toBe(true);
  expect(validStatus({ ...status, tps: Infinity })).toBe(false);
  expect(validMsg({ t: "VOTE_REQ", term: 2, last: { head: head(3), term: 1 }, transfer: false })).toBe(true);
  expect(validMsg({ t: "VOTE_REQ", term: 2, last: { head: head(3), term: 1 }, transfer: "yes" })).toBe(false);
  expect(validMsg({ t: "VOTE_REQ", term: 2, last: { head: head(3), term: 1 }, transfer: false, admin: true })).toBe(false);
  expect(validMsg({ t: "APPEND", term: 1, commit: head(1), base: head(1), next: head(2), kind: "tick", paused: false })).toBe(true);
  expect(validMsg({ t: "APPEND", term: 1, commit: head(1), base: head(1), next: head(2), kind: "erase", paused: false })).toBe(false);
  expect(validMsg({ t: "APPEND", term: -1, commit: head(1), base: head(1), next: null, kind: null, paused: false })).toBe(false);
  expect(validMsg({ t: "ACK", term: 1, head: { ...head(1), roster: [] }, ok: true, need: "none" })).toBe(false);
});

test("identity: self-certifying ids, transcript signatures bind both nonces and DTLS fingerprints", async () => {
  const a = await newIdentity(false);
  const b = await newIdentity(false);
  expect(a.id).toBe(await idOf(a.spki));
  expect(a.id).toMatch(/^[a-f0-9]{32}$/);
  expect(a.id).not.toBe(b.id);
  const t = transcript(W, a.id, b.id, "1".repeat(64), "2".repeat(64), ["AA:BB"], ["CC:DD"]);
  const sig = await signText(a, t);
  expect(await verifyText(a.spki, sig, t)).toBe(true);
  expect(await verifyText(b.spki, sig, t)).toBe(false);
  expect(await verifyText(a.spki, sig, transcript(W, a.id, b.id, "1".repeat(64), "3".repeat(64), ["AA:BB"], ["CC:DD"]))).toBe(false);
  expect(await verifyText(a.spki, sig, transcript(W, a.id, b.id, "1".repeat(64), "2".repeat(64), ["AA:BB"], ["EE:FF"]))).toBe(false);
  expect(ownerOf(a.id)).toMatch(/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/);
});

test("invites and relay URLs", () => {
  const i = { world: W, secret: newSecret() };
  expect(parseInvite(" " + inviteCode(i) + " ")).toEqual(i);
  expect(() => parseInvite("origins-p2p:1:not-a-world:abc")).toThrow();
  expect(() => parseInvite("origins-p2p:2:" + W + ":" + i.secret)).toThrow();
  expect(relayUrl("https://relay.example.org/")).toBe("https://relay.example.org");
  expect(relayUrl("http://127.0.0.1:8787")).toBe("http://127.0.0.1:8787");
  expect(() => relayUrl("http://relay.example.org")).toThrow();
  expect(() => relayUrl("javascript:alert(1)")).toThrow();
});

const record = (hash: string): WorldRecord => ({
  world: W,
  invite: newSecret(),
  model: "natural9",
  radius: 128,
  seed: 73,
  created: 1,
  durable: { term: 2, votedFor: null, committed: head(5, hash), accepted: { head: head(5, hash), term: 2 }, paused: false },
  keys: {},
});

test("storage commit keeps only named states; corrupt states are refused", async () => {
  const s = new MemoryStorage();
  expect(s.durable).toBe(false);
  const d1 = "world-state-1";
  const d2 = "world-state-2";
  const h1 = await digest(d1);
  const h2 = await digest(d2);
  await s.commit(record(h1), [{ hash: h1, world: W, tick: 5, data: d1, savedAt: 1 }], [h1]);
  await s.commit(record(h2), [{ hash: h2, world: W, tick: 6, data: d2, savedAt: 2 }], [h2]);
  expect(await s.state(h1)).toBeUndefined();
  expect((await s.state(h2))?.data).toBe(d2);
  // A state whose bytes no longer match its hash is never served.
  await s.commit(record(h2), [{ hash: h2, world: W, tick: 6, data: d2 + "x", savedAt: 3 }], [h2]);
  await expect(s.state(h2)).rejects.toBeInstanceOf(CorruptState);
});

test("backups carry the committed head and fail closed on tampering", async () => {
  const data = JSON.stringify({ session: W, regions: [] });
  const h = await digest(data);
  const b = await makeBackup(record(h), { hash: h, world: W, tick: 5, data, savedAt: 1 });
  expect((await readBackup(JSON.stringify(b))).head.seq).toBe(5);
  await expect(readBackup(JSON.stringify({ ...b, data: data.replace("regions", "regionz") }))).rejects.toThrow(/integrity/);
  await expect(readBackup(JSON.stringify({ ...b, format: "other" }))).rejects.toThrow();
  await expect(makeBackup(record(h), { hash: "f".repeat(64), world: W, tick: 5, data, savedAt: 1 })).rejects.toThrow();
});
