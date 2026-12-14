import { describe, expect, it } from 'vitest';
import { STARTUP_ERROR, downloadArgs, fileFromExport, readStartup, withBom } from '../../src/frontend/download/csvFile';

const BOM = String.fromCharCode(0xfeff);

describe('csv file helpers', () => {
  it('adds a byte order mark once, so spreadsheets read UTF-8', () => {
    expect(withBom('a,b')).toBe(`${BOM}a,b`);
    expect(withBom(`${BOM}a,b`)).toBe(`${BOM}a,b`);
  });

  it('prepends the BOM to the CSV from exportCsv and keeps its file name as it is', () => {
    expect(fileFromExport({ filename: 'section-g-FY2026-DRAFT.csv', csv: '49(a) EIN,49(b) Business code\n' }))
      .toEqual({ filename: 'section-g-FY2026-DRAFT.csv', csv: `${BOM}49(a) EIN,49(b) Business code\n` });
    expect(fileFromExport({ filename: 'Section G: FY2026.csv', csv: 'a' }).filename).toBe('Section G: FY2026.csv');
  });

  it('reads mode and year from the context the modal was opened with', () => {
    expect(downloadArgs({ extension: { modal: { mode: 'sample', fiscalYear: 2026 } } })).toEqual({ mode: 'sample', fiscalYear: 2026 });
    expect(downloadArgs({ extension: { modal: { mode: 'x', fiscalYear: 2026 } } })).toBeNull();
    expect(downloadArgs({})).toBeNull();
    expect(downloadArgs(undefined)).toBeNull();
  });
});

describe('readStartup: how the download window starts', () => {
  it('says the export could not start, and offers to try again, when the context cannot be read', async () => {
    const s = await readStartup(() => Promise.reject(new Error('bridge timeout')));
    expect(s).toEqual({ kind: 'error', text: STARTUP_ERROR });
    expect(STARTUP_ERROR).toBe('The export could not start. Try again.');
  });

  it('prepares the file when it was opened as a modal with mode and year', async () => {
    expect(await readStartup(async () => ({ extension: { modal: { mode: 'real', fiscalYear: 2026 } } })))
      .toEqual({ kind: 'modal', args: { mode: 'real', fiscalYear: 2026 } });
  });

  it('waits for the page to send mode and year when it runs inside a frame', async () => {
    expect(await readStartup(async () => ({ extension: {} }))).toEqual({ kind: 'frame' });
  });
});
