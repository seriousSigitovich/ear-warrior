// Spec 025 constitution III: every error says what happened and what to do next, in plain words — and, for a payment,
// whether anything was charged.
import { messageFor } from '../../../src/services/billing/messages';

describe('messageFor', () => {
  it('a cancelled payment: nothing was charged', () => {
    expect(messageFor({ kind: 'cancelled' }, 'buy')).toMatch(/cancelled.*nothing was charged/i);
  });
  it('no connection while buying: try online, nothing was charged', () => {
    expect(messageFor({ kind: 'failed', why: 'offline' }, 'buy')).toMatch(
      /online.*nothing was charged/i,
    );
  });
  it('Google Play not available: try later', () => {
    expect(messageFor({ kind: 'failed', why: 'store_unavailable' }, 'buy')).toMatch(
      /Google Play.*later/i,
    );
  });
  it('any other failure: nothing charged, try again', () => {
    expect(messageFor({ kind: 'failed', why: 'failed' }, 'buy')).toMatch(
      /did not go through.*try again/i,
    );
  });
  it('paid but not confirmed yet: it will switch on by itself', () => {
    expect(messageFor({ kind: 'pending' }, 'buy')).toMatch(/payment received/i);
  });
  it('restore with nothing to restore says so', () => {
    expect(messageFor({ kind: 'nothing' }, 'restore')).toMatch(/no purchases/i);
  });
  it('restore failures do not claim a charge', () => {
    expect(messageFor({ kind: 'failed', why: 'offline' }, 'restore')).not.toMatch(/charged/i);
    expect(messageFor({ kind: 'failed', why: 'failed' }, 'restore')).toMatch(/try again/i);
  });
  it('success needs no message', () => {
    expect(messageFor({ kind: 'done', info: {} as never }, 'buy')).toBeNull();
  });
});
