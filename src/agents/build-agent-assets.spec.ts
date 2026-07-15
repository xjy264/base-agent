import {
  existsSync,
  mkdtempSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const requireModule = createRequire(__filename);

describe('agent build output', () => {
  it('compiles agent TypeScript and copies Agent and Skill documents', () => {
    const sourceRoot = mkdtempSync(join(tmpdir(), 'base-agent-source-'));
    const outputRoot = mkdtempSync(join(tmpdir(), 'base-agent-output-'));
    const toolRoot = join(sourceRoot, 'starter', 'tools', 'sample');
    const skillRoot = join(sourceRoot, 'starter', 'skills', 'sample');
    mkdirSync(toolRoot, { recursive: true });
    mkdirSync(skillRoot, { recursive: true });
    writeFileSync(
      join(toolRoot, 'index.ts'),
      'const value: number = 1; export default value;\n',
    );
    writeFileSync(join(sourceRoot, 'starter', 'AGENT.md'), 'agent');
    writeFileSync(join(skillRoot, 'SKILL.md'), 'skill');

    const loaded = requireModule(
      join(process.cwd(), 'scripts', 'build-agent-assets.cjs'),
    ) as { buildAgentAssets(source: string, output: string): void };
    loaded.buildAgentAssets(sourceRoot, outputRoot);

    expect(existsSync(join(outputRoot, 'starter', 'AGENT.md'))).toBe(true);
    expect(
      existsSync(join(outputRoot, 'starter', 'skills', 'sample', 'SKILL.md')),
    ).toBe(true);
    expect(
      existsSync(join(outputRoot, 'starter', 'tools', 'sample', 'index.ts')),
    ).toBe(false);
    expect(
      readFileSync(
        join(outputRoot, 'starter', 'tools', 'sample', 'index.js'),
        'utf8',
      ),
    ).toContain('exports.default');
  });
});
