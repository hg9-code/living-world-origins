import { expect, test } from 'vitest';
import { decodeCandidate } from '../src/p2p/train';

test('accept bounded candidate metadata and reject non-string hashes before rendering', () => {
  const sample = {
    hash: 'c'.repeat(64),
    steps: 40,
    elapsedMs: 1500,
    bytes: 800,
    review: { passed: false },
  };
  expect(decodeCandidate(JSON.stringify(sample), 32).hash).toBe(sample.hash);
  for (const invalid of [
    { hash: 42 },
    { steps: 9999 },
    { review: null },
    { bytes: 600_000 },
    { elapsedMs: -1 },
  ])
    expect(() =>
      decodeCandidate(JSON.stringify({ ...sample, ...invalid }), 32),
    ).toThrow('Invalid training result');
});
