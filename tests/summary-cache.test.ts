import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createSummaryCacheStore } from '../src/summary-cache.js';

const payload = {
  route: 'f'.repeat(64),
  checkpoint: 'a'.repeat(64),
  covered: ['0'.repeat(64), '1'.repeat(64)],
  summary: 'Earlier constraints and decisions.',
};
function temporaryRoot(): string {
  return mkdtempSync(join(tmpdir(), 'next-input-summary-cache-'));
}

test('a saved entry round-trips between store instances and clear removes it', () => {
  const root = temporaryRoot();
  try {
    createSummaryCacheStore(root).save('session-1', payload);
    const loaded = createSummaryCacheStore(root).load('session-1');
    assert.equal(loaded?.summary, payload.summary);
    assert.deepEqual(loaded?.covered, payload.covered);
    assert.equal(typeof loaded?.updatedAt, 'number');
    assert.equal(createSummaryCacheStore(root).load('session-2'), undefined);
    createSummaryCacheStore(root).clear('session-1');
    assert.equal(createSummaryCacheStore(root).load('session-1'), undefined);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('corrupt, mistyped, and version-mismatched files are ignored instead of throwing', () => {
  const root = temporaryRoot();
  try {
    const store = createSummaryCacheStore(root);
    store.save('session-1', payload);
    const [name] = readdirSync(root);
    const path = join(root, name);

    writeFileSync(path, '{not json');
    assert.equal(store.load('session-1'), undefined);

    writeFileSync(path, JSON.stringify({ version: 99, entry: { ...payload, updatedAt: Date.now() } }));
    assert.equal(store.load('session-1'), undefined);

    writeFileSync(path, JSON.stringify({ version: 1, entry: { ...payload, covered: [1, 2], updatedAt: Date.now() } }));
    assert.equal(store.load('session-1'), undefined);

    writeFileSync(path, JSON.stringify({ version: 1, entry: { ...payload, summary: 42, updatedAt: Date.now() } }));
    assert.equal(store.load('session-1'), undefined);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('expired entries are not reused', () => {
  const root = temporaryRoot();
  try {
    const store = createSummaryCacheStore(root);
    store.save('session-1', payload);
    const [name] = readdirSync(root);
    const path = join(root, name);
    const parsed = JSON.parse(readFileSync(path, 'utf8')) as { version: number; entry: { updatedAt: number } };
    parsed.entry.updatedAt = Date.now() - 30 * 24 * 60 * 60 * 1_000;
    writeFileSync(path, JSON.stringify(parsed));
    assert.equal(store.load('session-1'), undefined);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('oversized prefixes are not persisted', () => {
  const root = temporaryRoot();
  try {
    const store = createSummaryCacheStore(root);
    store.save('session-1', { ...payload, covered: Array.from({ length: 4_097 }, (_, index) => String(index)) });
    assert.equal(store.load('session-1'), undefined);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
