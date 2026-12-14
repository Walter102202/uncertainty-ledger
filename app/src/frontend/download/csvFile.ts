// What the download resource needs, without the browser: the file content and the modal arguments.
import type { Mode } from '../../core/types';

const BOM = String.fromCharCode(0xfeff);   // U+FEFF, the byte order mark

/** Excel on Windows reads UTF-8 (’, —) only if the file starts with the byte order mark. */
export function withBom(csv: string): string {
  return csv.startsWith(BOM) ? csv : BOM + csv;
}

/** The file as downloaded: the CSV from exportCsv with the mark in front (sectionGToCsv leaves it out on purpose)
 *  and the exportCsv file name unchanged. */
export function fileFromExport(r: { filename: string; csv: string }): { filename: string; csv: string } {
  return { filename: r.filename, csv: withBom(r.csv) };
}

/** The UI Kit block opens the modal with `context: { mode, fiscalYear }`; it arrives here as `extension.modal`. */
export function downloadArgs(context: unknown): { mode: Mode; fiscalYear: number } | null {
  const modal = (context as { extension?: { modal?: { mode?: unknown; fiscalYear?: unknown } } } | undefined)?.extension?.modal;
  if (!modal) return null;
  const { mode, fiscalYear } = modal;
  if ((mode !== 'sample' && mode !== 'real') || typeof fiscalYear !== 'number') return null;
  return { mode, fiscalYear };
}

export const STARTUP_ERROR = 'The export could not start. Try again.';

export type Startup =
  | { kind: 'modal'; args: { mode: Mode; fiscalYear: number } }
  | { kind: 'frame' }
  | { kind: 'error'; text: string };

/** How the window starts: a modal with its arguments, inside a Frame (waits for 'ul.export'), or an error that can be retried. */
export async function readStartup(getContext: () => Promise<unknown>): Promise<Startup> {
  let context: unknown;
  try {
    context = await getContext();
  } catch {
    return { kind: 'error', text: STARTUP_ERROR };
  }
  const args = downloadArgs(context);
  return args ? { kind: 'modal', args } : { kind: 'frame' };
}
