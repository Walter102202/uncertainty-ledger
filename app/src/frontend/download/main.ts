// Minimal Custom UI resource to download the Section G CSV. UI Kit does not allow downloads; the Custom UI
// iframe has `allow-downloads`. The Section G tab shows it in a <Frame resource="download" />: the Custom UI modal
// does not open from UI Kit (checked on a demo site, 2026-12-09). The Frame posts 'ul.export.ready' and receives 'ul.export'
// with { mode, fiscalYear }. The modal path stays in case it is ever opened that way.
// Bundled into static/main.js before deploying.
import { events, invoke, view } from '@forge/bridge';
import type { Mode } from '../../core/types';
import { errorText } from '../shared/errors';
import { downloadArgs, fileFromExport, readStartup } from './csvFile';

// The app's tsconfig has no DOM lib (the rest of the code runs in Node). This is all this page uses.
interface El { textContent: string | null; hidden: boolean; disabled: boolean; addEventListener(type: 'click', f: () => void): void }
interface Anchor { href: string; download: string; click(): void; remove(): void }
declare const document: { getElementById(id: string): El | null; createElement(tag: 'a'): Anchor; body: { appendChild(n: Anchor): void } };

const el = (id: string): El => {
  const e = document.getElementById(id);
  if (!e) throw new Error(`missing #${id}`);
  return e;
};

let file: { filename: string; csv: string } | null = null;

async function prepare(args: { mode: Mode; fiscalYear: number }) {
  el('status').textContent = 'Preparing the file…';
  try {
    const r = await invoke('exportCsv', args) as { filename: string; csv: string };
    file = fileFromExport(r);
    el('status').textContent = 'The file is ready.';
    el('name').textContent = file.filename;
    el('download').disabled = false;
  } catch (e) {
    el('status').textContent = errorText(e);
    el('retry').hidden = false;
  }
}

/** The download starts from the click, inside the user gesture, as the iframe sandbox requires. */
function download() {
  if (!file) return;
  const url = URL.createObjectURL(new Blob([file.csv], { type: 'text/csv;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = file.filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
  el('status').textContent = 'Downloaded. You can close this window.';
}

let listening = false;

/** Starts, and starts again with Try again: if the context cannot be read or exportCsv fails, it says so and offers a retry. */
async function begin() {
  el('retry').hidden = true;
  el('status').textContent = 'Preparing the file…';
  const s = await readStartup(() => view.getContext());
  if (s.kind === 'error') { el('status').textContent = s.text; el('retry').hidden = false; return; }
  if (s.kind === 'modal') { await prepare(s.args); return; }
  el('close').hidden = true;   // inside a Frame there is no modal to close
  if (!listening) {
    listening = true;
    await events.on('ul.export', (payload: unknown) => {
      const a = downloadArgs({ extension: { modal: payload } });
      if (a) void prepare(a);
    });
  }
  // Signal that it is listening: the UI Kit block answers with 'ul.export' and { mode, fiscalYear }.
  await events.emit('ul.export.ready');
}

el('download').addEventListener('click', download);
el('close').addEventListener('click', () => { void view.close(); });
el('retry').addEventListener('click', () => { void begin(); });
void begin();
