import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {mkdir, mkdtemp, readFile, rm, writeFile} from 'node:fs/promises';
import {existsSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {spawnSync} from 'node:child_process';
const require = createRequire(import.meta.url);
const {stageRuntimeDependencies} = require('../apps/desktop/runtime-dependencies.cjs');

test('the strict Snap packages the conditional launcher with separate standard and optional browser plugs', async () => {
  const recipe = require('js-yaml').load(await readFile(new URL('../apps/desktop/snap/snapcraft.yaml', import.meta.url), 'utf8'));
  const app = recipe.apps['z2m-automations'];
  assert.equal(recipe.confinement, 'strict');
  assert.equal(app.command, 'bin/launch-z2ma');
  assert.ok(app.plugs.includes('browser-support') && app.plugs.includes('chromium-sandbox'));
  assert.deepEqual(recipe.plugs['browser-support'], {interface: 'browser-support'});
  assert.deepEqual(recipe.plugs['chromium-sandbox'], {interface: 'browser-support', 'allow-sandbox': true});
});

test('the Snap launcher selects Chromium isolation from the actual plug status', {skip: process.platform === 'win32'}, async t => {
  const directory = await mkdtemp(join(tmpdir(), 'z2ma-snap-launch-'));
  t.after(() => rm(directory, {recursive: true, force: true}));
  const bin = join(directory, 'usr/lib/z2m-automations');
  await mkdir(bin, {recursive: true});
  await writeFile(join(bin, 'Z2M-Automations'), "#!/bin/sh\nprintf '%s\\n' \"$@\"\n", {mode: 0o755});
  await writeFile(join(directory, 'snapctl'), '#!/bin/sh\n[ "$*" = "is-connected chromium-sandbox" ] || exit 2\nexit "$TEST_PLUG_STATUS"\n', {mode: 0o755});
  const launcher = new URL('../apps/desktop/snap/launch.sh', import.meta.url);
  const appArgs = ['--smoke-test', 'separate argument'];
  for (const [status, flag, exit] of [[0, '--disable-setuid-sandbox', 0], [1, '--no-sandbox', 0], [2, null, 2]]) {
    const result = spawnSync('/bin/sh', [launcher.pathname, ...appArgs], {encoding: 'utf8',
      env: {...process.env, SNAP: directory, PATH: directory + ':' + process.env.PATH, TEST_PLUG_STATUS: String(status)}});
    assert.equal(result.status, exit, result.stderr);
    assert.equal(result.stdout, flag ? [flag, ...appArgs, ''].join('\n') : '');
  }
});

test('packaging matchers support modern filters while legacy ASAR callers retain their function API', () => {
  const builder = createRequire(require.resolve('app-builder-lib'));
  const universal = createRequire(builder.resolve('@electron/universal'));
  for (const consumer of [builder, universal]) {
    const {Minimatch, minimatch} = consumer('minimatch');
    const filter = new Minimatch('**/*.{js,json}', {dot: true});
    assert.equal(filter.match('resources/.settings/config.json'), true);
    assert.equal(filter.match('resources/Daten/Grüße.js'), true);
    assert.equal(filter.match('resources/config.png'), false);
    assert.equal(minimatch('native/addon.node', '*.node', {matchBase: true}), true);
    assert.equal(minimatch('native/addon.txt', '*.node', {matchBase: true}), false);
  }
  const legacyAsar = createRequire(builder.resolve('@electron/asar'));
  const legacyMatcher = legacyAsar('minimatch');
  assert.equal(typeof legacyMatcher, 'function', 'the security override must not replace the older callable API');
  assert.equal(legacyMatcher('resources/config.json', '**/*.json'), true);
});

test('legacy ASAR packagers discover nested files with the audited glob', {timeout: 10000}, async t => {
  const directory = await mkdtemp(join(tmpdir(), 'z2ma asar-'));
  t.after(() => rm(directory, {recursive: true, force: true}));
  const source = join(directory, 'input');
  await mkdir(join(source, '.data'), {recursive: true});
  await writeFile(join(source, '.data', 'sample.json'), '{}');
  const lock = require('../package-lock.json');
  const copies = Object.keys(lock.packages).filter(key => key.endsWith('/@electron/asar') && lock.packages[key].version.startsWith('3.'));
  assert.ok(copies.length);
  for (const [index, path] of copies.entries()) {
    const location = new URL('../' + path + '/', import.meta.url);
    if (lock.packages[path].optional && !existsSync(location)) continue;
    const asar = createRequire(location)('./');
    const archive = join(directory, index + '.asar');
    await asar.createPackage(source, archive);
    assert.equal(asar.extractFile(archive, join('.data', 'sample.json')).toString(), '{}');
  }
});

test('temporary file cleanup still accepts glob callbacks', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'z2ma-cleanup-'));
  t.after(() => rm(directory, {recursive: true, force: true}));
  const cleanup = createRequire(require.resolve('temp'))('rimraf');
  await writeFile(join(directory, 'one.tmp'), '');
  await writeFile(join(directory, 'keep.txt'), '');
  const pattern = join(directory, '*.tmp').replaceAll('\\', '/');
  await new Promise((resolve, reject) => cleanup(pattern, error => error ? reject(error) : resolve()));
  assert.equal(existsSync(join(directory, 'one.tmp')), false);
  assert.equal(existsSync(join(directory, 'keep.txt')), true);
});

