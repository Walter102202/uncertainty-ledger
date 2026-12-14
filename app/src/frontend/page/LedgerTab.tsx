// Ledger tab: one row per epic, confirm or confirm again, the latest ledger rows and Verify chain.
// On an empty install: Load sample data (admins only) with its progress.
import { useEffect, useState } from 'react';
import {
  Button, DynamicTable, Heading, Inline, Label, LoadingButton, Modal, ModalBody, ModalFooter, ModalHeader, ModalTitle, ModalTransition,
  SectionMessage, Select, Stack, Text, Textfield,
} from '@forge/react';
import type { Component, LedgerView } from '../../core/types';
import type { ProjectOption } from '../shared/api';
import { api } from '../shared/bridge';
import { errorText } from '../shared/errors';
import { JOB_POLL_FOR_MS, JOB_POLL_MS, projectChoices, seedStatus } from '../shared/jobs';
import { componentStatus } from '../shared/labels';
import { LedgerList } from '../shared/LedgerList';
import { LEDGER_FOOTNOTE, chainLine } from '../shared/ledgerLines';
import { type ReviewState, componentAction, confirmButton, confirmDefaults, reviewState } from '../shared/pageLogic';
import { type SeedStatus, pollWhile, seedAfterPoll, stopper } from '../shared/poll';
import { StatusLozenge } from '../shared/StatusLozenge';

type Row = LedgerView['components'][number];
type Option<T> = { label: string; value: T };

export function LedgerTab({ view, onChanged }: { view: LedgerView; onChanged: () => Promise<void> }) {
  // It keeps which project is being reviewed, not the row: the row is always read from the latest view.
  const [reviewing, setReviewing] = useState<{ epic: string; opened: ReturnType<typeof confirmButton> } | null>(null);
  const [verifying, setVerifying] = useState(false);

  if (view.setup === 'empty') {
    return view.isAdmin
      ? <SeedLoader onDone={onChanged} />
      : <Text>Ask a Jira admin to load sample data or activate projects in the app settings.</Text>;
  }

  const chain = chainLine(view.chain);
  const review = reviewing ? reviewState(view, reviewing.epic, reviewing.opened) : null;
  const verify = async () => {
    setVerifying(true);
    try { await onChanged(); } finally { setVerifying(false); }
  };

  return (
    <Stack space="space.300">
      <DynamicTable
        caption="One row per epic"
        head={{ cells: [
          { key: 'epic', content: 'Epic' }, { key: 'status', content: 'Status' }, { key: 'records', content: 'Dated records' },
          { key: 'open', content: 'Open questions' }, { key: 'lead', content: 'Tech lead' },
        ] }}
        rows={view.components.map((c) => ({
          key: c.epic,
          cells: [
            { key: 'epic', content: <Text>{c.epic} {c.name}</Text> },
            { key: 'status', content: <StatusLozenge status={componentStatus(c.state, c.verdict)} /> },
            { key: 'records', content: <Text>{c.records}</Text> },
            { key: 'open', content: <Text>{c.openQuestions}</Text> },
            { key: 'lead', content: <LeadCell row={c} onReview={() => setReviewing({ epic: c.epic, opened: confirmButton(c) })} /> },
          ],
        }))}
      />

      <Stack space="space.100">
        <Heading size="xsmall">Ledger, latest entries</Heading>
        <LedgerList rows={view.latest} empty="No entries yet." />
        <Text size="small" color="color.text.subtle">{LEDGER_FOOTNOTE}</Text>
        <Inline space="space.100" alignBlock="center" shouldWrap>
          <LoadingButton isLoading={verifying} onClick={() => { void verify(); }}>Verify chain</LoadingButton>
          <Text color={chain.ok ? 'color.text.success' : 'color.text.danger'}>{chain.text}</Text>
        </Inline>
      </Stack>

      <ModalTransition>
        {review ? (
          <ConfirmModal
            review={review}
            onClose={() => setReviewing(null)}
            onDone={async () => { setReviewing(null); await onChanged(); }}
          />
        ) : null}
      </ModalTransition>
    </Stack>
  );
}

