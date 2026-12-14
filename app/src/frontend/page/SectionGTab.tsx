// Section G tab: figures at the top, the table with the running total and the 80% mark, the per-ticket breakdown,
// what is not claimed, the people with no rate, Freeze and Export CSV.
import { useEffect, useState } from 'react';
import {
  Button, DynamicTable, Frame, Heading, Inline, LoadingButton, Modal, ModalBody, ModalFooter, ModalHeader, ModalTitle, ModalTransition,
  SectionMessage, Spinner, Stack, Text,
} from '@forge/react';
import { events } from '@forge/bridge';
import type { Breakdown, Mode, SectionGRow, SectionGView } from '../../core/types';
import { api } from '../shared/bridge';
import { errorText } from '../shared/errors';
import { formatHours, formatMoney, formatPct, shortHash } from '../shared/format';
import { roleLabel } from '../shared/labels';
import { refreshHoursForFreeze, stopper } from '../shared/poll';
import {
  AMOUNTS_HIDDEN, EIGHTY, cutIndex, freezeLabel, frozenLine, kpis, missingRatesLine, notClaimedLine, pendingLine, rowCells, rowProof, tableHead,
} from '../shared/sectionGLogic';
import { StatusLozenge } from '../shared/StatusLozenge';

/** Key of the download Custom UI resource in manifest.yml. */
export const DOWNLOAD_RESOURCE = 'download';

export function SectionGTab({ view, onChanged }: { view: SectionGView; onChanged: () => Promise<void> }) {
  const [breakdownOf, setBreakdownOf] = useState<SectionGRow | null>(null);
  const [freezing, setFreezing] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const t = view.table;
  const can = view.canSeeAmounts;
  const cut = cutIndex(t);
  const head = tableHead(can);
  const missing = missingRatesLine(t.missingRates);

  // Export CSV: the Custom UI resource goes in a Frame, because the Custom UI modal does not open from UI Kit (checked on a demo site,
  // 2026-12-09). The Frame posts 'ul.export.ready' when it listens and this tab answers 'ul.export' with what it exports.
  useEffect(() => {
    if (!exportOpen) return undefined;
    const sub = events.on('ul.export.ready', async () => {
      await events.emit('ul.export', { mode: t.mode, fiscalYear: t.fiscalYear });
    });
    return () => { void sub.then((s) => s.unsubscribe()); };
  }, [exportOpen, t.mode, t.fiscalYear]);

  const numbers = (m: { researchCents: number | null; supervisionCents: number | null; supportCents: number | null; totalCents: number | null; hours: number }) =>
    (can ? [formatMoney(m.researchCents), formatMoney(m.supervisionCents), formatMoney(m.supportCents), formatMoney(m.totalCents)] : [formatHours(m.hours)]);
  const cells = (texts: string[], keys = head.map((c) => c.key)) => texts.map((text, i) => ({ key: keys[i] ?? String(i), content: <Text>{text}</Text> }));

  const rows = [
    ...t.rows.map((r, i) => {
      const texts = rowCells(r, can, i === cut);
      return {
        key: r.epic,
        isHighlighted: i === cut,
        cells: [
          { key: 'c49c', content: <Button appearance="subtle" spacing="compact" onClick={() => setBreakdownOf(r)}>{texts[0] ?? r.epic}</Button> },
          ...cells(texts.slice(1), head.slice(1).map((c) => c.key)),
          { key: 'proof', content: <StatusLozenge status={rowProof(r)} /> },
        ],
      };
    }),
    ...(t.aggregate ? [{
      key: 'aggregate',
      cells: cells([`Aggregate Business Components (${t.aggregate.count} smaller, below the ${EIGHTY}% line)`, '', '', ...numbers(t.aggregate), '100%', '']),
    }] : []),
    { key: 'total', cells: cells(['Total', '', '', ...numbers(t.total), '', '']) },
  ];

  return (
    <Stack space="space.300">
      <Inline space="space.400" shouldWrap>
        {kpis(view).map((k) => (
          <Stack key={k.label} space="space.050">
            <Heading size="medium">{k.value}</Heading>
            <Text size="small" color={k.tone === 'waiting' ? 'color.text.danger' : k.tone === 'done' ? 'color.text.success' : 'color.text.subtle'}>{k.label}</Text>
          </Stack>
        ))}
      </Inline>
      {!can ? <SectionMessage appearance="information"><Text>{AMOUNTS_HIDDEN}</Text></SectionMessage> : null}

      <DynamicTable
        caption={`Form 6765, Section G, FY${t.fiscalYear}. Click a component to see its tickets.`}
        head={{ cells: head.map((c) => ({ key: c.key, content: c.label })) }}
        rows={rows}
        emptyView={<Text>No project has hours in FY{t.fiscalYear} yet.</Text>}
      />

      <Stack space="space.075">
        {t.notClaimed.length > 0 ? <Text weight="bold">Not claimed</Text> : null}
        {t.notClaimed.map((n) => <Text key={n.epic} size="small">{notClaimedLine(n)}</Text>)}
        <Text size="small" color="color.text.subtle">Columns 54 to 56 (supplies, computer rental, contract research) are not in Jira. They are left for finance.</Text>
        {missing ? <Text size="small" color="color.text.warning">{missing}</Text> : null}
        {view.frozen ? <Text size="small">{frozenLine(view.frozen)}</Text> : null}
      </Stack>

      <Stack space="space.075">
        <Inline space="space.100" alignBlock="center" shouldWrap>
          <Button appearance="primary" isDisabled={!view.canFreeze} onClick={() => setFreezing(true)}>{freezeLabel(t.fiscalYear)}</Button>
          <Button isDisabled={!view.canFreeze} onClick={() => setExportOpen((v) => !v)}>{exportOpen ? 'Hide export' : 'Export CSV'}</Button>
          {t.mode === 'sample' ? <Text size="small" color="color.text.subtlest">Sample data.</Text> : null}
        </Inline>
        {view.freezeNote ? <Text size="small" color="color.text.subtle">{view.freezeNote}</Text> : null}
        {exportOpen ? <Frame resource={DOWNLOAD_RESOURCE} /> : null}
      </Stack>

      <ModalTransition>
        {breakdownOf ? <BreakdownModal row={breakdownOf} fiscalYear={t.fiscalYear} canSeeAmounts={can} onClose={() => setBreakdownOf(null)} /> : null}
        {freezing ? (
          <FreezeModal mode={t.mode} fiscalYear={t.fiscalYear} onClose={() => { setFreezing(false); void onChanged(); }} />
        ) : null}
      </ModalTransition>
    </Stack>
  );
}

