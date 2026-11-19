// The app must never send an event name the server would refuse (server/src/routes/events.ts: "deploy before the app
// sends a new one"). Both lists are read from the source, so adding a name on one side only fails here.
import { readFileSync } from 'fs';
import { join } from 'path';

const root = join(__dirname, '../../..');
const names = (src: string, from: RegExp): string[] => {
  const block = from.exec(src)?.[1] ?? '';
  return [...block.matchAll(/'([a-z_]+)'/g)].map((m) => m[1]);
};

const client = names(
  readFileSync(join(root, 'src/services/logging/eventLog.ts'), 'utf8'),
  /export type AppEventName =([\s\S]*?);\n/,
);
const server = names(
  readFileSync(join(root, 'server/src/routes/events.ts'), 'utf8'),
  /export const EVENT_NAMES = \[([\s\S]*?)\] as const;/,
);

describe('event names', () => {
  it('finds both lists', () => {
    expect(client.length).toBeGreaterThan(20);
    expect(server.length).toBeGreaterThan(20);
  });
  it('every name the app can send is accepted by the server', () => {
    expect(client.filter((n) => !server.includes(n))).toEqual([]);
  });
  it('the paywall events are in both', () => {
    for (const n of [
      'paywall_shown',
      'paywall_dismissed',
      'plan_selected',
      'purchase_started',
      'purchase_failed',
    ]) {
      expect(client).toContain(n);
      expect(server).toContain(n);
    }
  });
});
