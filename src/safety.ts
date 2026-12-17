import type { ProposedAction, TargetInfo } from './contracts';
/** Authoritative validation; its TargetInfo is never returned to the NPC policy. */
export function validateAction(action: ProposedAction, target?: TargetInfo): { allowed: boolean; reason: string } {
  if (action.kind === 'attack' || action.kind === 'hunt') return { allowed: false, reason: 'Non-lethal humanoid rule' };
  if (action.kind === 'consume') {
    if (!target || target.material !== 'plant' || target.entityClass !== 'flora') return { allowed: false, reason: 'Plant-only nutrition' };
  }
  if (target?.wouldIntentionallyHarm) return { allowed: false, reason: 'Harm prevention' };
  return { allowed: true, reason: 'Within current action rules' };
}
