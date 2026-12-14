import type { FrozenTable, Money, SectionGTable } from '../types';

const HEADER = [
  '49(a) EIN', '49(b) Business code', '49(c) Business component', '49(d) Type', '49(e) Software type',
  '49(f) Information sought', '50 Direct research wages', '51 Direct supervision wages',
  '52 Direct support wages', '53 Total wages', '54 Supplies', '55 Computer rental', '56 Contract research',
  'Proof status', 'Dated records',
].join(',');

function csvText(text: string): string {
  const safe = /^[=+@\t\r-]/.test(text) ? "'" + text : text;
  return /[",\r\n]/.test(safe) ? '"' + safe.replace(/"/g, '""') + '"' : safe;
}

function dollars(cents: number | null): string {
  if (cents === null) return '';
  const abs = Math.abs(cents);
  return (cents < 0 ? '-' : '') + Math.floor(abs / 100) + '.' + String(abs % 100).padStart(2, '0');
}

export function sectionGToCsv(f: FrozenTable | { draft: SectionGTable; entity: FrozenTable['entity'] }): string {
  const t = 'draft' in f ? f.draft : f.table;
  const { ein, businessCode } = f.entity;
  // 49(c) identifies the component; the fixed header has no column for the entity name.
  function line(fields: string[], m: Money, status = '', records: number | null = null): string {
    return [
      ...[ein, businessCode, ...fields].map(csvText),
      dollars(m.researchCents), dollars(m.supervisionCents), dollars(m.supportCents), dollars(m.totalCents),
      '', '', '', csvText(status), records === null ? '' : String(records),
    ].join(',');
  }

  const lines = [HEADER, ...t.rows.map(r => {
    const status = r.state === 'proof' ? 'Proof on file' : 'Needs an answer';
    return line([`${r.epic}: ${r.name}`, r.type49d, r.software49e ?? '', r.infoSought], r, status, r.records);
  })];
  if (t.aggregate) lines.push(line(['Aggregate Business Components', '', '', ''], t.aggregate));
  return lines.join('\r\n');
}
