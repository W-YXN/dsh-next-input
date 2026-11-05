/**
 * Persisted rolling-summary cache.
 *
 * The in-memory preparer cache already keeps long sessions incremental, but it is
 * recreated whenever the plugin reloads or the host restarts, so the first
 * suggestion of a long session would re-summarize the whole visible history and
 * can outlive a short request timeout. This store keeps the validated summary
 * prefix per session on disk so that first post-restart preparation can resume.
 *
 * Only derived summary text is stored (never raw messages, tool output, or
 * reasoning), every entry is re-validated against the current history
 * fingerprints before it is reused, entries have a bounded size and count, and
 * expired files are pruned. Every filesystem failure is swallowed: the cache is
 * an optimization, never a reason to fail a suggestion.
 */
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, readdirSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

/** One session's validated rolling-summary prefix. */
export interface SummaryCacheEntry {
  readonly route: string;
  readonly checkpoint: string;
  readonly covered: readonly string[];
  readonly summary: string | null;
  readonly updatedAt: number;
}

export type SummaryCachePayload = Omit<SummaryCacheEntry, 'updatedAt'>;

export interface SummaryCacheStore {
  load(sessionId: string): SummaryCacheEntry | undefined;
  save(sessionId: string, entry: SummaryCachePayload): void;
  clear(sessionId: string): void;
}

const VERSION = 1;
const MAX_COVERED = 4_096;
const MAX_SUMMARY_CHARS = 32_768;
const MAX_BYTES = 512 * 1024;
const MAX_AGE_MS = 14 * 24 * 60 * 60 * 1_000;
const MAX_FILES = 32;
const FILE_NAME = /^[0-9a-f]{32}\.json$/u;

/** Hash the session id so no caller-controlled text reaches the path segment. */
function fileName(sessionId: string): string {
  return `${createHash('sha256').update(sessionId).digest('hex').slice(0, 32)}.json`;
}

function isEntry(value: unknown): value is SummaryCacheEntry {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const record = value as Record<string, unknown>;
  if (typeof record.route !== 'string' || typeof record.checkpoint !== 'string') return false;
  if (record.summary !== null
    && (typeof record.summary !== 'string' || record.summary.length > MAX_SUMMARY_CHARS)) return false;
  const covered = record.covered;
  if (!Array.isArray(covered) || covered.length > MAX_COVERED) return false;
  if (!covered.every((item: unknown) => typeof item === 'string')) return false;
  return typeof record.updatedAt === 'number' && Number.isFinite(record.updatedAt);
}

export function createSummaryCacheStore(
  root = join(homedir(), '.dsh', 'next-input-cache'),
): SummaryCacheStore {
  let created = false;
  const ready = (): boolean => {
    if (created) return true;
    try {
      mkdirSync(root, { recursive: true, mode: 0o700 });
      created = true;
    } catch {
      // A read-only or otherwise unavailable home directory disables persistence.
    }
    return created;
  };
  const remove = (path: string): void => {
    try { unlinkSync(path); } catch { /* raced or already gone */ }
  };
  const prune = (): void => {
    try {
      const now = Date.now();
      const files: Array<{ path: string; time: number }> = [];
      for (const name of readdirSync(root)) {
        if (!FILE_NAME.test(name)) continue;
        const path = join(root, name);
        try { files.push({ path, time: statSync(path).mtimeMs }); } catch { /* raced */ }
      }
      const expired = files.filter(file => now - file.time > MAX_AGE_MS);
      for (const file of expired) remove(file.path);
      const live = files.filter(file => now - file.time <= MAX_AGE_MS)
        .sort((left, right) => left.time - right.time);
      for (let index = 0; index < live.length - MAX_FILES; index++) remove(live[index].path);
    } catch {
      // Pruning is best effort; a leftover file only costs disk space.
    }
  };
  return {
    load(sessionId) {
      try {
        const path = join(root, fileName(sessionId));
        if (statSync(path).size > MAX_BYTES) return undefined;
        const parsed = JSON.parse(readFileSync(path, 'utf8')) as { version?: unknown; entry?: unknown };
        if (parsed.version !== VERSION || !isEntry(parsed.entry)) return undefined;
        if (Date.now() - parsed.entry.updatedAt > MAX_AGE_MS) return undefined;
        return parsed.entry;
      } catch {
        return undefined;
      }
    },
    save(sessionId, entry) {
      try {
        if (!ready() || entry.covered.length > MAX_COVERED) return;
        if (entry.summary !== null && entry.summary.length > MAX_SUMMARY_CHARS) return;
        const payload = JSON.stringify({ version: VERSION, entry: { ...entry, updatedAt: Date.now() } });
        if (payload.length > MAX_BYTES) return;
        const path = join(root, fileName(sessionId));
        const temporary = `${path}.${process.pid}.tmp`;
        writeFileSync(temporary, payload, { mode: 0o600 });
        renameSync(temporary, path);
        prune();
      } catch {
        // Persistence is an optimization; in-memory caching still applies.
      }
    },
    clear(sessionId) {
      remove(join(root, fileName(sessionId)));
    },
  };
}
