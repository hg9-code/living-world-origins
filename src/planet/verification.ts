import { check, RegionAuthorityManager, validateRegion } from './state';
import { axes, cross, mix, dot, region, SphericalWorld } from './geometry';
import { period, type Region } from './simulation';
import { validateAction } from '../safety';
export const modes = ['STRICT', 'TRUSTED_LOCAL', 'REMOTE_VALIDATED'] as const;
export type VerificationPolicy = (typeof modes)[number];
export class WorkerResultVerificationManager {
  checked = 0;
  replays = 0;
  failures = 0;
  constructor(readonly mode: VerificationPolicy = 'REMOTE_VALIDATED') {
    check(modes.includes(mode));
  }
  async verify(
    old: Region,
    next: Region,
    peer: string,
    replay: () => Promise<Region>,
  ) {
    this.checked++;
    try {
      check(this.mode !== 'TRUSTED_LOCAL');
      validateRegion(next, true);
      RegionAuthorityManager.fence(old, next, peer);
      const w = new SphericalWorld(old.radius, old.seed);
      check(
        next.actors.length === old.actors.length &&
          next.ambient ===
            22 -
              10 * Math.abs(axes[old.id][1]) +
              3 * Math.sin((next.tick + old.seed) / 80),
      );
      let critical =
        old.actors.some((a) => a.brain) || next.actors.some((a) => a.brain);
      for (const [i, p] of next.patches.entries()) {
        const before = old.patches[i];
        check(JSON.stringify(p.up) === JSON.stringify(before.up));
        if (p.stock !== before.stock || next.tick % 30 === 0) critical = true;
      }
      for (const [i, a] of next.actors.entries()) {
        const b = old.actors[i];
        check(a.id === b.id && a.policy === b.policy);
        if (b.policy === 'survey') {
          critical = true;
          continue;
        }
        if (!b.vitals.health) {
          check(JSON.stringify(a) === JSON.stringify(b));
          continue;
        }
        const d =
          b.policy === 'orbit'
            ? (2 * Math.PI * w.radius) / period
            : Math.abs(a.body.direction) * 0.1;
        check(
          a.age === b.age + 1 &&
            a.distance === b.distance + d &&
            Math.abs(w.distance(b.up, a.up) - d) < 1e-6,
        );
        check(
          a.memory.length === Math.min(8, b.memory.length + 1) &&
            JSON.stringify(a.memory.slice(0, -1)) ===
              JSON.stringify(b.memory.slice(-7)),
        );
        if (
          ['consume', 'drink', 'interact'].includes(a.action) ||
          a.meals !== b.meals ||
          a.vitals.health !== b.vitals.health ||
          region(a.up) !== old.id
        )
          critical = true;
        else check(validateAction({ kind: a.action }).allowed);
        if (b.policy === 'orbit') {
          const pose = w.travel(b, d);
          check(
            a.action === 'move' &&
              dot(pose.forward, a.forward) > 1 - 1e-12 &&
              dot(pose.up, a.up) > 1 - 1e-12 &&
              JSON.stringify(a.vitals) === JSON.stringify(b.vitals),
          );
        } else {
          const angle =
            a.action === 'left'
              ? Math.PI / 4
              : a.action === 'right'
                ? -Math.PI / 4
                : 0;
          const dir = a.action === 'move' ? 1 : a.action === 'retreat' ? -1 : 0;
          check(
            a.body.orientation === angle &&
              (a.body.direction === dir ||
                (a.body.direction === 0 && a.contacts.includes('blocked'))),
          );
          const pose = w.travel(
            {
              up: b.up,
              forward: mix(
                b.forward,
                Math.cos(angle),
                cross(b.up, b.forward),
                Math.sin(angle),
              ),
            },
            a.body.direction * 0.1,
          );
          check(
            dot(pose.up, a.up) > 1 - 1e-12 &&
              dot(pose.forward, a.forward) > 1 - 1e-12,
          );
          check(a.memory.at(-1)?.endsWith(' ' + a.action));
          if (
            a.vitals.hunger < b.vitals.hunger ||
            a.vitals.thirst < b.vitals.thirst
          )
            critical = true;
        }
      }
      if (critical || this.mode === 'STRICT' || next.tick % 8 === 0) {
        this.replays++;
        check(JSON.stringify(await replay()) === JSON.stringify(next));
      }
      return next;
    } catch (e) {
      this.failures++;
      throw e;
    }
  }
}
