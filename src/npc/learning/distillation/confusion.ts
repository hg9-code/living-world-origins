import { movementActions } from '../../../training/movement';
import type { MotorAction } from './policy';

export type ActionPair = { teacher: MotorAction; student: MotorAction };
export function confusion(pairs: readonly ActionPair[]) {
  const matrix = movementActions.map(() => movementActions.map(() => 0));
  for (const pair of pairs) {
    const expected = movementActions.indexOf(pair.teacher), actual = movementActions.indexOf(pair.student);
    if (expected === -1 || actual === -1) throw Error('Unknown motor action');
    matrix[expected][actual]++;
  }
  const ratio = (n: number, d: number) => d ? n / d : null;
  const perAction = matrix.map((row, i) => {
    const tp = row[i], support = row.reduce((a,b) => a+b,0), predictions = matrix.reduce((n,r) => n+r[i],0);
    return { action: movementActions[i], support, predictions,
      precision: ratio(tp,predictions), recall: ratio(tp,support), f1: ratio(2*tp,support+predictions) };
  });
  const mean = (xs: (number | null)[]) => {
    const defined = xs.filter(x => x !== null);
    return ratio(defined.reduce((a,b) => a+b,0),defined.length);
  };
  return { matrix, perAction, samples: pairs.length,
    accuracy: ratio(matrix.reduce((n,row,i) => n+row[i],0),pairs.length),
    macroF1: mean(perAction.map(row => row.f1)), balancedAccuracy: mean(perAction.map(row => row.recall)),
    stopRate: ratio(perAction[3].predictions,pairs.length), walkRecall: perAction[0].recall,
    turnRecall: ratio(matrix[1][1]+matrix[2][2],perAction[1].support+perAction[2].support) };
}
