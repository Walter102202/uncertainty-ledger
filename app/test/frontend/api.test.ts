import { describe, expect, it } from 'vitest';
import { makeApi } from '../../src/frontend/shared/api';
import { errorText, hasCode } from '../../src/frontend/shared/errors';

function recorder() {
  const calls: [string, unknown][] = [];
  const api = makeApi(async (name, payload) => { calls.push([name, payload]); return null; });
  return { api, calls };
}

describe('makeApi: resolver names and arguments', () => {
  it('calls each resolver by its name with its exact arguments', async () => {
    const { api, calls } = recorder();
    await api.getPanelView({ issueKey: 'PW-1502' });
    await api.saveAnswer({ issueKey: 'PW-1502', text: 'Tried 3', opId: 'op-1' });
    await api.evaluateNow({ issueKey: 'PW-1502' });
    await api.loadLinkedEvidence({ issueKey: 'PW-1502' });
    await api.getLedgerView({ mode: 'sample' });
    await api.confirmComponent({ epic: 'PW-1500', inputHash: 'h1', name: 'Planner', type49d: 'All Others', software49e: 'Non-IUS' });
    await api.withdrawComponent({ epic: 'PW-1420', reason: 'Vendor SDK used as documented' });
    await api.getSectionGView({ mode: 'sample', fiscalYear: 2026 });
    await api.getBreakdown({ epic: 'PW-1500', fiscalYear: 2026 });
    await api.refreshHours({ mode: 'sample', fiscalYear: 2026 });
    await api.freezeYear({ mode: 'sample', fiscalYear: 2026, freezeSha: 'abc' });
    await api.exportCsv({ mode: 'sample', fiscalYear: 2026 });
    await api.listProjects();
    await api.startSeed({ projectKey: 'PW' });
    await api.getJob({ jobId: 7 });
    await api.getAdminView();
    await api.saveSettings({ fiscalYear: 2026 });
    await api.saveRates([{ person: 'acc-1', name: 'Ana', hourlyCostCents: 10000, rateClass: 'research' }]);
    expect(calls).toEqual([
      ['getPanelView', { issueKey: 'PW-1502' }],
      ['saveAnswer', { issueKey: 'PW-1502', text: 'Tried 3', opId: 'op-1' }],
      ['evaluateNow', { issueKey: 'PW-1502' }],
      ['loadLinkedEvidence', { issueKey: 'PW-1502' }],
      ['getLedgerView', { mode: 'sample' }],
      ['confirmComponent', { epic: 'PW-1500', inputHash: 'h1', name: 'Planner', type49d: 'All Others', software49e: 'Non-IUS' }],
      ['withdrawComponent', { epic: 'PW-1420', reason: 'Vendor SDK used as documented' }],
      ['getSectionGView', { mode: 'sample', fiscalYear: 2026 }],
      ['getBreakdown', { epic: 'PW-1500', fiscalYear: 2026 }],
      ['refreshHours', { mode: 'sample', fiscalYear: 2026 }],
      ['freezeYear', { mode: 'sample', fiscalYear: 2026, freezeSha: 'abc' }],
      ['exportCsv', { mode: 'sample', fiscalYear: 2026 }],
      ['listProjects', {}],
      ['startSeed', { projectKey: 'PW' }],
      ['getJob', { jobId: 7 }],
      ['getAdminView', {}],
      ['saveSettings', { fiscalYear: 2026 }],
      ['saveRates', [{ person: 'acc-1', name: 'Ana', hourlyCostCents: 10000, rateClass: 'research' }]],
    ]);
  });

  it('calls the diagnostics resolvers by name', async () => {
    const { api, calls } = recorder();
    await api.getDiagnostics();
    await api.startRegression({ model: 'claude-sonnet-5-5', runs: 3, prompt: 'v2', suite: 'frozen' });
    await api.getRegression({ jobId: 12 });
    await api.storeSelfTest();
    expect(calls).toEqual([
      ['getDiagnostics', {}],
      ['startRegression', { model: 'claude-sonnet-5-5', runs: 3, prompt: 'v2', suite: 'frozen' }],
      ['getRegression', { jobId: 12 }],
      ['storeSelfTest', {}],
    ]);
  });

  it('sends an empty object when the page asks for the default mode and year', async () => {
    const { api, calls } = recorder();
    await api.getLedgerView({});
    await api.getSectionGView({});
    expect(calls).toEqual([['getLedgerView', {}], ['getSectionGView', {}]]);
  });
});