/** What a click on a component opens: its tickets, with role, hours and amounts per column. */
function BreakdownModal({ row, fiscalYear, canSeeAmounts, onClose }: { row: SectionGRow; fiscalYear: number; canSeeAmounts: boolean; onClose: () => void }) {
  const [data, setData] = useState<Breakdown | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    api.getBreakdown({ epic: row.epic, fiscalYear }).then(setData, (e: unknown) => setError(errorText(e)));
  }, [row.epic, fiscalYear]);

  const head = canSeeAmounts
    ? ['Ticket', 'Role', 'Hours', '50 Direct research', '51 Supervision', '52 Support', '53 Total wages']
    : ['Ticket', 'Role', 'Hours'];
  return (
    <Modal onClose={onClose} width="large">
      <ModalHeader><ModalTitle>{row.epic} {row.name}</ModalTitle></ModalHeader>
      <ModalBody>
        <Stack space="space.150">
          {error ? <SectionMessage appearance="error"><Text>{error}</Text></SectionMessage> : null}
          {!data && !error ? <Spinner label="Loading tickets" /> : null}
          {data ? (
            <DynamicTable
              head={{ cells: head.map((label) => ({ key: label, content: label })) }}
              rows={data.issues.map((i) => ({
                key: i.key,
                cells: [i.key, roleLabel(i.role), formatHours(i.hours),
                  ...(canSeeAmounts ? [formatMoney(i.researchCents), formatMoney(i.supervisionCents), formatMoney(i.supportCents), formatMoney(i.totalCents)] : [])]
                  .map((text, n) => ({ key: head[n] ?? String(n), content: <Text>{text}</Text> })),
              }))}
            />
          ) : null}
          <Text size="small" color="color.text.subtle">Hours on excluded tickets do not count. Amounts are hours logged in Jira times each person's hourly cost.</Text>
          {!canSeeAmounts ? <Text size="small" color="color.text.subtle">{AMOUNTS_HIDDEN}</Text> : null}
        </Stack>
      </ModalBody>
      <ModalFooter><Button onClick={onClose}>Close</Button></ModalFooter>
    </Modal>
  );
}

type FreezeStep =
  | { s: 'refreshing'; note: string | null }
  | { s: 'review'; view: SectionGView; note: string | null }
  | { s: 'freezing'; view: SectionGView }
  | { s: 'done'; sha256: string; left: number }
  | { s: 'blocked'; why: string }
  | { s: 'error'; text: string };

