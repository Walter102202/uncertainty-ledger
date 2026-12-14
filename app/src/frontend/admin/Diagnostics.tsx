// Diagnostics section of the admin page. It shows only if getDiagnostics does not answer FORBIDDEN:
// the server opens it only to admins and only with UL_DIAGNOSTICS=1, because each regression run costs money.
import { useCallback, useEffect, useState } from 'react';
import {
  Button, DynamicTable, ErrorMessage, Heading, Inline, Label, LoadingButton, Modal, ModalBody, ModalFooter, ModalHeader, ModalTitle,
  ModalTransition, SectionMessage, Select, Stack, Text, TextArea,
} from '@forge/react';
import type { Diagnostics, RegressionReport, Suite } from '../../core/types';
import { api } from '../shared/bridge';
import {
  DEFAULT_FORM, type DiagnosticsSection as Section, MODEL_OPTIONS, PROMPT_OPTIONS, REGRESSION_POLL_EVERY_MS, REGRESSION_POLL_FOR_MS,
  RUN_OPTIONS, SUITE_OPTIONS, diagnosticsLines, diagnosticsSection, formError, progressLine, regressionForm, reportJson, runRows,
  selfTestSummary, serverText, totalsLines,
} from '../shared/diagnostics';
import { pollWhile, stopper } from '../shared/poll';

type Option<T> = { label: string; value: T };

export function DiagnosticsSection() {
  const [section, setSection] = useState<Section | null>(null);
  const load = useCallback(async () => {
    const r = await api.getDiagnostics().then(
      (value) => ({ ok: true as const, value }),
      (error: unknown) => ({ ok: false as const, error }),
    );
    setSection(diagnosticsSection(r));
  }, []);
  useEffect(() => { void load(); }, [load]);

  if (!section || section.kind === 'hidden') return null;
  return (
    <Stack space="space.200">
      <Heading size="small">Diagnostics</Heading>
      {section.kind === 'error'
        ? <SectionMessage appearance="error"><Text>{section.text}</Text></SectionMessage>
        : (
          <Stack space="space.300">
            <Facts data={section.data} />
            <Regression data={section.data} onFinished={load} />
            <SelfTest />
          </Stack>
        )}
    </Stack>
  );
}

function Facts({ data }: { data: Diagnostics }) {
  return (
    <Stack space="space.050">
      {diagnosticsLines(data).map((l) => (
        <Inline key={l.label} space="space.100"><Text weight="bold">{l.label}:</Text><Text>{l.value}</Text></Inline>
      ))}
    </Stack>
  );
}

/** The regression form and its progress: asks every 5 s until the report says done. */
function Regression({ data, onFinished }: { data: Diagnostics; onFinished: () => Promise<void> }) {
  const [form, setForm] = useState(() => DEFAULT_FORM(data.models.primary));
  const [run, setRun] = useState<{ jobId: number; n: number } | null>(null);
  const [report, setReport] = useState<RegressionReport | null>(null);
  const [polling, setPolling] = useState(false);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);

  useEffect(() => {
    if (run === null) return undefined;
    const { jobId } = run;
    const clock = stopper();
    setPolling(true);
    setNote(null);
    void pollWhile(() => api.getRegression({ jobId }), (r) => !r.done, {
      everyMs: REGRESSION_POLL_EVERY_MS, forMs: REGRESSION_POLL_FOR_MS, firstDelayMs: 0, ...clock,
      onValue: setReport,
      onError: setError,
    }).then(async (out) => {
      if (out.kind === 'stopped') return;
      setPolling(false);
      if (out.kind === 'timed_out') { setNote('Still running. Press Start regression to follow it again.'); return; }
      await onFinished();
    });
    return () => clock.stop();
  }, [run, onFinished]);

  const start = async () => {
    setStarting(true);
    setError(null);
    try {
      const { jobId } = await api.startRegression(form);
      setRun((r) => ({ jobId, n: (r?.n ?? 0) + 1 }));
    } catch (e) {
      setError(serverText(e));
    } finally {
      setStarting(false);
    }
  };

  const invalid = formError(form);
  const shown = report ?? data.lastRegression;
  const lastRunning = report === null && data.lastRegression !== null && !data.lastRegression.done;
  return (
    <Stack space="space.150">
      <Heading size="xsmall">Regression</Heading>
      <Inline space="space.200" shouldWrap>
        <Stack space="space.050">
          <Label labelFor="ul-diag-model">Model</Label>
          <Select inputId="ul-diag-model" options={MODEL_OPTIONS} value={MODEL_OPTIONS.find((o) => o.value === form.model)}
            onChange={(o: Option<string> | null) => { if (o) setForm(regressionForm(form, { model: o.value })); }} />
        </Stack>
        <Stack space="space.050">
          <Label labelFor="ul-diag-prompt">Prompt</Label>
          <Select inputId="ul-diag-prompt" options={PROMPT_OPTIONS} value={PROMPT_OPTIONS.find((o) => o.value === form.prompt)}
            onChange={(o: Option<'original' | 'v2'> | null) => { if (o) setForm(regressionForm(form, { prompt: o.value })); }} />
        </Stack>
        <Stack space="space.050">
          <Label labelFor="ul-diag-suite">Suite</Label>
          <Select inputId="ul-diag-suite" options={SUITE_OPTIONS} value={SUITE_OPTIONS.find((o) => o.value === form.suite)}
            onChange={(o: Option<Suite> | null) => { if (o) setForm(regressionForm(form, { suite: o.value })); }} />
        </Stack>
        <Stack space="space.050">
          <Label labelFor="ul-diag-runs">Runs</Label>
          <Select inputId="ul-diag-runs" options={RUN_OPTIONS} value={RUN_OPTIONS.find((o) => o.value === form.runs)}
            onChange={(o: Option<number> | null) => { if (o) setForm(regressionForm(form, { runs: o.value })); }} />
        </Stack>
      </Inline>
      {invalid ? <ErrorMessage>{invalid}</ErrorMessage> : null}
      <Inline space="space.100" alignBlock="center" shouldWrap>
        <LoadingButton appearance="primary" isLoading={starting || polling} isDisabled={invalid !== null || starting || polling}
          onClick={() => { void start(); }}>Start regression</LoadingButton>
        {lastRunning ? <Text size="small">A regression is still running. Start regression follows it instead of starting another.</Text> : null}
      </Inline>
      {error ? <SectionMessage appearance="error"><Text>{error}</Text></SectionMessage> : null}
      {note ? <SectionMessage appearance="warning"><Text>{note}</Text></SectionMessage> : null}
      {shown ? <ReportView report={shown} title={report ? 'This regression' : 'Last regression'} /> : <Text>No regression has run yet.</Text>}
    </Stack>
  );
}

