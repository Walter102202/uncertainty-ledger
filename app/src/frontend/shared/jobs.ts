// Background jobs (loading the sample data, re-reading hours): how they are read and how often they are polled.
import type { Job } from '../../core/types';
import type { ProjectOption } from './api';

export const JOB_POLL_MS = 2000;
export const JOB_POLL_FOR_MS = 2 * 60 * 1000;

const FAILED_EVAL = /^Evaluation failed/;

export function seedStatus(j: Job): { text: string; busy: boolean; done: boolean; retry: boolean } {
  const text = j.progress || (j.status === 'failed' ? (j.error ?? 'Loading failed. Try again.') : 'Starting…');
  if (j.status === 'failed' || FAILED_EVAL.test(j.progress)) return { text, busy: false, done: false, retry: true };
  if (j.status === 'done') return { text, busy: false, done: true, retry: false };
  return { text, busy: true, done: false, retry: false };
}

export function projectChoices(projects: ProjectOption[]): { label: string; value: string }[] {
  return projects.map((p) => ({ label: `${p.name} (${p.key})${p.hasEpicType ? '' : ': no Epic work type'}`, value: p.key }));
}
