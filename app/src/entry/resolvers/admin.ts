// Resolvers of the admin page (jira:adminPage): settings and rates.
// Jira admins only: getAdminView, saveSettings and saveRates check it (requireAdmin).
// Diagnostics live on the same page and are in diag.ts.
import type { Rate, Settings } from '../../core/types';
import { getAdminView, saveRates, saveSettings } from '../../app/views';
import { pick, type ResolverCall } from './kit';

const SETTINGS_FIELDS: readonly (keyof Settings)[] = ['fiscalYear', 'entityName', 'ein', 'businessCode', 'activeProjects', 'financeAccountIds'];

export const ADMIN_RESOLVERS: Record<string, ResolverCall> = {
  getAdminView: (d, v) => getAdminView(d, v, {}),
  saveSettings: (d, v, p) => saveSettings(d, v, pick(p, SETTINGS_FIELDS) as Partial<Settings>),
  // The UI sends Rate[]: it arrives as { items } (kit.ts). saveRates rejects anything else with BAD_INPUT
  saveRates: (d, v, p) => saveRates(d, v, p.items as Rate[]),
};
