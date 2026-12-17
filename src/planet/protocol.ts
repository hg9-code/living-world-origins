import { digest, exact } from '../peer/fields';
import { check, validateView } from './state';
import type { View } from './simulation';
import { packet, type Op, type Message } from './envelope';
export { packet, type Op, type Message } from './envelope';
export async function message(
  world: string,
  op: Op,
  r: Pick<View, 'epoch' | 'tick'>,
  data: unknown,
  event: string = crypto.randomUUID(),
  face: import('./geometry').Face = 'F',
): Promise<Message> {
  const body = JSON.stringify(data);
  const p = {
    world,
    region: face,
    epoch: r.epoch,
    tick: r.tick,
    event,
    op,
    body,
  };
  return { ...p, hash: await digest(JSON.stringify(p)) };
}
export async function unpackMessage(p: Message): Promise<unknown> {
  check(packet(p));
  const { hash, ...rest } = p;
  check((await digest(JSON.stringify(rest))) === hash);
  return JSON.parse(p.body);
}
export function delta(v: View) {
  return { ambient: v.ambient, stock: v.stock, actors: v.actors };
}
export class Replica {
  private latest?: View;
  get view() {
    return structuredClone(this.latest);
  }
  apply(p: Message, body: unknown) {
    const old = this.latest;
    if (old && (p.epoch < old.epoch || p.tick < old.tick))
      throw Error('Stale replica');
    if (
      p.op === 'REGION_STATE' &&
      (!old || p.epoch !== old.epoch || p.tick !== old.tick + 1)
    )
      return false;
    if (p.op === 'REGION_STATE') check(exact(body, 'ambient stock actors'));
    else check(p.op === 'REGION_SNAPSHOT' || p.op === 'REGION_RECOVERY');
    const v =
      p.op === 'REGION_STATE'
        ? ({ ...old, ...(body as object), tick: p.tick } as View)
        : (body as View);
    validateView(v);
    check(
      v.id === p.region &&
        (!old || old.id === v.id) &&
        v.tick === p.tick &&
        v.epoch === p.epoch &&
        (!old || old.epoch !== v.epoch || old.owner === v.owner),
    );
    if (old && old.epoch === p.epoch && old.tick === p.tick)
      check(JSON.stringify(old) === JSON.stringify(v));
    this.latest = structuredClone(v);
    return true;
  }
}