function LeadCell({ row, onReview }: { row: Row; onReview: () => void }) {
  const a = componentAction(row);
  if (a.kind === 'review') return <Button spacing="compact" appearance={a.label.startsWith('Confirm') ? 'primary' : 'subtle'} onClick={onReview}>{a.label}</Button>;
  if (a.kind === 'quote') return <Text size="small"><Text as="em">“{a.text}”</Text></Text>;
  return <Text size="small">{a.text}</Text>;
}

const TYPES: Option<Component['type49d']>[] = [
  { label: 'Product', value: 'Product' }, { label: 'Process', value: 'Process' }, { label: 'All Others (includes software)', value: 'All Others' },
];
const SOFTWARE: Option<NonNullable<Component['software49e']>>[] = [
  { label: 'Internal use software (IUS)', value: 'IUS' }, { label: 'Dual function software (DFS)', value: 'DFS' },
  { label: 'Non-IUS', value: 'Non-IUS' }, { label: 'Excepted from IUS treatment', value: 'Excepted from IUS treatment' },
];

/** Confirming means approving the project as it stands: name, type, software type and the 49(f) draft. */
function ConfirmModal({ review, onClose, onDone }: { review: ReviewState; onClose: () => void; onDone: () => Promise<void> }) {
  const { row } = review;
  const [start] = useState(() => confirmDefaults(row));
  const [name, setName] = useState(start.name);
  const [type49d, setType] = useState<Component['type49d']>(start.type49d);
  const [software49e, setSoftware] = useState<Component['software49e']>(start.software49e);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState<'confirm' | 'withdraw' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { confirm, withdrawable } = review;

  const run = async (what: 'confirm' | 'withdraw') => {
    setBusy(what);
    setError(null);
    try {
      if (what === 'confirm') {
        await api.confirmComponent({ epic: row.epic, inputHash: row.inputHash ?? '', name: name.trim() || row.name, type49d, software49e });
      } else {
        await api.withdrawComponent({ epic: row.epic, reason: reason.trim() });
      }
      await onDone();
    } catch (e) {
      setError(errorText(e));
      setBusy(null);
    }
  };

  return (
    <Modal onClose={onClose} width="medium">
      <ModalHeader><ModalTitle>{row.epic} {row.name}</ModalTitle></ModalHeader>
      <ModalBody>
        <Stack space="space.200">
          <Stack space="space.050">
            <Label labelFor="ul-name">49(c) Business component</Label>
            <Textfield id="ul-name" value={name} onChange={(e) => setName(String(e.target.value ?? ''))} />
          </Stack>
          <Stack space="space.050">
            <Label labelFor="ul-type">49(d) Type</Label>
            <Select inputId="ul-type" options={TYPES} value={TYPES.find((o) => o.value === type49d)}
              onChange={(o: Option<Component['type49d']> | null) => { if (o) setType(o.value); }} />
          </Stack>
          <Stack space="space.050">
            <Label labelFor="ul-software">49(e) Software type</Label>
            <Select inputId="ul-software" options={SOFTWARE} placeholder="Choose" value={SOFTWARE.find((o) => o.value === software49e) ?? null}
              onChange={(o: Option<NonNullable<Component['software49e']>> | null) => setSoftware(o ? o.value : null)} />
          </Stack>
          <Stack space="space.050">
            <Text weight="bold">49(f) Information sought, draft</Text>
            <Text>{row.infoSought || 'No quoted sentences yet.'}</Text>
            <Text size="small" color="color.text.subtle">Built only from quoted sentences. Confirming approves this draft as it is now.</Text>
          </Stack>
          {withdrawable ? (
            <Stack space="space.050">
              <Label labelFor="ul-reason">Not claiming this project? Say why</Label>
              <Textfield id="ul-reason" value={reason} onChange={(e) => setReason(String(e.target.value ?? ''))} />
            </Stack>
          ) : null}
          {review.note ? <SectionMessage appearance="warning"><Text>{review.note}</Text></SectionMessage> : null}
          {error ? <SectionMessage appearance="error"><Text>{error}</Text></SectionMessage> : null}
        </Stack>
      </ModalBody>
      <ModalFooter>
        <Button appearance="subtle" onClick={onClose}>Cancel</Button>
        {withdrawable ? (
          <LoadingButton appearance="warning" isLoading={busy === 'withdraw'} isDisabled={busy !== null || reason.trim() === ''}
            onClick={() => { void run('withdraw'); }}>Don't claim</LoadingButton>
        ) : null}
        {confirm.label ? (
          <LoadingButton appearance="primary" isLoading={busy === 'confirm'} isDisabled={busy !== null || confirm.disabled}
            onClick={() => { void run('confirm'); }}>{confirm.label}</LoadingButton>
        ) : null}
      </ModalFooter>
    </Modal>
  );
}

