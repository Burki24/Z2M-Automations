import {spawnSync} from 'node:child_process';
import {readFileSync, writeFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import {dirname, join, resolve} from 'node:path';
import {setTimeout as waitFor} from 'node:timers/promises';

// Explicitly reviewed install steps only. npm ci itself always ignores lifecycles.
const root = fileURLToPath(new URL('../', import.meta.url));

function prepareNodeGypTarExtraction() {
  const rebuildRequire = createRequire(import.meta.resolve('@electron/rebuild'));
  const manifest = rebuildRequire.resolve('node-gyp/package.json');
  if (rebuildRequire(manifest).version !== '11.1.0') {
    throw new Error('Review the tar compatibility adjustment for the updated node-gyp version.');
  }

  // tar 8 accepts a readable input instead of returning a writable stream.
  // Remove this adjustment when the pinned node-gyp includes the upstream fix.
  // https://github.com/nodejs/node-gyp/pull/3396
  const installer = join(dirname(manifest), 'lib', 'install.js');
  const source = readFileSync(installer, 'utf8');
  const before = '              tar.extract({\n                strip: 1,';
  const after = '              (input) => tar.extract({\n                input,\n                strip: 1,';
  if (source.includes(after)) return;
  if (!source.includes(before)) throw new Error('Cannot locate the node-gyp tar extraction to adjust.');
  writeFileSync(installer, source.replace(before, after), 'utf8');
}

export async function prepareTools({platform = process.platform, run = spawnSync, wait = waitFor, report = console.log} = {}) {
  for (const [directory, script, label, attempts] of [
    ['electron', 'install.js', 'Electron', 3]
  ]) {
    const cwd = join(root, 'node_modules', directory);
    for (let attempt = 1; attempt <= attempts; attempt++) {
      report(`Preparing ${label} (attempt ${attempt}/${attempts}).`);
      const result = run(process.execPath, [join(cwd, script)], {cwd, encoding: 'utf8', timeout: 180000, windowsHide: true});
      if (result.stdout) report(result.stdout.trimEnd());
      if (result.stderr) report(result.stderr.trimEnd());
      if (result.error) throw new Error(`${label} setup failed: ${result.error.message}`, {cause: result.error});
      if (result.status === 0) break;
      const transient = /HTTPError: Response code (?:408|429|500|502|503|504)\b|\b(?:ECONNRESET|ETIMEDOUT|EAI_AGAIN|ECONNREFUSED)\b|TypeError: fetch failed/.test(result.stderr ?? '');
      if (!transient || attempt === attempts) throw new Error(`${label} setup failed (exit ${result.status ?? 'unknown'}).`);
      const delay = attempt === 1 ? 1000 : 3000;
      report(`Temporary Electron download failure; retrying in ${delay / 1000} seconds.`);
      await wait(delay);
    }
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    prepareNodeGypTarExtraction();
    await prepareTools();
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
