import { decode } from '../workers/models';
import { pinned } from '../workers/protocol';
import { study, lifetime } from './study';
self.onmessage = async ({ data }) => {
  try {
    const model = await decode(data);
    if (model.id !== pinned) throw Error('Policy');
    const t = model.model.table;
    self.postMessage(
      [
        'Food trials · 16 paired seeds',
        'First attempt / new start',
        ...study(t, 16).map(
          ({ arm, mean }) =>
            arm +
            '  ' +
            Math.round(mean.first * 100) +
            '% / ' +
            Math.round(mean.success * 100) +
            '%',
        ),
        'Lifetime · ' + JSON.stringify(lifetime(t)),
      ].join('\n'),
    );
  } catch {
    self.postMessage('Experiment failed');
  }
};