describe('errorText', () => {
  it('turns the error codes of the server into the fixed texts', () => {
    expect(errorText(new Error('There was an error invoking the function - STALE'))).toBe('This project changed. Review it again.');
    expect(errorText(new Error('TABLE_CHANGED'))).toBe('The table changed. Review it again.');
    expect(errorText(new Error('NO_EPIC_TYPE'))).toBe('Pick a Jira software project: sample data needs the Epic work type.');
    expect(errorText(new Error('FORBIDDEN'))).toBe('You don\'t have permission to do this.');
    expect(errorText(new Error('NOT_CONFIRMABLE'))).toBe('Only a project with proof on file can be confirmed.');
  });

  it('has a text for each code of Save answer', () => {
    expect(errorText(new Error('IN_PROGRESS'))).toBe('Your answer is still being saved. Try again in a moment.');
    expect(errorText(new Error('OP_REUSED'))).toBe('Your answer changed while it was being saved. Save it again.');
    expect(errorText(new Error('NOT_QUEUED'))).toBe("Your answer is saved, but the check didn't start. Try again.");
    expect(errorText(new Error('NO_OPEN_QUESTION'))).toBe('There is no open question on this ticket.');
    expect(errorText(new Error('CANNOT_COMMENT'))).toBe("You don't have permission to comment on this ticket.");
    expect(errorText(new Error('BAD_TEXT'))).toBe('Write an answer of 1 to 5000 characters.');
    expect(errorText(new Error('NOT_FOUND'))).toBe('This ticket was not found, or you cannot see it.');
  });

  it('has a text for the server codes of access.ts and the resolver edge', () => {
    expect(errorText(new Error('BUSY: Evaluation running. Try again.'))).toBe('Evaluation running. Try again.');
    expect(errorText(new Error('HOURS_RUNNING'))).toBe('Hours are still being read. Try again in a moment.');
    expect(errorText(new Error('SETTING_UP: Setting up. Try again in a minute.'))).toBe('Setting up. Try again in a minute.');
    expect(errorText(new Error('INTERNAL: Something went wrong. Try again.'))).toBe('Something went wrong. Try again.');
  });

  it('shows the server text of BAD_INPUT and SAMPLE_ELSEWHERE, which says what to fix', () => {
    expect(errorText(new Error('There was an error invoking the function - BAD_INPUT: Say why, in up to 500 characters.')))
      .toBe('Say why, in up to 500 characters.');
    expect(errorText(new Error('BAD_INPUT: Reload the page and try again.'))).toBe('Reload the page and try again.');
    expect(errorText(new Error('BAD_INPUT'))).toBe('Reload the page and try again.');
    expect(errorText(new Error('SAMPLE_ELSEWHERE: Sample data is already loaded in PW.'))).toBe('Sample data is already loaded in PW.');
    expect(errorText(new Error('SAMPLE_ELSEWHERE'))).toBe('Sample data is already loaded in another project.');
  });

  it('finds a code in the message', () => {
    expect(hasCode(new Error('There was an error invoking the function - IN_PROGRESS: still saving'), 'IN_PROGRESS')).toBe(true);
    expect(hasCode(new Error('NOT_QUEUED_YET'), 'NOT_QUEUED')).toBe(false);
    expect(hasCode('IN_PROGRESS', 'IN_PROGRESS')).toBe(false);
  });

  it('does not show raw errors to the person', () => {
    expect(errorText(new Error('TypeError: x is undefined'))).toBe('Something went wrong. Try again.');
    expect(errorText('boom')).toBe('Something went wrong. Try again.');
    expect(errorText(undefined)).toBe('Something went wrong. Try again.');
  });
});
