import type { DemoTransport } from '../standalone/transport';

/**
 * In the artifact build (__STANDALONE__) the demo runs inside the page instead
 * of on the Node server. In the normal build this branch is removed entirely.
 */
let transport: Promise<DemoTransport> | undefined;

export function standaloneTransport(): Promise<DemoTransport> {
  if (!__STANDALONE__) return Promise.reject(new Error('Not the standalone build'));
  transport ??= import('../standalone/transport').then((m) => m.createDemoTransport());
  return transport;
}
