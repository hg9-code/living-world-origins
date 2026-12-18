import { requireWebCrypto } from '../webcrypto';
export const id = () => crypto.randomUUID();
export const uuid = (v: unknown): v is string =>
  typeof v === 'string' &&
  /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(v);
export const size = (s: string) => new TextEncoder().encode(s).length;
export async function digest(text: string) {
  const bytes = await requireWebCrypto().digest(
    'SHA-256',
    new TextEncoder().encode(text),
  );
  return Array.from(new Uint8Array(bytes), (b) =>
    b.toString(16).padStart(2, '0'),
  ).join('');
}
export function exact(o: unknown, keys: string): o is Record<string, unknown> {
  return (
    !!o &&
    typeof o === 'object' &&
    !Array.isArray(o) &&
    Object.keys(o).sort().join(' ') === keys.split(' ').sort().join(' ') &&
    keys.split(' ').every((k) => Object.hasOwn(o, k))
  );
}
