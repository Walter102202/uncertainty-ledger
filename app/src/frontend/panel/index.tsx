// Ticket block (jira:issueContext, right column, narrow): everything stacked vertically.
// Order: result, question with its box, the four tests, Linked evidence, the ticket's ledger, Evaluate now.
import React, { useCallback, useEffect, useReducer, useRef, useState } from 'react';
import ForgeReconciler, {
  Button, Heading, Inline, Label, Link, LoadingButton, SectionMessage, SectionMessageAction, Spinner, Stack, Text, TextArea, useProductContext,
} from '@forge/react';
import type { LinkedItem, PanelView } from '../../core/types';
import { EMPTY_DRAFT, answerDraft, canSave, newOpId } from '../shared/answerDraft';
import { api } from '../shared/bridge';
import { errorText } from '../shared/errors';
import { entryNumber } from '../shared/format';
import { SAMPLE_NOTICE } from '../shared/labels';
import { LedgerList } from '../shared/LedgerList';
import { LEDGER_FOOTNOTE } from '../shared/ledgerLines';
import {
  POLL_EVERY_MS, POLL_FOR_MS, answerMode, evaluateAction, headerLozenge, isWorking, linksSection, panelNotice, queuedAfterSave,
} from '../shared/panelLogic';
import { pollWhile, stillWorkingNotice, stopper } from '../shared/poll';
import { saveAnswerWithRetry } from '../shared/saveAnswer';
import { StatusLozenge } from '../shared/StatusLozenge';
import { TestRow } from '../shared/TestRow';

type Links = PanelView['links'];

