import { describe, expect, it } from 'vitest';
import { APP_AUTHOR, DELETED, planCapture } from '../../src/app/capture';
import { ANA, LUIS, comment, issue, question, snapshot, stored, worklog } from './build';

const T0 = '2026-12-08T10:00:00.000Z';   // the app asks
const T1 = '2026-12-08T11:00:00.000Z';   // the engineer answers
const T2 = '2026-12-08T12:00:00.000Z';   // edits it
const T3 = '2026-12-08T13:00:00.000Z';   // edits it again

const answerRow = (id: number, commentId: string, at: string, text: string, supersedes: number | null = null) =>
  stored(id, { epic: 'PW-1500', issue: 'PW-1502', kind: 'answer', text, author: ANA, jiraDate: at, sourceId: `comment:${commentId}@${at}`, supersedes });

describe('planCapture: answers', () => {
  it('a human comment after a question leaves an answer row and moves the question to answered', () => {
    const s = snapshot('PW-1500', [issue('PW-1502', { comments: [comment('900', 'Tried 3 approaches.', T1)] })]);
    const plan = planCapture(s, [], [question(7, 'PW-1502', 'experimentation', T0)]);
    expect(plan.rows).toEqual([{
      epic: 'PW-1500', issue: 'PW-1502', kind: 'answer', text: 'Tried 3 approaches.', author: ANA,
      jiraDate: T1, sourceId: `comment:900@${T1}`, supersedes: null,
    }]);
    expect(plan.answered).toEqual([7]);
  });

  it('a comment older than every question, or from the app, is not an answer', () => {
    const s = snapshot('PW-1500', [issue('PW-1502', { comments: [
      comment('800', 'tried a few things, the obvious ones didn\'t help much', '2026-03-02T09:00:00.000Z'),
      comment('901', 'In PW-1502: which alternatives did you try?', T1, { byApp: true }),
    ] })]);
    const plan = planCapture(s, [], [question(7, 'PW-1502', 'experimentation', T0)]);
    expect(plan.rows).toEqual([]);
    expect(plan.answered).toEqual([]);
  });

  it('a question on another ticket does not turn the comment into an answer', () => {
    const s = snapshot('PW-1500', [issue('PW-1502', { comments: [comment('900', 'Merged.', T1)] }), issue('PW-1503')]);
    const plan = planCapture(s, [], [question(7, 'PW-1503', 'uncertainty', T0)]);
    expect(plan.rows).toEqual([]);
    expect(plan.answered).toEqual([]);
  });

  it('a new comment when every question on the ticket is already closed is not an answer', () => {
    const s = snapshot('PW-1500', [issue('PW-1502', { comments: [comment('950', 'Release is live.', T2)] })]);
    for (const outcome of ['resolved', 'insufficient', 'dropped'] as const) {
      const plan = planCapture(s, [], [question(7, 'PW-1502', 'experimentation', T0, { status: 'closed', outcome })]);
      expect(plan.rows).toEqual([]);
      expect(plan.answered).toEqual([]);
    }
  });

  it('after a closed question, it is an answer to the one still open, or to the answered one not yet evaluated', () => {
    const s = snapshot('PW-1500', [issue('PW-1502', { comments: [comment('950', 'We tried a second solver.', T2)] })]);
    const closed = question(7, 'PW-1502', 'experimentation', T0, { status: 'closed', outcome: 'insufficient' });
    const open = planCapture(s, [], [closed, question(8, 'PW-1502', 'experimentation', T1)]);
    expect(open.rows.map((r) => r.sourceId)).toEqual([`comment:950@${T2}`]);
    expect(open.answered).toEqual([8]);
    const answered = planCapture(s, [], [closed, question(8, 'PW-1502', 'experimentation', T1, { status: 'answered' })]);
    expect(answered.rows.map((r) => r.sourceId)).toEqual([`comment:950@${T2}`]);
    expect(answered.answered).toEqual([]);
  });

  it('panel_answer_then_its_event_makes_one_answer_row', () => {
    // The panel answer already left its row; the comment arrives later with the date in another format
    const s = snapshot('PW-1500', [issue('PW-1502', { comments: [comment('900', 'Tried 3 approaches.\n', '2026-12-08T08:00:00.000-0300')] })]);
    const plan = planCapture(s, [answerRow(1, '900', T1, 'Tried 3 approaches.')], [question(7, 'PW-1502', 'experimentation', T0, { status: 'answered' })]);
    expect(plan.rows).toEqual([]);
  });

  it('edited_answer_appends_superseding_row_and_keeps_old_one', () => {
    const s = snapshot('PW-1500', [issue('PW-1502', { comments: [
      comment('900', 'Tried 3 approaches, the third won.', T1, { updated: T2, updateAuthor: LUIS }),
    ] })]);
    const plan = planCapture(s, [answerRow(1, '900', T1, 'Tried 3 approaches.')], [question(7, 'PW-1502', 'experimentation', T0, { status: 'closed', outcome: 'insufficient' })]);
    expect(plan.rows).toEqual([{
      epic: 'PW-1500', issue: 'PW-1502', kind: 'answer', text: 'Tried 3 approaches, the third won.', author: LUIS,
      jiraDate: T2, sourceId: `comment:900@${T2}`, supersedes: 1,
    }]);
  });

  it('edit_back_to_original_text_appends_a_new_revision', () => {
    const s = snapshot('PW-1500', [issue('PW-1502', { comments: [comment('900', 'Tried 3 approaches.', T1, { updated: T3, updateAuthor: ANA })] })]);
    const rows = [answerRow(1, '900', T1, 'Tried 3 approaches.'), answerRow(2, '900', T2, 'Tried 2 approaches.', 1)];
    const plan = planCapture(s, rows, [question(7, 'PW-1502', 'experimentation', T0, { status: 'answered' })]);
    expect(plan.rows).toHaveLength(1);
    expect(plan.rows[0]).toMatchObject({ text: 'Tried 3 approaches.', sourceId: `comment:900@${T3}`, supersedes: 2 });
  });

  it('an edit already stored is not repeated', () => {
    const s = snapshot('PW-1500', [issue('PW-1502', { comments: [comment('900', 'Tried 2 approaches.', T1, { updated: T2, updateAuthor: ANA })] })]);
    const rows = [answerRow(1, '900', T1, 'Tried 3 approaches.'), answerRow(2, '900', T2, 'Tried 2 approaches.', 1)];
    expect(planCapture(s, rows, []).rows).toEqual([]);
  });

  it('deleted_answer_appends_deleted_row', () => {
    const s = snapshot('PW-1500', [issue('PW-1502', { comments: [] })]);
    const plan = planCapture(s, [answerRow(1, '900', T1, 'Tried 3 approaches.')], []);
    expect(plan.rows).toEqual([{
      epic: 'PW-1500', issue: 'PW-1502', kind: 'answer', text: DELETED, author: APP_AUTHOR,
      jiraDate: null, sourceId: 'comment:900@deleted', supersedes: 1,
    }]);
    // Once the deletion is recorded, it is not recorded again
    const again = planCapture(s, [answerRow(1, '900', T1, 'Tried 3 approaches.'), stored(2, plan.rows[0]!)], []);
    expect(again.rows).toEqual([]);
  });

  it('issue_moved_out_of_epic_is_not_a_deletion', () => {
    const s = snapshot('PW-1500', [issue('PW-1503')]);
    expect(planCapture(s, [answerRow(1, '900', T1, 'Tried 3 approaches.')], []).rows).toEqual([]);
  });
});

