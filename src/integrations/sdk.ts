import type { ExternalContent } from './externalContent.ts';
export interface ConnectedApplication { id: string; name: string; providers: string[]; capabilities: string[]; origin: string }
export interface EmbeddedConnection {
  ready: Promise<unknown>;
  openContent: (content: ExternalContent) => Promise<unknown>;
  dispose: () => void;
}
export interface HostSdk {
  createMessagePeer: (options: {target: Window; origin: string; session: string; timeout?: number}) => MessagePeer;
  integrationUrl: (url: string, options: {hostOrigin: string; session: string}) => string;
  connectHost: (options: { onContext: (content: unknown) => void; onConnection: (app: ConnectedApplication) => void }) => EmbeddedConnection | null;
}
export interface MessagePeer {
  handle(method: string, handler: (value: unknown) => unknown): () => boolean;
  request(method: string, params?: unknown): Promise<unknown>;
  dispose(): void;
}
export async function loadHostSdk(): Promise<HostSdk> {
  const url = '/integration/mewiki-host.js';
  return import(/* @vite-ignore */ url);
}
