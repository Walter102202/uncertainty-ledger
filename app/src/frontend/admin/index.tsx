// Admin page (jira:adminPage): entity, EIN, activity code, fiscal year, enabled projects, finance people and rates.
import React, { useCallback, useEffect, useState } from 'react';
import ForgeReconciler, {
  DynamicTable, ErrorMessage, Heading, Inline, Label, LoadingButton, SectionMessage, SectionMessageAction, Select, Spinner, Stack, Text,
  Textfield, UserPicker,
} from '@forge/react';
import type { AdminView, RateClass, Settings } from '../../core/types';
import {
  RATE_CLASSES, type RateEdit, businessCodeError, centsToInput, einError, fiscalYearOptions, isSamplePerson, rateInputError, ratesToSave,
} from '../shared/adminLogic';
import { api } from '../shared/bridge';
import { DiagnosticsSection } from './Diagnostics';
import { errorText } from '../shared/errors';
import { formatHours, formatMoney } from '../shared/format';

type Option<T> = { label: string; value: T };

function Admin() {
  const [view, setView] = useState<AdminView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(async () => {
    try { setView(await api.getAdminView()); setError(null); } catch (e) { setError(errorText(e)); }
  }, []);
  useEffect(() => { void load(); }, [load]);

  if (!view) {
    return error
      ? <SectionMessage appearance="error" actions={[<SectionMessageAction key="r" onClick={() => { void load(); }}>Try again</SectionMessageAction>]}><Text>{error}</Text></SectionMessage>
      : <Spinner label="Loading" />;
  }
  return (
    <Stack space="space.400">
      <Stack space="space.100">
        <Heading size="large">Settings</Heading>
        <Text>The app reads the epics of the projects you activate, asks engineers in the ticket when proof is missing, and builds the Form 6765 Section G table. It does not evaluate past work by itself.</Text>
      </Stack>
      <SettingsForm view={view} onSaved={load} />
      <RatesForm view={view} onSaved={load} />
      <Stack space="space.050">
        <Heading size="small">Model calls</Heading>
        <Text>{view.usage.today} today, {view.usage.total} in total on this site.</Text>
      </Stack>
      <DiagnosticsSection />
    </Stack>
  );
}

function SettingsForm({ view, onSaved }: { view: AdminView; onSaved: () => Promise<void> }) {
  const s = view.settings;
  const [entityName, setEntityName] = useState(s.entityName);
  const [ein, setEin] = useState(s.ein);
  const [businessCode, setBusinessCode] = useState(s.businessCode);
  const [fiscalYear, setFiscalYear] = useState<number | null>(s.fiscalYear);
  const [activeProjects, setActive] = useState<string[]>(s.activeProjects);
  const [finance, setFinance] = useState<string[]>(s.financeAccountIds);
  const [saving, setSaving] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);

  const years = [...new Set([...fiscalYearOptions(new Date()), ...(s.fiscalYear ? [s.fiscalYear] : [])])].sort()
    .map((y) => ({ label: `FY${y} (calendar year)`, value: y }));
  const projects = view.projects.map((p) => ({ label: `${p.name} (${p.key})`, value: p.key }));
  const errors = { ein: einError(ein), businessCode: businessCodeError(businessCode) };

  const save = async () => {
    if (errors.ein || errors.businessCode) return;
    setSaving(true);
    setResult(null);
    const patch: Partial<Settings> = { entityName: entityName.trim(), ein: ein.trim(), businessCode: businessCode.trim(), fiscalYear, activeProjects, financeAccountIds: finance };
    try {
      await api.saveSettings(patch);
      setResult({ ok: true, text: 'Settings saved.' });
      await onSaved();
    } catch (e) {
      setResult({ ok: false, text: errorText(e) });
    } finally {
      setSaving(false);
    }
  };

  return (
    <Stack space="space.200">
      <Heading size="small">Company and projects</Heading>
      <Stack space="space.050">
        <Label labelFor="ul-entity">Entity name</Label>
        <Textfield id="ul-entity" value={entityName} onChange={(e) => setEntityName(String(e.target.value ?? ''))} />
      </Stack>
      <Inline space="space.200" shouldWrap>
        <Stack space="space.050">
          <Label labelFor="ul-ein">49(a) EIN</Label>
          <Textfield id="ul-ein" value={ein} placeholder="12-3456789" isInvalid={errors.ein !== null} onChange={(e) => setEin(String(e.target.value ?? ''))} />
          {errors.ein ? <ErrorMessage>{errors.ein}</ErrorMessage> : null}
        </Stack>
        <Stack space="space.050">
          <Label labelFor="ul-code">49(b) Business activity code</Label>
          <Textfield id="ul-code" value={businessCode} placeholder="541511" isInvalid={errors.businessCode !== null} onChange={(e) => setBusinessCode(String(e.target.value ?? ''))} />
          {errors.businessCode ? <ErrorMessage>{errors.businessCode}</ErrorMessage> : null}
        </Stack>
        <Stack space="space.050">
          <Label labelFor="ul-year">Fiscal year</Label>
          {/* With no saved year, the app uses the current calendar year (views.ts, defaultYear): it is shown as a hint and not saved */}
          <Select inputId="ul-year" options={years} value={years.find((o) => o.value === fiscalYear) ?? null}
            placeholder={`FY${new Date().getUTCFullYear()} (calendar year, in use)`}
            onChange={(o: Option<number> | null) => setFiscalYear(o ? o.value : null)} />
        </Stack>
      </Inline>
      <Stack space="space.050">
        <Label labelFor="ul-projects">Activated projects</Label>
        <Select inputId="ul-projects" isMulti options={projects} value={projects.filter((o) => activeProjects.includes(o.value))}
          onChange={(o: Option<string>[] | null) => setActive((o ?? []).map((x) => x.value))} />
        <Text size="small" color="color.text.subtle">Only epics in these projects are evaluated, and only when they change after you activate them. Sample data does not need a project activated.</Text>
      </Stack>
      <Stack space="space.050">
        <UserPicker label="Finance team" name="financeAccountIds" isMulti defaultValue={s.financeAccountIds}
          description="They see amounts in dollars and can freeze and export the table. Jira admins can too."
          onChange={(v: { id: string } | { id: string }[] | null) => setFinance((Array.isArray(v) ? v : v ? [v] : []).map((u) => u.id))} />
      </Stack>
      <Inline space="space.100" alignBlock="center">
        <LoadingButton appearance="primary" isLoading={saving} onClick={() => { void save(); }}>Save settings</LoadingButton>
        {result ? <Text color={result.ok ? 'color.text.success' : 'color.text.danger'}>{result.text}</Text> : null}
      </Inline>
    </Stack>
  );
}