function ReportView({ report, title }: { report: RegressionReport; title: string }) {
  const [copying, setCopying] = useState(false);
  return (
    <Stack space="space.100">
      <Text weight="bold">{title}</Text>
      <Text>{progressLine(report)}</Text>
      <DynamicTable
        caption="Frozen cases per run"
        head={{ cells: [
          { key: 'run', content: 'Run' }, { key: 'hits', content: 'Hits' }, { key: 'fa', content: 'False alarms' },
          { key: 'failed', content: 'Failed' }, { key: 'rescued', content: 'Rescued by the verifier' },
        ] }}
        rows={runRows(report).map((r) => ({
          key: `run-${r.run}`,
          cells: [
            { key: 'run', content: <Text>{r.run}</Text> }, { key: 'hits', content: <Text>{r.hits}</Text> },
            { key: 'fa', content: <Text>{r.falseAlarms}</Text> }, { key: 'failed', content: <Text>{r.failed}</Text> },
            { key: 'rescued', content: <Text>{r.rescued}</Text> },
          ],
        }))}
      />
      {totalsLines(report).map((l) => <Text key={l}>{l}</Text>)}
      <Inline space="space.100"><Button onClick={() => setCopying(true)}>Copy JSON</Button></Inline>
      <ModalTransition>
        {copying ? (
          <Modal onClose={() => setCopying(false)} width="large">
            <ModalHeader><ModalTitle>Regression report as JSON</ModalTitle></ModalHeader>
            <ModalBody>
              <Stack space="space.100">
                <Text size="small">The page cannot write to the clipboard. Click in the box, press Ctrl+A and then Ctrl+C.</Text>
                <TextArea value={reportJson(report)} isReadOnly isMonospaced minimumRows={18} resize="vertical" />
              </Stack>
            </ModalBody>
            <ModalFooter><Button onClick={() => setCopying(false)}>Close</Button></ModalFooter>
          </Modal>
        ) : null}
      </ModalTransition>
    </Stack>
  );
}

function SelfTest() {
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<ReturnType<typeof selfTestSummary> | null>(null);
  const [error, setError] = useState<string | null>(null);

  const runIt = async () => {
    setBusy(true);
    setError(null);
    try {
      setResult(selfTestSummary(await api.storeSelfTest()));
    } catch (e) {
      setError(serverText(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Stack space="space.100">
      <Heading size="xsmall">Store</Heading>
      <Inline><LoadingButton isLoading={busy} onClick={() => { void runIt(); }}>Store self-test</LoadingButton></Inline>
      {result ? (
        <SectionMessage appearance={result.ok ? 'success' : 'error'} title={result.title}>
          <Stack space="space.050">{result.lines.map((l) => <Text key={l}>{l}</Text>)}</Stack>
        </SectionMessage>
      ) : null}
      {error ? <SectionMessage appearance="error"><Text>{error}</Text></SectionMessage> : null}
    </Stack>
  );
}
