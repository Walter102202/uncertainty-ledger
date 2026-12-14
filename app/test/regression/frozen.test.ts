import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const dir = join(__dirname, '..', '..', 'src', 'regression');
const sha = (p: string) => createHash('sha256').update(readFileSync(p)).digest('hex');
const frozen = JSON.parse(readFileSync(join(dir, 'frozen-hashes.json'), 'utf8')) as {
  cases: Record<string, string>; sheet: string; prompt: string;
};

describe('frozen regression material', () => {
  it('each copied case has the hash of commit 9fcf140', () => {
    expect(Object.keys(frozen.cases)).toHaveLength(10);
    for (const [file, hash] of Object.entries(frozen.cases)) {
      expect(sha(join(dir, 'cases', file)), file).toBe(hash);
    }
  });

  it('the answer sheet and the original prompt are the frozen ones', () => {
    expect(sha(join(dir, 'hoja-de-respuestas.json'))).toBe(frozen.sheet);
    expect(sha(join(dir, 'prompt-original.md'))).toBe(frozen.prompt);
  });

  it('sheet.json has the answer sheet verdict for each case', () => {
    const hoja = JSON.parse(readFileSync(join(dir, 'hoja-de-respuestas.json'), 'utf8')) as { id: string; veredicto: string }[];
    const sheet = JSON.parse(readFileSync(join(dir, 'sheet.json'), 'utf8')) as Record<string, string>;
    expect(Object.keys(sheet).sort()).toEqual(Object.keys(frozen.cases).map((f) => f.replace('.json', '')).sort());
    for (const r of hoja) expect(sheet[r.id], r.id).toBe(r.veredicto);
    expect(sheet['caso-08']).toBeDefined();
  });
});
