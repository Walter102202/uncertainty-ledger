import { existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { DOWNLOAD_MAIN, buildDownload } from '../../scripts/build-download.mjs';

const APP = fileURLToPath(new URL('../..', import.meta.url));

describe('npm run build:download: the Custom UI page of the CSV download', () => {
  it('is the npm script the deploy steps run', () => {
    const pkg = JSON.parse(readFileSync(join(APP, 'package.json'), 'utf8')) as { scripts: Record<string, string> };
    expect(pkg.scripts['build:download']).toBe('node scripts/build-download.mjs');
  });

  it('writes main.js next to the index.html that loads it', () => {
    expect(DOWNLOAD_MAIN.replace(/\\/g, '/')).toMatch(/src\/frontend\/download\/static\/main\.js$/);
  });

  it('bundles main.ts and @forge/bridge into one browser script, with no import left', async () => {
    const out = join(mkdtempSync(join(tmpdir(), 'ul-download-')), 'main.js');
    await buildDownload(out);
    const js = readFileSync(out, 'utf8');
    expect(js).not.toMatch(/^\s*(import|export)\s/m);
    expect(js).not.toContain('require(');
    expect(js).toContain('exportCsv');
    expect(js).toContain('ul.export.ready');
    expect(js.length).toBeGreaterThan(5_000);
  }, 60_000);

  it('the main.js in the repo is the one the current sources build (run `npm run build:download` after changing them)', async () => {
    const out = join(mkdtempSync(join(tmpdir(), 'ul-download-')), 'main.js');
    await buildDownload(out);
    const lf = (s: string) => s.split(String.fromCharCode(13, 10)).join(String.fromCharCode(10));
    expect(existsSync(DOWNLOAD_MAIN), 'src/frontend/download/static/main.js is missing: run npm run build:download').toBe(true);
    expect(lf(readFileSync(DOWNLOAD_MAIN, 'utf8')) === lf(readFileSync(out, 'utf8')), 'main.js is stale: run npm run build:download').toBe(true);
  }, 60_000);
});