function Panel({ issueKey }: { issueKey: string }) {
  const [view, setView] = useState<PanelView | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [links, setLinks] = useState<LinkedItem[] | 'unavailable' | null>(null);
  const [evaluating, setEvaluating] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [draft, dispatch] = useReducer(answerDraft, EMPTY_DRAFT);
  const linksAsked = useRef(false);

  const load = useCallback(async () => {
    try {
      setView(await api.getPanelView({ issueKey }));
      setLoadError(null);
    } catch (e) {
      setLoadError(errorText(e));
    }
  }, [issueKey]);

  useEffect(() => { void load(); }, [load]);

  // Evaluating…: requests the view again every 3 seconds, for up to 5 minutes. A failed call does not stop the polling;
  // if the 5 minutes pass, it says so, with the last error if there was one.
  const working = view ? isWorking(view.state) : false;
  const [stillWorking, setStillWorking] = useState<ReturnType<typeof stillWorkingNotice> | null>(null);
  const [pollRound, setPollRound] = useState(0);
  useEffect(() => {
    setStillWorking(null);
    if (!working) return undefined;
    const clock = stopper();
    void pollWhile(() => api.getPanelView({ issueKey }), (v) => isWorking(v.state), {
      everyMs: POLL_EVERY_MS, forMs: POLL_FOR_MS, ...clock,
      onValue: (v) => { setView(v); setLoadError(null); },
    }).then((out) => { if (out.kind === 'timed_out') setStillWorking(stillWorkingNotice(out.error)); });
    return () => clock.stop();
  }, [working, issueKey, pollRound]);

  // Teamwork Graph is read when the ticket opens, on behalf of the viewer. If it fails, the rest stays the same.
  const outside = !view || view.state === 'no_epic' || view.state === 'inactive_project';
  useEffect(() => {
    if (outside || view?.links !== 'not_loaded' || linksAsked.current) return;
    linksAsked.current = true;
    api.loadLinkedEvidence({ issueKey }).then(setLinks, () => setLinks('unavailable'));
  }, [outside, view, issueKey]);

  // answerQuestion rules: IN_PROGRESS and NOT_QUEUED are retried with the same opId; OP_REUSED, with a new one.
  // Once the answer is saved, the block shows Evaluating… right away: the server has already queued the epic.
  const save = async () => {
    if (!draft.opId || !canSave(draft)) return;
    const text = draft.text.trim();
    dispatch({ t: 'saving' });
    const out = await saveAnswerWithRetry({
      save: (opId) => api.saveAnswer({ issueKey, text, opId }),
      newOpId: () => newOpId(),
      sleep: (ms) => new Promise<void>((resolve) => { setTimeout(resolve, ms); }),
    }, draft.opId);
    if (!out.ok) { dispatch({ t: 'failed', error: errorText(out.error), opId: out.opId }); return; }
    dispatch({ t: 'saved', ledgerId: out.ledgerId });
    setView((v) => (v ? queuedAfterSave(v) : v));
    void load();
  };

  const evaluate = async () => {
    setEvaluating(true);
    setActionError(null);
    try {
      await api.evaluateNow({ issueKey });
      await load();
    } catch (e) {
      setActionError(errorText(e));
    } finally {
      setEvaluating(false);
    }
  };

  if (loadError && !view) {
    return (
      <SectionMessage appearance="error" actions={[<SectionMessageAction key="retry" onClick={() => { void load(); }}>Try again</SectionMessageAction>]}>
        <Text>{loadError}</Text>
      </SectionMessage>
    );
  }
  if (!view) return <Spinner label="Loading" />;

  const notice = panelNotice(view);
  const action = evaluateAction(view);
  const mode = answerMode(view);
  const shownLinks: Links = links ?? view.links;

  return (
    <Stack space="space.200">
      {/* Result: what still needs proof goes first */}
      <Stack space="space.075">
        <Inline space="space.100" alignBlock="center" shouldWrap>
          <StatusLozenge status={headerLozenge(view)} />
          {view.epic ? <Text size="small" color="color.text.subtle">{view.epic.key} {view.epic.name}</Text> : null}
        </Inline>
        {view.isSample ? <Text size="small" color="color.text.subtlest">{SAMPLE_NOTICE}</Text> : null}
        {notice ? (
          <SectionMessage
            appearance={notice.appearance}
            actions={view.state === 'error'
              ? [<SectionMessageAction key="again" onClick={() => { void evaluate(); }}>Try again</SectionMessageAction>]
              : stillWorking
                ? [<SectionMessageAction key="refresh" onClick={() => { setPollRound((n) => n + 1); void load(); }}>Refresh</SectionMessageAction>]
                : undefined}
          >
            <Text>{notice.text}</Text>
            {stillWorking ? (
              <Text size="small" color={stillWorking.appearance === 'error' ? 'color.text.danger' : 'color.text.subtle'}>{stillWorking.text}</Text>
            ) : null}
          </SectionMessage>
        ) : null}
        {view.reason && !outside ? <Text>{view.reason}</Text> : null}
      </Stack>

      {/* The question and the box to answer it */}
      {mode !== 'none' ? (
        <Stack space="space.100">
          {view.questions.map((q) => <Text key={q.id} weight="bold">{q.text}</Text>)}
          {mode === 'answer' ? (
            <Stack space="space.100">
              <Label labelFor="ul-answer">Your answer</Label>
              <TextArea
                id="ul-answer"
                value={draft.text}
                minimumRows={6}
                isDisabled={draft.saving}
                onChange={(e) => dispatch({ t: 'type', text: String(e.target.value ?? '') })}
              />
              <Inline space="space.100" shouldWrap>
                <LoadingButton appearance="primary" isLoading={draft.saving} isDisabled={!canSave(draft)} onClick={() => { void save(); }}>
                  Save answer
                </LoadingButton>
                {view.isSample && view.sampleAnswer ? (
                  <Button isDisabled={draft.saving} onClick={() => dispatch({ t: 'use_sample', text: view.sampleAnswer ?? '' })}>Use sample answer</Button>
                ) : null}
              </Inline>
              <Text size="small" color="color.text.subtle">Posted as your Jira comment. Saved with today's date, in UTC.</Text>
              {draft.error ? <Text color="color.text.danger">{draft.error}</Text> : null}
            </Stack>
          ) : (
            <Text size="small" color="color.text.subtle">Only people who can comment on this ticket can answer here.</Text>
          )}
        </Stack>
      ) : null}
      {draft.savedLedgerId !== null ? (
        <SectionMessage appearance="success" title="Saved to the ledger">
          <Text>Entry {entryNumber(draft.savedLedgerId)}, with today's date.</Text>
        </SectionMessage>
      ) : null}
      {view.hoursHint ? <SectionMessage appearance="warning"><Text>{view.hoursHint}</Text></SectionMessage> : null}

      {/* The four tests, with their quote and source */}
      {view.tests.length > 0 ? (
        <Stack space="space.100">
          <Heading size="xxsmall">IRS four-part test</Heading>
          {view.tests.map((t) => <TestRow key={t.key} test={t} />)}
          {view.truncated ? <Text size="small" color="color.text.subtle">This epic is long: part of it did not fit in one evaluation.</Text> : null}
        </Stack>
      ) : null}

      {/* Linked evidence, from Teamwork Graph */}
      {!outside ? <LinkedEvidence links={shownLinks} /> : null}

      {/* Ledger of this ticket */}
      {!outside ? (
        <Stack space="space.100">
          <Heading size="xxsmall">Ledger, this ticket</Heading>
          <LedgerList rows={view.ledger} empty="Nothing saved for this ticket yet." />
          {view.ledger.length > 0 ? <Text size="small" color="color.text.subtlest">{LEDGER_FOOTNOTE}</Text> : null}
        </Stack>
      ) : null}

      {action && view.state !== 'error' ? (
        <Inline>
          <LoadingButton isLoading={evaluating} onClick={() => { void evaluate(); }}>{action.label}</LoadingButton>
        </Inline>
      ) : null}
      {actionError ? <Text color="color.text.danger">{actionError}</Text> : null}
    </Stack>
  );
}

function LinkedEvidence({ links }: { links: Links }) {
  const s = linksSection(links);
  return (
    <Stack space="space.100">
      <Heading size="xxsmall">Linked evidence, from Teamwork Graph</Heading>
      {s.kind === 'loading' ? <Spinner size="small" label="Loading linked evidence" /> : null}
      {s.kind === 'message' ? <Text size="small" color="color.text.subtle">{s.text}</Text> : null}
      {s.kind === 'list' ? (
        <Stack space="space.075">
          {s.items.map((i) => (
            <Text key={i.key} size="small">{i.url ? <Link href={i.url} openNewTab>{i.text}</Link> : i.text}</Text>
          ))}
          <Text size="small" color="color.text.subtlest">A linked pull request is a hint, not proof. It sharpens the question.</Text>
        </Stack>
      ) : null}
    </Stack>
  );
}

function App() {
  const context = useProductContext();
  const issueKey = (context?.extension as { issue?: { key?: string } } | undefined)?.issue?.key;
  if (!context) return <Spinner label="Loading" />;
  if (!issueKey) return <Text>Open a Jira ticket to see its proof.</Text>;
  return <Panel issueKey={issueKey} />;
}

ForgeReconciler.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
