// App page (jira:globalPage): at the top, what still needs proof and why it matters; then the Ledger and Section G tabs.
import React, { useCallback, useEffect, useReducer, useRef } from 'react';
import ForgeReconciler, {
  Box, Button, ButtonGroup, Inline, SectionMessage, SectionMessageAction, Spinner, Stack, Tab, TabList, TabPanel, Tabs, Text,
} from '@forge/react';
import type { Mode } from '../../core/types';
import { api } from '../shared/bridge';
import { SAMPLE_NOTICE } from '../shared/labels';
import { pageHeadline, showModeSwitch } from '../shared/pageLogic';
import { INITIAL_PAGE, type Settled, isShown, pageData } from '../shared/pageState';
import { LedgerTab } from './LedgerTab';
import { SectionGTab } from './SectionGTab';

const settle = <T,>(r: PromiseSettledResult<T>): Settled<T> => (r.status === 'fulfilled' ? { ok: true, value: r.value } : { ok: false, error: r.reason });

function Page() {
  const [data, dispatch] = useReducer(pageData, INITIAL_PAGE);
  const { ledger, sectionG, ledgerError, sectionGError } = data;
  // Each load has its own number: if the answer of another load (another mode) arrives late, it is dropped.
  const lastReq = useRef(INITIAL_PAGE.req);
  const shown = useRef(data);
  shown.current = data;

  // With no mode, the server picks: sample data if there is only sample data; otherwise, real data.
  const load = useCallback(async (m: Mode | undefined, req: number) => {
    const arg = m ? { mode: m } : {};
    const [l, g] = await Promise.allSettled([api.getLedgerView(arg), api.getSectionGView(arg)]);
    dispatch({ t: 'loaded', req, ledger: settle(l), sectionG: settle(g) });
  }, []);

  useEffect(() => { void load(undefined, INITIAL_PAGE.req); }, [load]);

  const reload = useCallback(async () => {
    const req = ++lastReq.current;
    dispatch({ t: 'reload', req });
    await load(shown.current.mode, req);
  }, [load]);

  // Switching mode clears the previous mode's data before loading: no amounts or errors from another mode.
  const switchTo = (m: Mode) => {
    if (isShown(data, m)) return;
    const req = ++lastReq.current;
    dispatch({ t: 'switch', mode: m, req });
    void load(m, req);
  };

  if (!ledger) {
    if (ledgerError) {
      return (
        <SectionMessage appearance="error" actions={[<SectionMessageAction key="r" onClick={() => { void reload(); }}>Try again</SectionMessageAction>]}>
          <Text>{ledgerError}</Text>
        </SectionMessage>
      );
    }
    return <Spinner label="Loading" />;
  }

  const headline = pageHeadline(ledger, sectionG);
  const shownMode = ledger.mode;

  return (
    <Stack space="space.300">
      <Inline space="space.200" alignBlock="center" spread="space-between" shouldWrap>
        {/* Jira already shows "Uncertainty Ledger" as the page title: only the company and the year go here */}
        <Text color="color.text.subtle">{ledger.entityName || 'Your company'} · FY{ledger.fiscalYear}</Text>
        {showModeSwitch(ledger) ? (
          <ButtonGroup label="Data shown">
            <Button isSelected={shownMode === 'sample'} onClick={() => switchTo('sample')}>Sample data</Button>
            <Button isSelected={shownMode === 'real'} onClick={() => switchTo('real')}>Your data</Button>
          </ButtonGroup>
        ) : null}
      </Inline>

      {/* The problem first: what still needs proof and why it matters, before the numbers */}
      <SectionMessage appearance={headline.appearance} title={headline.title}>
        <Stack space="space.050">
          {headline.lines.map((line) => <Text key={line}>{line}</Text>)}
        </Stack>
      </SectionMessage>
      {shownMode === 'sample' && ledger.setup === 'ready' ? <Text size="small" color="color.text.subtlest">{SAMPLE_NOTICE}</Text> : null}

      <Tabs id="ul-page-tabs">
        <TabList>
          <Tab>Ledger</Tab>
          <Tab>Section G</Tab>
        </TabList>
        {/* The tabs leave no space under their line: the Box adds it (checked 2026-12-12) */}
        <TabPanel>
          <Box paddingBlockStart="space.300">
            <LedgerTab view={ledger} onChanged={reload} />
          </Box>
        </TabPanel>
        <TabPanel>
          <Box paddingBlockStart="space.300">
            {sectionG ? <SectionGTab view={sectionG} onChanged={reload} /> : (
              <SectionMessage appearance={sectionGError ? 'error' : 'information'}
                actions={[<SectionMessageAction key="r" onClick={() => { void reload(); }}>Try again</SectionMessageAction>]}>
                <Text>{sectionGError ?? 'The Section G table is not ready yet.'}</Text>
              </SectionMessage>
            )}
          </Box>
        </TabPanel>
      </Tabs>
    </Stack>
  );
}

ForgeReconciler.render(
  <React.StrictMode>
    <Page />
  </React.StrictMode>,
);
