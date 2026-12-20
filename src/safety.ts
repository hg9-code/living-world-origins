import { actions } from './agent/protocol';
import type { ProposedAction } from './contracts';
import type { TargetInfo } from './world';
const permitted = new Set<string>([...actions, 'consume', 'drink', 'shield', 'harvest', 'eat']);
/** Authoritative validation; its TargetInfo is never returned to the NPC policy. */
export function validateAction(
  action: ProposedAction,
  target?: TargetInfo,
): { allowed: boolean; reason: string } {
  if (action.kind === 'attack' || action.kind === 'hunt')
    return { allowed: false, reason: 'Non-lethal humanoid rule' };
  if (!permitted.has(action.kind))
    return { allowed: false, reason: 'Unsupported action' };
  if (
    action.kind === 'drink' &&
    (target?.material !== 'water' || target.entityClass !== 'inanimate')
  )
    return { allowed: false, reason: 'Water only' };
  // survival-1 (S2): harvesting takes plant food from living flora; eating
  // consumes a carried plant food item. Animals are never food.
  if (
    action.kind === 'harvest' &&
    (!target || target.material !== 'plant' || target.entityClass !== 'flora')
  )
    return { allowed: false, reason: 'Plant-only harvest' };
  if (
    action.kind === 'eat' &&
    (!target ||
      target.material !== 'plant' ||
      (target.entityClass !== 'inanimate' && target.entityClass !== 'flora'))
  )
    return { allowed: false, reason: 'Plant-only nutrition' };
  if (action.kind === 'consume') {
    if (
      !target ||
      target.material !== 'plant' ||
      target.entityClass !== 'flora'
    )
      return { allowed: false, reason: 'Plant-only nutrition' };
  }
  if (target && target.wouldIntentionallyHarm !== false)
    return { allowed: false, reason: 'Harm prevention' };
  return { allowed: true, reason: 'Within current action rules' };
}
