import { appendFileSync, mkdirSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

/** Writes status codes and the user-requested normalized provider failure message locally. */
export function createDiagnostics(path = join(homedir(), '.dsh', 'next-input-diagnostics.log')) {
  return (code: string) => {
    try {
      mkdirSync(join(path, '..'), { recursive: true });
      let size = 0;
      try { size = statSync(path).size; } catch { /* new file */ }
      if (size >= 128 * 1024) writeFileSync(path, '', { mode: 0o600 });
      appendFileSync(path, `${new Date().toISOString()} ${code}\n`, { mode: 0o600 });
    } catch {
      // Diagnostics must not disrupt the conversation or plugin lifecycle.
    }
  };
}
