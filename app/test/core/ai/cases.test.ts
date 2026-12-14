import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { APP_PERSON, caseToSnapshot, CASE_UNKNOWN } from '../../../src/core/ai/cases';
import type { FrozenCase } from '../../../src/core/types';

const load = (id: string) =>
  JSON.parse(readFileSync(join(__dirname, '..', '..', '..', 'src', 'regression', 'cases', `${id}.json`), 'utf8')) as FrozenCase;

describe('caseToSnapshot', () => {
  it('case 08 gives 5 tickets, 192 hours and 2 versions', () => {
    const s = caseToSnapshot(load('caso-08'));
    expect(s.issues).toHaveLength(5);
    const seconds = s.issues.flatMap((i) => i.worklogs).reduce((a, w) => a + w.seconds, 0);
    expect(seconds / 3600).toBe(192);
    expect(s.releases).toHaveLength(2);
    expect(s.isSample).toBe(false);
    expect(s.hoursRead).toBe(true);
  });

  it('each ticket has a single worklog, by an unknown author and with the resolution date', () => {
    const s = caseToSnapshot(load('caso-08'));
    for (const i of s.issues) {
      expect(i.worklogs).toHaveLength(1);
      expect(i.worklogs[0]!.author.key).toBe(CASE_UNKNOWN);
      expect(i.worklogs[0]!.started).toBe(i.resolved ?? i.created);
    }
  });

  it('comments have id <key>#<n>, the case author, and are not by the app', () => {
    const s = caseToSnapshot(load('caso-08'));
    const first = s.issues.find((i) => i.comments.length > 0)!;
    expect(first.comments[0]!.id).toBe(`${first.key}#1`);
    expect(first.comments[0]!.author).toEqual({ key: CASE_UNKNOWN, name: expect.any(String) });
    expect(first.comments.every((c) => c.byApp === false && c.updated === null)).toBe(true);
  });

  it('the 10 cases convert without error and their project comes from the epic key', () => {
    for (let n = 1; n <= 10; n++) {
      const s = caseToSnapshot(load(`caso-${String(n).padStart(2, '0')}`));
      expect(s.epic.key.startsWith(`${s.projectKey}-`)).toBe(true);
      expect(s.issues.length).toBeGreaterThanOrEqual(3);
    }
  });
});

describe('comments by the app itself in a case', () => {
  it('by_app: true becomes byApp and is attributed to the app', () => {
    const c = load('caso-08');
    const raw = JSON.parse(JSON.stringify(c)) as { issues: { comments?: { by_app?: boolean }[] }[] };
    const target = raw.issues.find((i) => (i.comments ?? []).length > 0)!;
    target.comments![0]!.by_app = true;
    const s = caseToSnapshot(raw as unknown as FrozenCase);
    const comment = s.issues.flatMap((i) => i.comments).find((m) => m.byApp)!;
    expect(comment).toBeDefined();
    expect(comment.author).toEqual({ key: APP_PERSON.key, name: APP_PERSON.name });
    expect(s.issues.flatMap((i) => i.comments).filter((m) => m.byApp)).toHaveLength(1);
  });
});
