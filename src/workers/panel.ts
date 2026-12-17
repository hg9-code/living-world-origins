import {
  profiles,
  type AdaptiveTrainingScheduler,
  type Profile,
  type Mode,
} from './scheduler';
import { ModelRegistry } from './models';
import { IndexedStore } from './storage';
import type { WorkerManager, WorkerPool } from './pool';
import type { Progress } from './protocol';
import type { LiveSession } from './live';

export async function panel(
  pool: WorkerPool,
  s: AdaptiveTrainingScheduler,
  live: LiveSession,
  base: string,
) {
  const registry = new ModelRegistry(),
    store = new IndexedStore(),
    m = s.monitor;
  await registry.bootstrap(base);
  const box = document.createElement('details');
  box.id = 'compute';
  box.innerHTML = `<summary>CPU · Workers</summary>
 <label>Profile <select id="device">${['AUTO', ...Object.keys(profiles)].map((v) => '<option>' + v + '</option>').join('')}</select></label>
 <label>Training <select id="mode"><option value="disabled">Off</option><option value="auto">Auto</option><option value="manual">Manual</option></select></label>
 <label><input id="monitor" type="checkbox" checked> Metrics</label>
 <pre id="stats"></pre><div>${['Start', 'Pause', 'Resume', 'Stop', 'Save', 'Load', 'Export', 'Evaluate', 'Approve', 'Rollback'].map((v) => '<button type="button">' + v + '</button>').join('')}</div>
 <output id="message" aria-live="polite"></output>`;
  document.body.append(box);
  const message = (v: unknown) => {
    box.querySelector('output')!.textContent = String(v);
  };
  const mode = box.querySelector<HTMLSelectElement>('#mode')!;
  let lane: WorkerManager | undefined,
    progress: Progress | undefined,
    busy = false,
    nextSave = 0,
    text = '',
    candidate = '',
    approved = pinnedId(),
    reviewed = false;
  function pinnedId() {
    return registry.active!.id;
  }
  async function worker() {
    if (!lane || lane.state === 'terminated') {
      if (
        pool.list().length >= s.limits.workers ||
        pool.list().filter((w) => w.role === 'training').length >=
          s.limits.training
      )
        throw Error('Profile limit');
      lane = pool.create('training');
      await lane.ready();
    }
    if (lane.state === 'failed') {
      await lane.recover();
      if (text) progress = await lane.run('restore', text);
      else progress = undefined;
    }
    return lane;
  }
  async function persist() {
    if (!progress?.episode || !lane || progress.stage === 'stopped')
      throw Error('Train before saving');
    const saved = await lane.run('checkpoint', null);
    if (saved.length > s.limits.model) {
      if (progress.stage === 'running')
        progress = await lane.run('pause', null);
      throw Error('Model budget');
    }
    text = saved;
    const id = JSON.parse(saved).sha256;
    if (id !== candidate) {
      candidate = registry.status(id) ? id : await registry.submit(text);
      reviewed = false;
    }
    const start = performance.now();
    await store.write(
      'candidate',
      text,
      registry.history.find((v) => v.id === candidate)?.review,
    );
    m.add('write', performance.now() - start);
    nextSave = progress.episode + s.limits.save;
  }
  async function control(label: string) {
    const w = await worker();
    if (label === 'Stop') {
      progress = await w.run('stop', null);
      w.terminate();
      mode.value = s.mode = 'disabled';
    } else if (label === 'Start') {
      if (progress?.stage === 'running' || progress?.stage === 'paused')
        throw Error('Stop current job first');
      if (s.mode === 'disabled') mode.value = s.mode = 'manual';
      progress = await w.run('start', 713);
      nextSave = s.limits.save;
      text = candidate = '';
      reviewed = false;
    } else if (label === 'Pause') {
      progress = await w.run('pause', null);
    } else if (label === 'Resume') {
      if (s.mode === 'disabled') mode.value = s.mode = 'manual';
      progress = await w.run('resume', null);
    } else if (label === 'Save') {
      await persist();
      message('Saved locally');
    } else if (label === 'Load') {
      if (progress?.stage === 'running') throw Error('Pause first');
      const saved = await store.read('candidate');
      if (saved.length > s.limits.model) throw Error('Model budget');
      progress = await w.run('restore', saved);
      text = saved;
      candidate = JSON.parse(text).sha256;
      if (!registry.history.some((v) => v.id === candidate))
        await registry.submit(text);
      reviewed = false;
      nextSave = progress.episode + s.limits.save;
      message('Restored ' + progress.episode);
    } else if (label === 'Export') {
      if (!text) throw Error('Save first');
      const link = document.createElement('a');
      link.href = URL.createObjectURL(
        new Blob([text], { type: 'application/json' }),
      );
      link.download = 'candidate-' + candidate.slice(0, 8) + '.json';
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 1000);
    } else if (label === 'Evaluate') {
      if (!candidate || !text) throw Error('Save first');
      if (s.hidden || s.pressure || s.frameMs > 42)
        throw Error('Evaluation suspended');
      reviewed = await registry.review(candidate, {
        evaluate: (candidate, incumbent) =>
          w.run('evaluate', { candidate, incumbent }),
      });
      await store.write(
        'candidate',
        text,
        registry.history.find((v) => v.id === candidate)?.review,
      );
      message(
        reviewed
          ? 'Passed • manual approval required'
          : 'Rejected on validation',
      );
    } else if (label === 'Approve' || label === 'Rollback') {
      if (label === 'Approve' && !reviewed) throw Error('Evaluate first');
      const prior = registry.active!;
      if (label === 'Approve') registry.approve(candidate);
      else registry.rollback();
      const target = registry.active!;
      try {
        await live.reset(target.checkpoint, target.id);
      } catch (error) {
        registry.rollback();
        await live.reset(prior.checkpoint, prior.id);
        throw error;
      }
      approved = target.id;
      reviewed = false;
      await store.write('approved', target.checkpoint, target.review);
      message('Active model changed • scene reset');
    }
  }
  async function exclusive(task: () => Promise<void>) {
    if (busy) {
      message('Worker busy • retry');
      return;
    }
    busy = true;
    try {
      await task();
    } catch (e) {
      message(e);
      if (lane?.state === 'failed') {
        s.mode = 'disabled';
        mode.value = s.mode;
      }
    } finally {
      busy = false;
    }
  }
  box.querySelectorAll('button').forEach(
    (button) =>
      (button.onclick = () => {
        if (button.textContent === 'Stop' && busy && lane) {
          lane.cancel(1);
          lane.terminate();
          mode.value = s.mode = 'disabled';
          progress = undefined;
          return;
        }
        void exclusive(() => control(button.textContent!));
      }),
  );
  mode.onchange = () => {
    s.mode = mode.value as Mode;
    if (s.mode !== 'disabled' && (!progress || progress.stage === 'stopped'))
      void exclusive(() => control('Start'));
  };
  box.querySelector<HTMLSelectElement>('#device')!.onchange = (e) => {
    s.profile = (e.target as HTMLSelectElement).value as Profile | 'AUTO';
    void live.reset().catch(message);
  };
  box.querySelector<HTMLInputElement>('#monitor')!.onchange = (e) => {
    m.enabled = (e.target as HTMLInputElement).checked;
  };
  const visibility = () => {
    s.hidden = document.hidden;
  };
  document.addEventListener('visibilitychange', visibility);
  visibility();
  const timer = setInterval(() => {
    const workers = pool.list();
    m.add(
      'queue',
      workers.reduce((n, w) => n + w.depth, 0),
    );
    m.add(
      'utilization',
      workers.reduce((n, w) => n + w.utilization, 0) / workers.length,
    );
    const mem = (
      performance as Performance & {
        memory?: { usedJSHeapSize: number; jsHeapSizeLimit: number };
      }
    ).memory;
    s.pressure = !!mem && mem.usedJSHeapSize > mem.jsHeapSizeLimit * 0.8;
    if (mem) m.add('heap', mem.usedJSHeapSize);
    if (box.open) {
      const r = live.frame.replay;
      const status = registry.status(candidate) ?? '—';
      box.querySelector('pre')!.textContent = [
        s.selected + ' · ' + workers.length + ' workers',
        ...workers.map((w) => w.role + ' ' + w.state + ' · queue ' + w.depth),
        'Training ' + (progress?.stage ?? 'idle') + ' ' + s.reason,
        'Episode ' +
          (progress?.episode ?? 0) +
          ' · ' +
          (progress?.steps ?? 0) +
          ' steps',
        'Approved / active Q1 ' + approved.slice(0, 8),
        'Candidate ' + candidate.slice(0, 8) + ' ' + status,
        'Replay ' +
          r.count +
          ' · ' +
          Math.round(r.bytes / 1024) +
          ' KiB · evicted ' +
          r.evicted,
        ...(m.enabled
          ? [
              m.fps.toFixed(1) +
                ' fps · ' +
                m.mean('frame').toFixed(1) +
                ' ms/frame',
              'Sim ' +
                m.mean('simulation').toFixed(2) +
                ' · infer ' +
                m.mean('inference').toFixed(2) +
                ' ms',
              'Train (active) ' + Math.round(m.mean('throughput')) + ' steps/s',
              'Load ' +
                m.mean('loading').toFixed(1) +
                ' · save ' +
                m.mean('write').toFixed(1) +
                ' ms',
              'Worker use ' +
                Math.round(100 * m.mean('utilization')) +
                '% · heap ' +
                (mem ? Math.round(m.mean('heap') / 1048576) + ' MiB' : 'n/a'),
            ]
          : []),
      ].join('\n');
    }
    const budget = s.allowance(performance.now());
    if (
      busy ||
      !lane ||
      !progress ||
      progress.stage !== 'running' ||
      !budget ||
      live.inference.depth ||
      live.simulation.depth
    )
      return;
    void exclusive(async () => {
      const w = lane!,
        before = progress!.steps,
        start = performance.now();
      progress = await w.run('train', {
        episodes: s.mobile ? 2 : 24,
        ms: budget,
      });
      const elapsed = performance.now() - start;
      s.charge(elapsed);
      m.add(
        'throughput',
        (1000 * (progress.steps - before)) / Math.max(1, elapsed),
      );
      if (progress.bytes > s.limits.model) {
        progress = await w.run('pause', null);
        throw Error('Model budget reached');
      }
      if (progress.episode >= nextSave || progress.stage === 'complete') {
        nextSave = progress.episode + s.limits.save;
        await persist();
      }
    });
  }, 100);
  void store
    .read('approved')
    .catch(() => store.write('approved', base))
    .catch(message);
  return () => {
    clearInterval(timer);
    document.removeEventListener('visibilitychange', visibility);
  };
}
