import { Lozenge } from '@forge/react';
import type { Status } from './labels';

export function StatusLozenge({ status }: { status: Status | null }) {
  if (!status) return null;
  return <Lozenge appearance={status.appearance} isBold={status.appearance === 'success'}>{status.text}</Lozenge>;
}