/** Hourly cost: plain amounts only. What cannot be read is said under the field, never reinterpreted. */
function CostField({ value, onChange }: { value: string; onChange: (cost: string) => void }) {
  const error = rateInputError(value);
  return (
    <Stack space="space.050">
      <Textfield value={value} placeholder="95" isInvalid={error !== null} onChange={(ev) => onChange(String(ev.target.value ?? ''))} />
      {error ? <ErrorMessage>{error}</ErrorMessage> : null}
    </Stack>
  );
}

function RatesForm({ view, onSaved }: { view: AdminView; onSaved: () => Promise<void> }) {
  const [edits, setEdits] = useState<Record<string, RateEdit>>({});
  const [saving, setSaving] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);

  const edit = (key: string, patch: Partial<RateEdit>) => {
    const p = view.people.find((x) => x.person.key === key);
    const base: RateEdit = edits[key] ?? { cost: centsToInput(p?.rate?.hourlyCostCents ?? null), rateClass: p?.rate?.rateClass ?? 'research' };
    setEdits({ ...edits, [key]: { ...base, ...patch } });
  };

  const save = async () => {
    const { rates, invalid } = ratesToSave(view.people, edits);
    if (invalid.length > 0) { setResult({ ok: false, text: `Check the hourly cost of ${invalid.join(', ')}.` }); return; }
    setSaving(true);
    setResult(null);
    try {
      await api.saveRates(rates);
      setEdits({});
      setResult({ ok: true, text: 'Rates saved.' });
      await onSaved();
    } catch (e) {
      setResult({ ok: false, text: errorText(e) });
    } finally {
      setSaving(false);
    }
  };

  return (
    <Stack space="space.200">
      <Heading size="small">Hourly cost per person</Heading>
      <Text>One row per person who logged hours. Section G amounts are these hours times this cost. Without a cost, the hours count and the amounts stay empty.</Text>
      <DynamicTable
        head={{ cells: [{ key: 'person', content: 'Person' }, { key: 'hours', content: 'Hours logged' }, { key: 'cost', content: 'Hourly cost (USD)' }, { key: 'class', content: 'Class' }] }}
        rows={view.people.map(({ person, hours, rate }) => {
          const sample = isSamplePerson(person.key);
          const e = edits[person.key];
          const cls = e?.rateClass ?? rate?.rateClass ?? 'research';
          return {
            key: person.key,
            cells: [
              { key: 'person', content: <Text>{person.name}{sample ? ' (sample)' : ''}</Text> },
              { key: 'hours', content: <Text>{formatHours(hours)}</Text> },
              { key: 'cost', content: sample
                ? <Text>{rate ? formatMoney(rate.hourlyCostCents) : '—'}</Text>
                : <CostField value={e?.cost ?? centsToInput(rate?.hourlyCostCents ?? null)} onChange={(cost) => edit(person.key, { cost })} /> },
              { key: 'class', content: sample
                ? <Text>{RATE_CLASSES.find((c) => c.value === cls)?.label ?? cls}</Text>
                : <Select options={RATE_CLASSES} value={RATE_CLASSES.find((c) => c.value === cls)}
                    onChange={(o: Option<RateClass> | null) => { if (o) edit(person.key, { rateClass: o.value }); }} /> },
            ],
          };
        })}
        emptyView={<Text>Nobody has logged hours in the activated projects yet.</Text>}
      />
      <Text size="small" color="color.text.subtle">Supervision goes to column 51 on research and support tickets. Everyone else goes to column 50 on research tickets and 52 on support tickets. Sample rates are part of the sample data and do not change here.</Text>
      <Inline space="space.100" alignBlock="center">
        <LoadingButton appearance="primary" isLoading={saving} onClick={() => { void save(); }}>Save rates</LoadingButton>
        {result ? <Text color={result.ok ? 'color.text.success' : 'color.text.danger'}>{result.text}</Text> : null}
      </Inline>
    </Stack>
  );
}

ForgeReconciler.render(
  <React.StrictMode>
    <Admin />
  </React.StrictMode>,
);
