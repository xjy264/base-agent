import { TurnDiffTracker } from './turn-diff-tracker';

describe('TurnDiffTracker', () => {
  it('records an add when writing a new file', () => {
    const tracker = new TurnDiffTracker();
    tracker.recordWrite({
      path: 'notes/board.txt',
      previousContent: null,
      newContent: 'hello\n',
    });

    const changes = tracker.getChanges();
    expect(changes).toHaveLength(1);
    expect(changes[0]).toMatchObject({
      path: 'notes/board.txt',
      kind: 'add',
    });
    expect(changes[0]?.diff).toMatch(/\+\+\+ b\/notes\/board\.txt/u);
    expect(tracker.getUnifiedDiff()).toContain('+++ b/notes/board.txt');
  });

  it('records an update when overwriting an existing file', () => {
    const tracker = new TurnDiffTracker();
    tracker.recordWrite({
      path: 'notes/board.txt',
      previousContent: 'old\n',
      newContent: 'new\n',
    });

    const changes = tracker.getChanges();
    expect(changes).toHaveLength(1);
    expect(changes[0]).toMatchObject({
      path: 'notes/board.txt',
      kind: 'update',
    });
    expect(changes[0]?.diff).toContain('-old');
    expect(changes[0]?.diff).toContain('+new');
  });

  it('aggregates multiple writes into one turn-level unified diff', () => {
    const tracker = new TurnDiffTracker();
    tracker.recordWrite({
      path: 'a.txt',
      previousContent: null,
      newContent: 'a\n',
    });
    tracker.recordWrite({
      path: 'b.txt',
      previousContent: 'b-old\n',
      newContent: 'b-new\n',
    });

    const unified = tracker.getUnifiedDiff();
    expect(unified).toContain('a.txt');
    expect(unified).toContain('b.txt');
  });

  it('builds a revert plan that restores baselines', () => {
    const tracker = new TurnDiffTracker();
    tracker.recordWrite({
      path: 'new.txt',
      previousContent: null,
      newContent: 'created\n',
    });
    tracker.recordWrite({
      path: 'existing.txt',
      previousContent: 'before\n',
      newContent: 'after\n',
    });

    expect(tracker.getRevertPlan()).toEqual([
      { path: 'existing.txt', content: 'before\n' },
      { path: 'new.txt', content: null },
    ]);
  });
});
