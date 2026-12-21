// Peer identity: an ECDSA P-256 key pair generated in the browser. The
// private key is non-extractable (kept as a CryptoKey in IndexedDB, never
// serialized, never in the bundle or a link). The peer id is the first 16
// bytes of SHA-256 over the public key (SPKI). A link authenticates both
// sides by signing a transcript bound to both nonces and both DTLS
// certificate fingerprints, so a signaling relay cannot substitute itself.
import { requireWebCrypto } from '../webcrypto';

export type Identity = { id: string; publicKey: CryptoKey; privateKey: CryptoKey; spki: string; persistent: boolean };
const toB64 = (b: ArrayBuffer) => btoa(String.fromCharCode(...new Uint8Array(b)));
const fromB64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const hex = (b: ArrayBuffer) => Array.from(new Uint8Array(b), (x) => x.toString(16).padStart(2, '0')).join('');
const algo = { name: 'ECDSA', namedCurve: 'P-256' } as const;
const sign = { name: 'ECDSA', hash: 'SHA-256' } as const;

export async function idOf(spkiB64: string) {
  return hex(await requireWebCrypto().digest('SHA-256', fromB64(spkiB64))).slice(0, 32);
}
export async function newIdentity(persistent: boolean): Promise<Identity> {
  const subtle = requireWebCrypto();
  const pair = (await subtle.generateKey(algo, false, ['sign', 'verify'])) as CryptoKeyPair;
  const spki = toB64(await subtle.exportKey('spki', pair.publicKey));
  return { id: await idOf(spki), publicKey: pair.publicKey, privateKey: pair.privateKey, spki, persistent };
}
export function nonce() {
  const b = new Uint8Array(32);
  crypto.getRandomValues(b);
  return hex(b.buffer);
}
/** The DTLS certificate fingerprints of a session description (sorted, lower case). */
export function fingerprints(sdp: string | undefined) {
  return [...(sdp ?? '').matchAll(/^a=fingerprint:(\S+) (\S+)/gm)].map((m) => m[1].toLowerCase() + ' ' + m[2].toLowerCase()).sort();
}
export function transcript(world: string, signer: string, other: string, signerNonce: string, otherNonce: string, signerDtls: string[], otherDtls: string[]) {
  return ['origins-p2p-1', world, signer, other, signerNonce, otherNonce, signerDtls.join(','), otherDtls.join(',')].join('|');
}
export async function signText(me: Identity, text: string) {
  return toB64(await requireWebCrypto().sign(sign, me.privateKey, new TextEncoder().encode(text)));
}
export async function verifyText(spkiB64: string, sigB64: string, text: string) {
  const subtle = requireWebCrypto();
  try {
    const key = await subtle.importKey('spki', fromB64(spkiB64), algo, false, ['verify']);
    return await subtle.verify(sign, key, fromB64(sigB64), new TextEncoder().encode(text));
  } catch {
    return false;
  }
}
