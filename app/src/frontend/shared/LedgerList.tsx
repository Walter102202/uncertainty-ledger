import { Stack, Text } from '@forge/react';
import type { LedgerRowView } from '../../core/types';
import { ledgerLine } from './ledgerLines';

/** The latest ledger rows, each with its hash and the previous row's hash. */
export function LedgerList({ rows, empty }: { rows: LedgerRowView[]; empty: string }) {
  if (rows.length === 0) return <Text size="small" color="color.text.subtle">{empty}</Text>;
  return (
    <Stack space="space.150">
      {rows.map((r) => {
        const l = ledgerLine(r);
        return (
          <Stack key={r.id} space="space.025">
            <Text size="small" weight="semibold">{l.title}</Text>
            <Text size="small" maxLines={3}>{l.text}</Text>
            <Text size="small" color="color.text.subtlest">{l.hashes}</Text>
            {l.note ? <Text size="small" color="color.text.warning">{l.note}</Text> : null}
          </Stack>
        );
      })}
    </Stack>
  );
}
