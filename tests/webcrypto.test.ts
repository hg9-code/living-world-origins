import { afterEach, expect, test, vi } from 'vitest';
import { requireWebCrypto } from '../src/webcrypto';
import { WorkerPool } from '../src/workers/pool';
import { browserWorker } from '../src/workers/browser';
import { digest } from '../src/peer/fields';
import { PolicyValidator } from '../src/rl/checkpoint';
import { readFileSync } from 'node:fs';

afterEach(() => vi.unstubAllGlobals());

test('insecure pages reject before allocating a browser worker', () => {
  vi.stubGlobal('isSecureContext', false);
  const spawn = vi.fn();
  vi.stubGlobal('Worker', spawn);
  const pool = new WorkerPool(browserWorker, 2);
  expect(() => pool.create('inference')).toThrow(/HTTPS.*localhost/);
  expect(spawn).not.toHaveBeenCalled();
  expect(pool.list()).toHaveLength(0);
});

test('missing digest blocks model and peer validation with actionable errors', async () => {
  vi.stubGlobal('isSecureContext', true);
  vi.stubGlobal('crypto', {});
  expect(requireWebCrypto).toThrow(/crypto.subtle.digest/);
  await expect(
    PolicyValidator.load(readFileSync('public/models/q1.json', 'utf8')),
  ).rejects.toThrow(/Web Crypto/);
  await expect(digest('abc')).rejects.toThrow(/SHA-256/);
});

test('secure SHA-256 retains the standard test vector', async () => {
  vi.stubGlobal('isSecureContext', true);
  expect(await digest('abc')).toEqual(
    'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
  );
});
