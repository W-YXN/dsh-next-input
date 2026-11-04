import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createDiagnostics } from '../src/diagnostics.js';

test('diagnostics write fixed events and bound the retained log', () => {
  const dir = mkdtempSync(join(tmpdir(), 'next-input-test-'));
  try {
    const path = join(dir, 'nested', 'diagnostics.log');
    const log = createDiagnostics(path);
    log('host-loaded');
    assert.match(readFileSync(path, 'utf8'), /^\d{4}-.* host-loaded\n$/u);
    writeFileSync(path, 'x'.repeat(128 * 1024));
    log('host-success');
    const text = readFileSync(path, 'utf8');
    assert.ok(text.length < 200);
    assert.match(text, / host-success\n$/u);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
