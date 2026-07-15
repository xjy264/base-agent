import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import {
  readHostArtifactFile,
  writeHostArtifactFiles,
} from './host-artifact-store';

describe('host artifact symlink containment', () => {
  it('rejects reads and writes through a symlink below the artifact root', () => {
    const dir = mkdtempSync(join(tmpdir(), 'base-agent-artifact-symlink-'));
    const rootDir = join(dir, 'root');
    const outside = join(dir, 'outside');
    mkdirSync(rootDir, { recursive: true });
    mkdirSync(join(outside, 'same-call'), { recursive: true });
    writeFileSync(join(outside, 'same-call', 'secret.txt'), 'secret');
    symlinkSync(outside, join(rootDir, 'same-session'));

    try {
      expect(() =>
        writeHostArtifactFiles({
          rootDir,
          sessionId: 'same-session',
          callId: 'same-call',
          files: [
            { path: 'written.txt', mediaType: 'text/plain', content: 'bad' },
          ],
        }),
      ).toThrow(/symbolic link/u);
      expect(
        readHostArtifactFile({
          rootDir,
          sessionId: 'same-session',
          callId: 'same-call',
          filePath: 'secret.txt',
        }),
      ).toBeUndefined();
      expect(existsSync(join(outside, 'same-call', 'written.txt'))).toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
