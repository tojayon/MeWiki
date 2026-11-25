import { access, realpath } from 'node:fs/promises';
import { Server } from 'node:http';
import path from 'node:path';
import { preview, type PreviewServer } from 'vite';
import { localServicePlugins } from './localServicePlugins.ts';

async function main() {
  const [resourceDirectory, rawPort] = process.argv.slice(2);
  const port = Number(rawPort);
  if (!resourceDirectory || !path.isAbsolute(resourceDirectory) || !rawPort || !Number.isInteger(port) || port < 0 || port > 65535 || !path.isAbsolute(process.env.MEWIKI_RESEARCH_SETTINGS ?? '')) {
    throw new Error('Invalid MeWiki desktop service configuration.');
  }
  // Tauri returns a Windows extended-length path. Vite expects a normal filesystem path.
  const root = await realpath(resourceDirectory);
  await access(path.join(root, 'dist', 'index.html'));
  let server: PreviewServer | undefined;
  let stopping = false;
  async function stop() {
    stopping = true;
    if (!server) return;
    const closed = server.close();
    if (server.httpServer instanceof Server) server.httpServer.closeAllConnections();
    await closed;
  }
  process.stdin.once('end', () => { void stop().catch(() => { process.exitCode = 1; }); });
  process.stdin.resume();
  try {
    server = await preview({
      root,
      configFile: false,
      envDir: false,
      publicDir: false,
      logLevel: 'silent',
      preview: { host: '127.0.0.1', port, strictPort: true, open: false },
      plugins: localServicePlugins(),
    });
  } catch (error) {
    if (error instanceof Error && (error.message.includes('is already in use') || 'code' in error && error.code === 'EADDRINUSE')) {
      console.log('MEWIKI_ERROR PORT_IN_USE');
      process.stdin.pause();
      process.exitCode = 1;
      return;
    }
    throw error;
  }
  if (stopping) return stop();
  const address = server.httpServer.address();
  if (!address || typeof address === 'string') throw new Error('No MeWiki desktop service address.');
  console.log(`MEWIKI_READY 127.0.0.1:${address.port}`);
}

main().catch(error => {
  console.error(error instanceof Error ? error.message : 'MeWiki desktop service failed.');
  process.stdin.pause();
  process.exitCode = 1;
});
