// Builds src/frontend/download/static/main.js, the Custom UI page that downloads the Section G CSV.
// main.js is kept in the repo, so `forge deploy` from a clean copy includes it. After changing src/frontend/download/
// run `npm run build:download`: the test test/entry/buildDownload.test.ts fails if main.js is out of date.
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const app = join(dirname(fileURLToPath(import.meta.url)), '..');
export const DOWNLOAD_MAIN = join(app, 'src', 'frontend', 'download', 'static', 'main.js');

/** A single script for the browser, with @forge/bridge inside: index.html loads it with <script src="main.js"> */
export async function buildDownload(outfile = DOWNLOAD_MAIN) {
  await build({
    entryPoints: [join(app, 'src', 'frontend', 'download', 'main.ts')],
    outfile,
    bundle: true,
    format: 'iife',
    platform: 'browser',
    target: 'es2020',
    minify: true,
    legalComments: 'none',
    logLevel: 'warning',
  });
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  await buildDownload();
  console.log(`built ${DOWNLOAD_MAIN}`);
}
