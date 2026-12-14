// The stored projects the app sees. The database self-test (diagnostics) writes SELFTEST-* epics into
// the real tables, sample ones too, and does not delete them: the database has no DELETE. No screen, load or freeze
// counts them (on a demo site, 2026-12-09, they hid "Load sample data" and the load answered SAMPLE_ELSEWHERE).
import type { Component } from '../core/types';
import type { StorePort } from '../ports';

/** The epics and people the database self-test writes */
export const isSelfTestEpic = (epic: string): boolean => epic.startsWith('SELFTEST-');

/** listComponents without what the self-test left behind */
export async function listAppComponents(store: StorePort, mode: Parameters<StorePort['listComponents']>[0]): Promise<Component[]> {
  return (await store.listComponents(mode)).filter((c) => !isSelfTestEpic(c.epic));
}
