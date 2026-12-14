// The manifest, checked without a Forge session: the same validators `forge lint` uses for the manifest (@forge/manifest 13.10.0,
// the version CLI 16.1.0 ships) and the app's own rules that those validators do not know.
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { vi, beforeAll, describe, expect, it } from 'vitest';

// @forge/llm looks for the Forge runtime when imported (src/adapters/forge/llm.ts imports it): outside Forge it is mocked
vi.mock('@forge/llm', () => ({ chat: vi.fn(), list: vi.fn() }));
import { validate } from '@forge/manifest';
import { QUEUE_KEY } from '../../src/adapters/forge/queue';
import * as entry from '../../src/entry/index';

const APP = fileURLToPath(new URL('../..', import.meta.url));
const MANIFEST = join(APP, 'manifest.yml');

interface Fn { key: string; handler: string; timeoutSeconds?: number }
interface UiModule { key: string; resource: string; resolver?: { function: string }; render?: string; title: string; label?: string; dynamicProperties?: { function: string } }
interface Manifest {
  app: { id: string; runtime: { name: string } };
  modules: {
    function: Fn[];
    'jira:issueContext': UiModule[]; 'jira:globalPage': UiModule[]; 'jira:adminPage': UiModule[];
    trigger: { key: string; function: string; events: string[] }[];
    scheduledTrigger: { key: string; function: string; interval: string }[];
    consumer: { key: string; queue: string; function: string }[];
    llm: { key: string; model: string[] }[];
    sql: { key: string; engine: string }[];
  };
  resources: { key: string; path: string }[];
  permissions: { scopes: string[] };
}

let m: Manifest;
let errors: unknown[];

beforeAll(async () => {
  const result = await validate(false, MANIFEST);
  errors = result.errors ?? [];
  m = result.manifestObject?.typedContent as unknown as Manifest;
}, 60_000);