test('Debian installer reads app metadata and moves the generated package', async t => {
  if (process.platform === 'win32' && !existsSync(new URL('../node_modules/electron-installer-common', import.meta.url))) {
    return t.skip('The Debian maker is optional on Windows.');
  }
  const {ElectronInstaller, readMetadata} = require('electron-installer-common');
  const directory = await mkdtemp(join(tmpdir(), 'z2ma-deb-'));
  t.after(() => rm(directory, {recursive: true, force: true}));
  const resources = join(directory, 'sample.app', 'Contents', 'Resources', 'app');
  await mkdir(resources, {recursive: true});
  await writeFile(join(resources, 'package.json'), '{"name":"sample"}');
  assert.equal((await readMetadata({src: directory, logger() {}})).name, 'sample');
  const installer = new ElectronInstaller({});
  installer.packagePattern = join(directory, '*.deb').replaceAll('\\', '/');
  installer.options = {dest: join(directory, 'out'), rename: join};
  await writeFile(join(directory, 'sample.deb'), 'fixture');
  await installer.movePackage();
  assert.equal(await readFile(join(directory, 'out', 'sample.deb'), 'utf8'), 'fixture');
});

test('Electron rebuild can find native build files and verify cached headers', async t => {
  const builder = createRequire(require.resolve('app-builder-lib'));
  const rebuild = createRequire(builder.resolve('@electron/rebuild'));
  const gyp = createRequire(rebuild.resolve('node-gyp'));
  const runner = rebuild('node-gyp')();
  runner.parseArgv(['node', 'node-gyp', 'rebuild', '--target=42.0.0']);
  assert.deepEqual(runner.todo.map(command => command.name), ['rebuild']);

  const directory = await mkdtemp(join(tmpdir(), 'z2ma-rebuild-test-'));
  t.after(() => rm(directory, {recursive: true, force: true}));
  await mkdir(join(directory, 'build'));
  await writeFile(join(directory, 'build', 'addon.sln'), '');
  await writeFile(join(directory, 'build', 'addon.mk'), '');
  const {glob} = gyp('glob');
  assert.deepEqual(await glob('build/*.sln', {cwd: directory}), [join('build', 'addon.sln')]);

  const fetch = createRequire(gyp.resolve('make-fetch-happen'));
  const cache = fetch('cacache');
  const storage = join(directory, 'headers');
  await cache.put(storage, 'synthetic-headers', 'header data');
  assert.equal((await cache.verify(storage)).verifiedContent, 1);
  assert.equal((await cache.get(storage, 'synthetic-headers')).data.toString(), 'header data');
});

test('native workspace packaging stages its production dependency closure and licenses without development tools', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'z2ma-package-test-'));
  t.after(() => rm(directory, {recursive: true, force: true}));
  const count = stageRuntimeDependencies(directory); assert.ok(count > 1);
  const staged = createRequire(join(directory, 'package.json'));
  assert.ok(staged.resolve('mqtt').startsWith(directory));
  assert.equal(typeof staged('mqtt').connect, 'function');
  assert.equal(existsSync(join(directory, 'node_modules/typescript')), false);
  assert.equal(existsSync(join(directory, 'node_modules/@electron-forge')), false);
  const manifest = JSON.parse(await readFile(join(directory, 'node_modules/mqtt/package.json'), 'utf8'));
  assert.equal(manifest.version, '5.16.1');
  const original = await readFile(new URL('../node_modules/mqtt/LICENSE.md', import.meta.url));
  assert.deepEqual(await readFile(join(directory, 'node_modules/mqtt/LICENSE.md')), original);
});
