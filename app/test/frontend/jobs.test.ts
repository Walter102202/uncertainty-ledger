import { describe, expect, it } from 'vitest';
import { SEED_JOBS } from '../../src/frontend/fixtures/views';
import { JOB_POLL_FOR_MS, JOB_POLL_MS, projectChoices, seedStatus } from '../../src/frontend/shared/jobs';

describe('seedStatus', () => {
  it('shows the progress the server writes', () => {
    expect(seedStatus(SEED_JOBS[0]!)).toEqual({ text: 'Starting…', busy: true, done: false, retry: false });
    expect(seedStatus(SEED_JOBS[1]!)).toEqual({ text: 'Creating tickets (7 of 19)', busy: true, done: false, retry: false });
    expect(seedStatus(SEED_JOBS[2]!)).toEqual({ text: 'Evaluating (1 of 3)', busy: true, done: false, retry: false });
  });

  it('is done only when the server says Ready', () => {
    expect(seedStatus(SEED_JOBS[3]!)).toEqual({ text: 'Ready', busy: false, done: true, retry: false });
  });

  it('offers to try again when the load failed', () => {
    expect(seedStatus(SEED_JOBS[4]!)).toEqual({ text: 'Evaluation failed for 1 epic. Try again.', busy: false, done: false, retry: true });
  });

  it('offers to try again when a finished load reports a failed evaluation', () => {
    const j = { ...SEED_JOBS[3]!, progress: 'Evaluation failed for 1 epic. Try again.' };
    expect(seedStatus(j)).toMatchObject({ busy: false, done: false, retry: true });
  });
});

describe('job polling', () => {
  it('asks every 2 seconds for 2 minutes while the job runs (the loop is pollWhile, in poll.test.ts)', () => {
    expect(JOB_POLL_MS).toBe(2000);
    expect(JOB_POLL_FOR_MS).toBe(120_000);
  });
});

describe('projectChoices', () => {
  it('lists projects and marks the ones without the Epic work type', () => {
    expect(projectChoices([{ key: 'PW', name: 'Parcelwise sample', hasEpicType: true }, { key: 'SD', name: 'Service desk', hasEpicType: false }]))
      .toEqual([{ label: 'Parcelwise sample (PW)', value: 'PW' }, { label: 'Service desk (SD): no Epic work type', value: 'SD' }]);
  });
});