/** First re-reads the hours, then shows what would be left out with its amount, and freezes the hash of what was shown. */
function FreezeModal({ mode, fiscalYear, onClose }: { mode: Mode; fiscalYear: number; onClose: () => void }) {
  const [step, setStep] = useState<FreezeStep>({ s: 'refreshing', note: null });
  const [attempt, setAttempt] = useState(0);

  // It only freezes with freshly read hours: if the re-read failed or did not finish, it says why and does not offer to freeze.
  // Closing the window stops the polling before the next getJob call.
  useEffect(() => {
    const clock = stopper();
    setStep({ s: 'refreshing', note: null });
    void (async () => {
      const r = await refreshHoursForFreeze({
        ...clock,
        refresh: () => api.refreshHours({ mode, fiscalYear }),
        getJob: (jobId) => api.getJob({ jobId }),
        onProgress: (p) => setStep({ s: 'refreshing', note: p }),
      });
      if (r.kind === 'stopped') return;
      if (r.kind === 'blocked') { setStep({ s: 'blocked', why: r.why }); return; }
      try {
        const fresh = await api.getSectionGView({ mode, fiscalYear });
        if (!clock.stopped()) setStep({ s: 'review', view: fresh, note: null });
      } catch (e) {
        if (!clock.stopped()) setStep({ s: 'error', text: errorText(e) });
      }
    })();
    return () => clock.stop();
  }, [mode, fiscalYear, attempt]);

  const freeze = async (shown: SectionGView) => {
    // Without a hash, the viewer cannot freeze (the button is already off)
    const freezeSha = shown.freezeSha;
    if (freezeSha === null) return;
    setStep({ s: 'freezing', view: shown });
    try {
      const r = await api.freezeYear({ mode, fiscalYear, freezeSha });
      setStep({ s: 'done', sha256: r.sha256, left: r.pending.length });
    } catch (e) {
      // TABLE_CHANGED: something changed since it was shown. The new data is shown again before freezing.
      const fresh = await api.getSectionGView({ mode, fiscalYear }).catch(() => shown);
      setStep({ s: 'review', view: fresh, note: errorText(e) });
    }
  };

  const shown = step.s === 'review' || step.s === 'freezing' ? step.view : null;
  return (
    <Modal onClose={onClose} width="medium">
      <ModalHeader><ModalTitle>{freezeLabel(fiscalYear)}</ModalTitle></ModalHeader>
      <ModalBody>
        <Stack space="space.150">
          {step.s === 'refreshing' ? (
            <Inline space="space.100" alignBlock="center"><Spinner size="small" label="Reading hours" /><Text>{step.note ?? 'Reading the latest hours from Jira…'}</Text></Inline>
          ) : null}
          {step.s === 'blocked' ? <SectionMessage appearance="warning" title="Not ready to freeze"><Text>{step.why}</Text></SectionMessage> : null}
          {step.s === 'error' ? <SectionMessage appearance="error"><Text>{step.text}</Text></SectionMessage> : null}
          {shown ? (
            <Stack space="space.100">
              {step.s === 'review' && step.note ? <SectionMessage appearance="warning"><Text>{step.note}</Text></SectionMessage> : null}
              <Text>The frozen table keeps only confirmed projects whose proof has not changed since they were confirmed, with the entity and the last hash of each project's ledger.</Text>
              {shown.pending.length > 0 ? (
                <Stack space="space.050">
                  <Text weight="bold">Left out of this freeze</Text>
                  {shown.pending.map((p) => <Text key={p.epic} size="small">{pendingLine(p, shown.canSeeAmounts)}</Text>)}
                </Stack>
              ) : <Text>Nothing is left out.</Text>}
              <Text size="small" color="color.text.subtlest">{shown.freezeSha ? `Table hash to freeze: ${shortHash(shown.freezeSha)} · reported ${formatPct(shown.table.reportedPct)}` : `Reported ${formatPct(shown.table.reportedPct)}`}</Text>
            </Stack>
          ) : null}
          {step.s === 'done' ? (
            <SectionMessage appearance="success" title="Frozen">
              <Text>sha256 {shortHash(step.sha256)}. {step.left > 0 ? `${step.left} project${step.left === 1 ? '' : 's'} left out, listed under the table.` : 'Nothing was left out.'} Freezing again later makes a new table; this one stays.</Text>
            </SectionMessage>
          ) : null}
        </Stack>
      </ModalBody>
      <ModalFooter>
        <Button appearance="subtle" onClick={onClose}>{step.s === 'done' ? 'Close' : 'Cancel'}</Button>
        {step.s === 'blocked' || step.s === 'error' ? <Button onClick={() => setAttempt((n) => n + 1)}>Try again</Button> : null}
        {shown ? (
          <LoadingButton appearance="primary" isLoading={step.s === 'freezing'} isDisabled={!shown.canFreeze} onClick={() => { void freeze(shown); }}>
            {freezeLabel(fiscalYear)}
          </LoadingButton>
        ) : null}
      </ModalFooter>
    </Modal>
  );
}