describe('planCapture: hours', () => {
  it('with the hours read, replaces all of the epic\'s hours and leaves one row per new worklog', () => {
    const s = snapshot('PW-1500', [
      issue('PW-1502', { worklogs: [worklog('w1', '2026-03-02T09:00:00.000Z', 2.5)] }),
      issue('PW-1503', { worklogs: [worklog('w2', '2026-03-03T09:00:00.000Z', 1, LUIS)] }),
    ]);
    const plan = planCapture(s, [], []);
    expect(plan.hours).toEqual([
      { epic: 'PW-1500', issue: 'PW-1502', worklogId: 'w1', person: ANA, started: '2026-03-02T09:00:00.000Z', seconds: 9000 },
      { epic: 'PW-1500', issue: 'PW-1503', worklogId: 'w2', person: LUIS, started: '2026-03-03T09:00:00.000Z', seconds: 3600 },
    ]);
    expect(plan.rows.map((r) => [r.kind, r.issue, r.author, r.jiraDate, r.sourceId, r.supersedes])).toEqual([
      ['hours', 'PW-1502', ANA, '2026-03-02T09:00:00.000Z', 'worklog:w1@2026-03-02T09:00:00.000Z', null],
      ['hours', 'PW-1503', LUIS, '2026-03-03T09:00:00.000Z', 'worklog:w2@2026-03-03T09:00:00.000Z', null],
    ]);
    expect(plan.rows[0]!.text).toContain('2.5 h');
  });

  it('review 8: an edited worklog leaves worklog:<id>@<updated> pointing to the previous row; without an edit, none', () => {
    const started = '2026-03-02T09:00:00.000Z';
    const s1 = snapshot('PW-1500', [issue('PW-1502', { worklogs: [worklog('w1', started, 2.5)] })]);
    const first = planCapture(s1, [], []).rows;
    expect(first.map((r) => r.sourceId)).toEqual([`worklog:w1@${started}`]);
    const old = [stored(1, first[0]!)];
    expect(planCapture(s1, old, []).rows).toEqual([]);
    const edited = '2026-03-05T10:00:00.000Z';
    const s2 = snapshot('PW-1500', [issue('PW-1502', { worklogs: [worklog('w1', started, 3, ANA, edited)] })]);
    expect(planCapture(s2, old, []).rows).toEqual([expect.objectContaining({ kind: 'hours', sourceId: `worklog:w1@${edited}`, supersedes: 1, jiraDate: started })]);
  });

  it('unreadable_hours_keep_stored_hours', () => {
    const s = snapshot('PW-1500', [issue('PW-1502')], { hoursRead: false });
    const plan = planCapture(s, [], []);
    expect(plan.hours).toBeNull();
    expect(plan.rows).toEqual([]);
  });
});
