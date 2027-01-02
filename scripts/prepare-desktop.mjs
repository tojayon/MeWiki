import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cp, lstat, mkdir, mkdtemp, readFile, readdir, realpath, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';

const root = fileURLToPath(new URL('../', import.meta.url));
const workspace = path.join(root, '.mewiki');
const runtime = path.join(workspace, 'desktop-runtime');
const nodeVersion = '24.22.3';
const nodeIntegrity = 'e612af99f626ab415ea225af6bce5c971feb448cb5cae250bb1c3fa50c5f7d9f';
const isSharingError = error => ['EPERM', 'EACCES', 'EBUSY'].includes(error.code);

async function retrySharingErrors(operation) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await operation();
    } catch (error) {
      if (!isSharingError(error) || attempt === 5) throw error;
      await delay(100 * 2 ** attempt);
    }
  }
}

function run(command, args, cwd = root) {
  const result = spawnSync(command, args, { cwd, stdio: 'inherit', windowsHide: true });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`${command} exited with ${result.status}.`);
}

async function prepareNode(stage) {
  const distribution = `node-v${nodeVersion}-win-x64`;
  const archive = path.join(workspace, `${distribution}.zip`);
  let bytes = await readFile(archive).catch(error => { if (error.code !== 'ENOENT') throw error; });
  if (!bytes) {
    const response = await fetch(`https://nodejs.org/dist/v${nodeVersion}/${distribution}.zip`, { signal: AbortSignal.timeout(120000) });
    if (!response.ok) throw new Error(`Node.js runtime download failed (${response.status}).`);
    bytes = Buffer.from(await response.arrayBuffer());
  }
  if (createHash('sha256').update(bytes).digest('hex') !== nodeIntegrity) throw new Error('Node.js runtime integrity verification failed.');
  await writeFile(archive, bytes);
  await mkdir(path.join(stage, 'node'));
  run('tar.exe', ['-xf', archive, '-C', path.join(stage, 'node'), '--strip-components', '1', `${distribution}/node.exe`, `${distribution}/LICENSE`]);
}

async function removeStage(directory) {
  const info = await lstat(directory).catch(error => { if (error.code !== 'ENOENT') throw error; });
  if (!info) return;
  const resolved = await realpath(directory);
  if (info.isSymbolicLink() || path.dirname(resolved) !== await realpath(workspace) || path.basename(resolved) !== path.basename(directory)) {
    throw new Error('The MeWiki desktop staging path is outside its build directory.');
  }
  await retrySharingErrors(() => rm(resolved, { recursive: true, force: true }));
}

async function publishRuntime(stage) {
  await removeStage(runtime);
  try {
    await retrySharingErrors(() => rename(stage, runtime));
    return;
  } catch (error) {
    if (!isSharingError(error)) throw error;
    console.warn(`Windows blocked the desktop staging directory move (${error.code}). Copying the prepared runtime instead.`);
  }
  await mkdir(runtime);
  try {
    await retrySharingErrors(() => cp(stage, runtime, { recursive: true }));
  } catch (error) {
    await cleanStage(runtime);
    throw error;
  }
}

async function cleanStage(directory) {
  try {
    await removeStage(directory);
  } catch (error) {
    console.warn(`Could not clean up desktop build files at ${directory}: ${error.message}`);
  }
}

export async function buildDesktopService(stage) {
  const lock = JSON.parse(await readFile(path.join(root, 'package-lock.json'), 'utf8'));
  // The desktop staging directory has no vendor folder. Bundle the parts
  // imported from local packages instead of resolving them by registry version.
  const localPackages = Object.entries(lock.packages[''].dependencies)
    .filter(([, spec]) => spec.startsWith('file:')).map(([name]) => name);
  const result = await build({
    root,
    ssr: { noExternal: localPackages },
    envDir: false,
    configFile: false,
    publicDir: false,
    build: {
      ssr: true,
      outDir: stage,
      emptyOutDir: false,
      rolldownOptions: {
        input: {
          service: path.join(root, 'server/desktopService.ts'),
          'mewiki-mcp': path.join(root, 'scripts/mewiki-mcp.mjs'),
        },
        output: { entryFileNames: '[name].mjs' },
      },
    },
  });
  if (Array.isArray(result) || !('output' in result)) throw new Error('Could not resolve desktop service dependencies.');
  const packages = new Set(['@fontsource-variable/noto-sans-sc', '@fontsource-variable/noto-serif-sc', 'katex', 'highlight.js']);
  for (const chunk of result.output) if (chunk.type === 'chunk') {
    for (const imported of [...chunk.imports, ...chunk.dynamicImports]) {
      if (!imported.startsWith('node:') && !imported.startsWith('.') && !result.output.some(file => file.fileName === imported)) {
        packages.add(imported.split('/').slice(0, imported.startsWith('@') ? 2 : 1).join('/'));
      }
    }
  }
  const dependencies = Object.fromEntries([...packages].map(name => {
    const locked = lock.packages[`node_modules/${name}`];
    if (!locked?.version) throw new Error(`Missing locked desktop dependency: ${name}`);
    if (locked.resolved?.startsWith('file:')) throw new Error(`Local desktop dependency was not bundled: ${name}`);
    return [name, locked.version];
  }));
  const manifest = { name: 'mewiki-desktop-runtime', version: lock.version, private: true, type: 'module', dependencies };
  lock.name = manifest.name;
  lock.packages[''] = { name: manifest.name, version: manifest.version, dependencies };
  await writeFile(path.join(stage, 'package.json'), JSON.stringify(manifest));
  await writeFile(path.join(stage, 'package-lock.json'), JSON.stringify(lock));
}

export async function assembleDesktopRuntime(stage, npm) {
  await buildDesktopService(stage);
  run(process.execPath, [npm, 'install', '--omit=dev', '--ignore-scripts', '--no-audit', '--no-fund'], stage);
  await prepareNode(stage);
  await cp(path.join(root, 'dist'), path.join(stage, 'dist'), { recursive: true });
  const plugins = path.join(root, 'plugins');
  for (const entry of await readdir(plugins, { withFileTypes: true })) if (entry.isDirectory()) {
    const destination = path.join(stage, 'plugins', entry.name);
    await mkdir(destination, { recursive: true });
    await cp(path.join(plugins, entry.name, 'manifest.json'), path.join(destination, 'manifest.json'));
  }
  await cp(path.join(root, 'LICENSE'), path.join(stage, 'LICENSE'));
  await cp(path.join(root, 'THIRD_PARTY_NOTICES.md'), path.join(stage, 'THIRD_PARTY_NOTICES.md'));
  await cp(path.join(root, 'docs/licenses/THIRD_PARTY_LICENSES.txt'), path.join(stage, 'THIRD_PARTY_LICENSES.txt'));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.platform !== 'win32' || process.arch !== 'x64') throw new Error('Build this installer with x64 Node.js on Windows.');
  const npm = process.env.npm_execpath;
  if (!npm) throw new Error('Run npm run desktop:prepare.');
  await mkdir(workspace, { recursive: true });
  const stage = await mkdtemp(path.join(workspace, 'desktop-stage-'));
  try {
    run(process.execPath, [npm, 'run', 'build']);
    await assembleDesktopRuntime(stage, npm);
    await publishRuntime(stage);
  } finally {
    await cleanStage(stage);
  }
}