/** Loads the sample data into a project the admin picks, and shows the progress. */
function SeedLoader({ onDone }: { onDone: () => Promise<void> }) {
  const [projects, setProjects] = useState<ProjectOption[] | null>(null);
  const [project, setProject] = useState<string | null>(null);
  const [run, setRun] = useState<{ jobId: number; n: number } | null>(null);
  const [status, setStatus] = useState<SeedStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);

  useEffect(() => {
    api.listProjects().then(setProjects, (e: unknown) => setError(errorText(e)));
  }, []);

  // Asks for progress every 2 seconds, for up to 2 minutes. If getJob fails, it shows the error and keeps asking;
  // when the window ends with no answer, the button is active again to resume.
  useEffect(() => {
    if (run === null) return undefined;
    const { jobId } = run;
    const clock = stopper();
    void pollWhile(() => api.getJob({ jobId }), (j) => seedStatus(j).busy, {
      everyMs: JOB_POLL_MS, forMs: JOB_POLL_FOR_MS, firstDelayMs: 0, ...clock,
      onValue: (j) => setStatus(seedStatus(j)),
      onError: setError,
    }).then(async (out) => {
      const s = seedAfterPoll(out);
      if (!s) return;
      setError(null);
      setStatus(s);
      if (s.done) await onDone();
    });
    return () => clock.stop();
  }, [run, onDone]);

  const start = async () => {
    if (!project) return;
    setStarting(true);
    setError(null);
    try {
      const { jobId: id } = await api.startSeed({ projectKey: project });
      setRun((r) => ({ jobId: id, n: (r?.n ?? 0) + 1 }));
    } catch (e) {
      setError(errorText(e));
    } finally {
      setStarting(false);
    }
  };

  const options = projectChoices(projects ?? []);
  const busy = starting || (status?.busy ?? false);
  return (
    <Stack space="space.200">
      <Heading size="small">Load sample data</Heading>
      <Text>Three epics from Parcelwise, a made-up routing software company: one with proof, one labeled R&amp;D that is routine, and one that only says "tried a few things". It creates tickets, comments and hours in the project you pick. Nothing else changes: no project is activated and no real rates are touched.</Text>
      <Stack space="space.050">
        <Label labelFor="ul-project">Jira project</Label>
        <Select inputId="ul-project" isLoading={projects === null} options={options} placeholder="Pick a software project"
          value={options.find((o) => o.value === project) ?? null}
          onChange={(o: Option<string> | null) => setProject(o ? o.value : null)} />
      </Stack>
      <Inline space="space.100" alignBlock="center" shouldWrap>
        <LoadingButton appearance="primary" isLoading={busy} isDisabled={!project || busy} onClick={() => { void start(); }}>
          {status?.retry ? 'Try again' : 'Load sample data'}
        </LoadingButton>
        {status ? <Text>{status.text}</Text> : null}
      </Inline>
      {error ? <SectionMessage appearance="error"><Text>{error}</Text></SectionMessage> : null}
    </Stack>
  );
}
