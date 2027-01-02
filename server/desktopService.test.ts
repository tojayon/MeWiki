import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { describe, expect, it } from 'vitest';

async function start(root: string, port: number) {
  const child = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', 'server/desktopService.ts', root, String(port)], {
    env: { ...process.env, MEWIKI_RESEARCH_SETTINGS: path.join(root, 'me wiki', 'settings.json'), MEWIKI_PLUGIN_DIRECTORY: path.join(root, 'plugin-data') },
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  const exited = once(child, 'exit');
  const error: Buffer[] = [];
  child.stderr.on('data', chunk => error.push(chunk));
  const lines = createInterface({ input: child.stdout });
  const firstLine = Promise.race([
    once(lines, 'line').then(([line]) => line as string),
    exited.then(([code]) => { throw new Error(`MeWiki exited with ${code}: ${Buffer.concat(error)}`); }),
  ]);
  return { child, exited, firstLine };
}

describe('desktop local service', () => {
  it('includes the local board implementation without a registry dependency in the staged service', async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'mewiki-desktop-bundle-'));
    try {
      const { buildDesktopService } = await import('../scripts/prepare-desktop.mjs');
      await buildDesktopService(root);
      const manifest = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8'));
      expect(manifest.dependencies.vite).toBeTruthy();
      expect(manifest.dependencies).not.toHaveProperty('megraph');
      expect(manifest.dependencies).not.toHaveProperty('megraph-mewiki');
      expect(manifest.dependencies).not.toHaveProperty('megraph-commands');
      expect(manifest.dependencies['@modelcontextprotocol/sdk']).toBeTruthy();
      expect(await readFile(path.join(root, 'mewiki-mcp.mjs'), 'utf8')).toContain('mewiki-mcp');
      expect(await readFile(path.join(root, 'service.mjs'), 'utf8')).toContain('MEWIKI_READY');
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  }, 60000);

  it('serves built assets and the existing APIs, then stops when its launcher closes the pipe', async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'mewiki-desktop-中文-'));
    const assets = path.join(root, 'dist');
    await mkdir(assets);
    await writeFile(path.join(assets, 'index.html'), '<title>觅维测试</title>');
    const { child, exited, firstLine } = await start(path.toNamespacedPath(root), 0);
    try {
      const ready = await firstLine;
      expect(ready).toMatch(/^MEWIKI_READY 127\.0\.0\.1:\d+$/);
      const origin = `http://${ready.slice('MEWIKI_READY '.length)}`;
      expect(await (await fetch(origin)).text()).toContain('觅维测试');
      expect(await (await fetch(`${origin}/api/mewiki/integration`)).json()).toMatchObject({ integrationVersion: 1 });
      expect((await fetch(`${origin}/api/research-library/catalog`)).ok).toBe(true);
      expect((await fetch(`${origin}/api/research-library/catalog`, { headers: { Origin: 'https://example.invalid' } })).status).toBe(403);
      child.stdin.end();
      expect(await exited).toEqual([0, null]);
    } finally {
      if (!child.killed && child.exitCode === null) child.kill();
      await exited;
      await rm(root, { recursive: true, force: true });
    }
  }, 20000);

  it('reports a port conflict without serving another process or switching to another origin', async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'mewiki-desktop-port-'));
    const blocker = createServer();
    blocker.listen(0, '127.0.0.1');
    await once(blocker, 'listening');
    const address = blocker.address();
    if (!address || typeof address === 'string') throw new Error('No test address');
    try {
      await mkdir(path.join(root, 'dist'));
      await writeFile(path.join(root, 'dist', 'index.html'), '<title>MeWiki</title>');
      const { child, firstLine, exited } = await start(root, address.port);
      try {
        expect(await firstLine).toBe('MEWIKI_ERROR PORT_IN_USE');
        expect(await exited).toEqual([1, null]);
      } finally {
        if (!child.killed && child.exitCode === null) child.kill();
        await exited;
      }
    } finally {
      blocker.close();
      await rm(root, { recursive: true, force: true });
    }
  }, 20000);
});
