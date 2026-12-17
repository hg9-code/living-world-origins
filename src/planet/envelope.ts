import { exact, uuid } from '../peer/fields';
const nat = (n: number) => Number.isSafeInteger(n) && n >= 0;
import { faces, type Face } from './geometry';
const kinds = [
  'REGION_HELLO',
  'REGION_STATE',
  'REGION_EVENT',
  'REGION_BORDER_UPDATE',
  'ENTITY_TRANSFER_REQUEST',
  'ENTITY_TRANSFER_PREPARE',
  'ENTITY_TRANSFER_COMMIT',
  'ENTITY_TRANSFER_ABORT',
  'REGION_SNAPSHOT',
  'AUTHORITY_TRANSFER_REQUEST',
  'AUTHORITY_TRANSFER_COMMIT',
  'REGION_RECOVERY',
  'REGION_ERROR',
  'ACK',
  'RESYNC',
] as const;
export type Op = (typeof kinds)[number];
export type Message = {
  world: string;
  region: Face;
  epoch: number;
  tick: number;
  event: string;
  op: Op;
  body: string;
  hash: string;
};
export function packet(v: unknown): v is Message {
  if (!exact(v, 'world region epoch tick event op body hash')) return false;
  const p = v as Message;
  return (
    uuid(p.world) &&
    faces.includes(p.region) &&
    nat(p.epoch) &&
    p.epoch > 0 &&
    nat(p.tick) &&
    uuid(p.event) &&
    kinds.includes(p.op) &&
    typeof p.body === 'string' &&
    p.body.length <
      ([
        'REGION_EVENT',
        'ENTITY_TRANSFER_REQUEST',
        'AUTHORITY_TRANSFER_REQUEST',
      ].includes(p.op)
        ? 40000
        : 9600) &&
    typeof p.hash === 'string' &&
    /^[a-f0-9]{64}$/.test(p.hash)
  );
}
