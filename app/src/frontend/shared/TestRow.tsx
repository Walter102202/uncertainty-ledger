import { Inline, Lozenge, Stack, Text } from '@forge/react';
import type { PanelView } from '../../core/types';
import { testLine } from './panelLogic';

/** One of the four IRS tests: mark, name, the quote that supports it and its source. */
export function TestRow({ test }: { test: PanelView['tests'][number] }) {
  const l = testLine(test);
  return (
    <Inline space="space.100" alignBlock="start">
      <Lozenge appearance={l.appearance}>{l.mark}</Lozenge>
      <Stack space="space.025">
        <Text weight="bold">{l.label}</Text>
        {l.quote ? <Text size="small"><Text as="em">“{l.quote}”</Text>{l.source ? ` ${l.source}` : ''}</Text> : null}
        {l.detail ? <Text size="small" color="color.text.subtle">{l.detail}</Text> : null}
        {l.backedBy ? <Text size="small" color="color.text.subtle">{l.backedBy}</Text> : null}
      </Stack>
    </Inline>
  );
}