const fn = (key: string): Fn => {
  const f = m.modules.function.find((x) => x.key === key);
  if (!f) throw new Error(`no function ${key}`);
  return f;
};
/** The exported name in src/entry/index.ts that a manifest function points to */
const exportOf = (key: string): string => {
  const match = /^entry\/index\.([A-Za-z0-9_]+)$/.exec(fn(key).handler);
  if (!match) throw new Error(`${key}: handler ${fn(key).handler} is not in src/entry/index.ts`);
  return match[1]!;
};
const filesUnder = (dir: string): string[] => readdirSync(dir).flatMap((f) => {
  const p = join(dir, f);
  return statSync(p).isDirectory() ? filesUnder(p) : [p];
});
/** The resolvers the UI calls in that folder: api.<name>( in UI Kit and invoke('<name>' in Custom UI */
const calledIn = (dir: string): string[] => [...new Set(filesUnder(dir).filter((f) => /\.tsx?$/.test(f)).flatMap((f) => {
  const src = readFileSync(f, 'utf8');
  return [...src.matchAll(/\bapi\.([A-Za-z]+)\(/g), ...src.matchAll(/\binvoke\(\s*'([A-Za-z]+)'/g)].map((x) => x[1]!);
}))].sort();

describe('manifest.yml', () => {
  it('passes the Forge manifest validators with no errors', () => {
    expect(errors).toEqual([]);
    expect(m).toBeDefined();
  });

  it('uses a Node runtime that Forge supports', () => {
    expect(['nodejs26.x', 'nodejs24.x', 'nodejs22.x']).toContain(m.app.runtime.name);
  });

  it('every function key has at most 23 characters and points to an exported function of src/entry/index.ts', () => {
    for (const f of m.modules.function) {
      expect(f.key.length, f.key).toBeLessThanOrEqual(23);
      expect(typeof (entry as Record<string, unknown>)[exportOf(f.key)], f.key).toBe('function');
    }
  });

  it('the three screens are UI Kit, each with its own resolver function', () => {
    const screens: [UiModule[], string, keyof typeof entry.RESOLVERS_BY_FUNCTION][] = [
      [m.modules['jira:issueContext'], 'src/frontend/panel/index.tsx', 'panel'],
      [m.modules['jira:globalPage'], 'src/frontend/page/index.tsx', 'page'],
      [m.modules['jira:adminPage'], 'src/frontend/admin/index.tsx', 'admin'],
    ];
    for (const [mods, path, handler] of screens) {
      expect(mods).toHaveLength(1);
      const mod = mods[0]!;
      expect(mod.render).toBe('native');
      expect(m.resources.find((r) => r.key === mod.resource)?.path).toBe(path);
      expect(exportOf(mod.resolver!.function)).toBe(handler);
    }
    expect(m.modules['jira:issueContext'][0]!.label).toBeTruthy();
  });

  it('the ticket block shows its status lozenge while closed (dynamicProperties)', () => {
    expect(exportOf(m.modules['jira:issueContext'][0]!.dynamicProperties!.function)).toBe('issueStatus');
  });

  it('every resolver a screen calls is served by the function of that screen', () => {
    const served = (moduleType: 'jira:issueContext' | 'jira:globalPage' | 'jira:adminPage') =>
      Object.keys(entry.RESOLVERS_BY_FUNCTION[exportOf(m.modules[moduleType][0]!.resolver!.function) as 'panel' | 'page' | 'admin']);
    const front = join(APP, 'src/frontend');
    expect(calledIn(join(front, 'panel')).filter((n) => !served('jira:issueContext').includes(n))).toEqual([]);
    expect(calledIn(join(front, 'page')).filter((n) => !served('jira:globalPage').includes(n))).toEqual([]);
    expect(calledIn(join(front, 'admin')).filter((n) => !served('jira:adminPage').includes(n))).toEqual([]);
    // The download is a Custom UI modal opened by the Section G tab: it uses the global page resolver
    expect(calledIn(join(front, 'download'))).toEqual(['exportCsv']);
    expect(served('jira:globalPage')).toContain('exportCsv');
    // And the scan does find calls, so a name error cannot make the check pass with nothing found
    expect(calledIn(join(front, 'panel')).length).toBeGreaterThan(0);
  });

  it('the CSV download is a Custom UI resource with its page in src/frontend/download/static', () => {
    const download = m.resources.find((r) => r.key === 'download');
    expect(download?.path).toBe('src/frontend/download/static');
    expect(existsSync(join(APP, download!.path, 'index.html'))).toBe(true);
    expect(readFileSync(join(APP, download!.path, 'index.html'), 'utf8')).toContain('src="main.js"');
  });

  it('Jira events go to one trigger, app lifecycle to another', () => {
    const jira = m.modules.trigger.find((t) => exportOf(t.function) === 'jiraEvents');
    expect(jira?.events.sort()).toEqual([
      'avi:jira:commented:issue', 'avi:jira:created:worklog', 'avi:jira:deleted:comment', 'avi:jira:deleted:issue', 'avi:jira:deleted:worklog',
      'avi:jira:updated:issue', 'avi:jira:updated:worklog',
    ]);
    const life = m.modules.trigger.find((t) => exportOf(t.function) === 'appLifecycle');
    expect(life?.events.sort()).toEqual(['avi:forge:installed:app', 'avi:forge:upgraded:app']);
    expect(m.modules.trigger).toHaveLength(2);
  });

  it('one hourly scheduled trigger', () => {
    expect(m.modules.scheduledTrigger.map((s) => [s.interval, exportOf(s.function)])).toEqual([['hour', 'hourly']]);
  });

  it('the queue consumer listens to the queue the adapter pushes to, with the 900 s maximum', () => {
    expect(m.modules.consumer).toHaveLength(1);
    const c = m.modules.consumer[0]!;
    expect(c.queue).toBe(QUEUE_KEY);
    expect(exportOf(c.function)).toBe('queueConsumer');
    expect(fn(c.function).timeoutSeconds).toBe(900);
  });

  it('declares the llm module for Claude and the sql module', () => {
    // The keys from the doc examples (llm-app, main): the client does not use them, but this way nothing depends on Forge accepting others
    expect(m.modules.llm.map((l) => [l.key, l.model])).toEqual([['llm-app', ['claude']]]);
    expect(m.modules.sql.map((s) => [s.key, s.engine])).toEqual([['main', 'mysql']]);
  });

  it('asks for the three Jira scopes and the three read-only graph scopes, no restricted comments', () => {
    expect([...m.permissions.scopes].sort()).toEqual([
      'read:graph:deployment:external', 'read:graph:issue:jira', 'read:graph:pull-request:external',
      'read:jira-user', 'read:jira-work', 'write:jira-work',
    ]);
  });

  it('declares the Rovo agent with its two read-only actions, each wired to an exported handler', () => {
    const raw = readFileSync(MANIFEST, 'utf8');
    expect(raw).toContain('rovo:agent:');
    expect(raw).toContain('prompt: resource:rovo-prompt;agent-prompt.md');
    for (const [fn, handler] of [['rovo-proof-status', 'entry/index.proofStatusAction'], ['rovo-open-questions', 'entry/index.openQuestionsAction']]) {
      expect(raw).toContain(`function: ${fn}`);
      expect(raw).toContain(`handler: ${handler}`);
    }
    expect(raw.match(/actionVerb: GET/g)).toHaveLength(2);
  });

  it('has no egress, no remotes and no web triggers, so it stays "Runs on Atlassian"', () => {
    const raw = readFileSync(MANIFEST, 'utf8');
    for (const word of ['external:', 'remotes:', 'webtrigger:', 'endpoint:', 'providers:']) expect(raw).not.toContain(word);
    expect(dirname(MANIFEST)).toBe(APP.replace(/[\\/]$/, ''));
  });
});
