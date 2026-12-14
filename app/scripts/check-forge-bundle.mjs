// Builds the app with the same webpack as the installed Forge CLI (backend and the three UI Kit screens), with no login and no upload.
// It shows before `forge deploy` whether the bundle fails (for example, "TypeScript emitted no output" with noEmit in tsconfig).
// Usage: npm run check:bundle. Needs the Forge CLI installed with npm -g. Leaves the output in the system temp folder.
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const app = join(dirname(fileURLToPath(import.meta.url)), '..');
const root = spawnSync('npm', ['root', '-g'], { encoding: 'utf8', shell: true }).stdout.trim();
const bundler = join(root, '@forge', 'cli', 'node_modules', '@forge', 'bundler', 'out');
if (!existsSync(bundler)) {
  console.error(`Cannot find the Forge CLI bundler at ${bundler}. Install @forge/cli with npm -g.`);
  process.exit(2);
}
const load = (f) => import(pathToFileURL(join(bundler, f)).href);
const { getCommonWebpackConfig } = await load('config/common.js');
const { getNativeUiBuildConfig } = await load('config/nativeui.js');
const { getCompiler } = await load('webpack.js');
const out = join(tmpdir(), 'ul-forge-bundle-check');

function run(name, config) {
  return new Promise((resolve) => getCompiler(config).run((err, stats) => {
    if (err) { console.error(`${name}: ${err.message}`); return resolve(false); }
    const info = stats.toJson({ all: false, errors: true });
    for (const e of info.errors ?? []) console.error(`${name}: ${e.message.split('\n').slice(0, 6).join('\n')}`);
    console.log(`${name}: ${stats.hasErrors() ? 'FAILED' : 'OK'}`);
    resolve(!stats.hasErrors());
  }));
}

// Backend: the same as the CLI's NodeBundler (CommonJS .cjs output, target node18)
const backend = getCommonWebpackConfig({ appDirectory: app, entryPoints: [{ name: 'entry/index', path: join(app, 'src', 'entry', 'index.ts') }] });
backend.target = 'node18';
backend.output.filename = '[name].cjs';
backend.output.path = join(out, 'backend');
backend.module.rules.push({ test: /\.m?js$/, resolve: { fullySpecified: false } });

process.chdir(app);
const results = [await run('backend', backend)];
for (const screen of ['panel', 'page', 'admin']) {
  const ui = getNativeUiBuildConfig([{ name: screen, path: join(app, 'src', 'frontend', screen, 'index.tsx') }], undefined, false);
  ui.output.path = join(out, screen);
  results.push(await run(screen, ui));
}
process.exit(results.every(Boolean) ? 0 : 1);
