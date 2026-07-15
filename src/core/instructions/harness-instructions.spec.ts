import { getHarnessInstructions } from './harness-instructions';

describe('harness instructions', () => {
  it('includes codex-style preamble, review, and final-answer guidance', () => {
    const harness = getHarnessInstructions();

    expect(harness.text).toContain('## Responsiveness');
    expect(harness.text).toContain('## Special user requests');
    expect(harness.text).toContain('review');
    expect(harness.text).toContain('## Personality');
    expect(harness.text).toContain('## Presenting your work');
    expect(harness.text).toContain('Relax length');
    expect(harness.text).toContain('## Final answer structure');
    expect(harness.text).not.toContain('no more than 10 lines');
    expect(harness.text).toContain('clickable markdown link');
    expect(harness.text).toContain('```mermaid');
    expect(harness.text).toContain('flowchart TD');
    expect(harness.text).toContain(
      'Reasoning summaries, thinking headers, and preambles are user-visible',
    );
    expect(harness.text).toContain('Write them in Chinese by default');
    expect(harness.text).toContain('**规划默认规格**');
  });
});
