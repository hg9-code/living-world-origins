import { requireWebCrypto } from '../webcrypto';
import { choices, type Table } from './policy';
import type { Settings, RLTrainer } from './trainer';

export type ModelCheckpoint = {
  modelVersion: 1;
  algorithm: 'tabular-q-v1';
  observationVersion: 1;
  actionVersion: 1;
  config: Settings;
  episode: number;
  steps: number;
  table: Table;
  validation: number[];
};
export function checkpoint(
  t: RLTrainer,
  validation: number[],
): ModelCheckpoint {
  return {
    modelVersion: 1,
    algorithm: 'tabular-q-v1',
    observationVersion: 1,
    actionVersion: 1,
    config: { ...t.config },
    episode: t.episode,
    steps: t.steps,
    table: structuredClone(t.table),
    validation: [...validation],
  };
}
async function hash(data: string) {
  const bytes = await requireWebCrypto().digest(
    'SHA-256',
    new TextEncoder().encode(data),
  );
  return Array.from(new Uint8Array(bytes), (b) =>
    b.toString(16).padStart(2, '0'),
  ).join('');
}
export async function save(model: ModelCheckpoint) {
  return JSON.stringify({ model, sha256: await hash(JSON.stringify(model)) });
}
const int = (n: number, min: number, max: number) =>
  Number.isInteger(n) && n >= min && n <= max;
export class PolicyValidator {
  static check(m: ModelCheckpoint) {
    const c = m.config;
    if (
      m.modelVersion !== 1 ||
      m.algorithm !== 'tabular-q-v1' ||
      m.observationVersion !== 1 ||
      m.actionVersion !== 1 ||
      !int(c.seed, 0, 0xffffffff) ||
      !int(c.episodes, 1, 1000000) ||
      ![c.alpha, c.gamma].every((v) => Number.isFinite(v) && v > 0 && v < 1) ||
      !int(m.episode, 1, c.episodes) ||
      !int(m.steps, m.episode, m.episode * 48) ||
      !Array.isArray(m.validation) ||
      m.validation.length !== 4 ||
      !m.validation.every((v) => Number.isFinite(v) && v >= 0 && v <= 1) ||
      !m.table ||
      Object.getPrototypeOf(m.table) !== Object.prototype ||
      !Object.keys(m.table).length
    )
      throw new Error('Incompatible checkpoint');
    for (const [k, v] of Object.entries(m.table)) {
      if (
        !/^[0-3](?:[0-3][0-2][01]|x[0-3][0-3])[01][0-3]$/.test(k) ||
        !Array.isArray(v) ||
        v.length !== choices.length ||
        !v.every((x) => Number.isFinite(x) && Math.abs(x) <= 1000)
      )
        throw new Error('Invalid Q row');
    }
  }
  static async load(text: string): Promise<ModelCheckpoint> {
    if (text.length > 1000000) throw new Error('Oversized model');
    const { model, sha256 } = JSON.parse(text);
    this.check(model);
    if ((await hash(JSON.stringify(model))) !== sha256)
      throw new Error('Corrupt model');
    return model;
  }
}
