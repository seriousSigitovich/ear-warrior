// Spec 025 US4: the payment SDK is told which server account is buying — once per account, never before there is one.
import type { BillingClient } from '../../../src/services/billing/billing';
import { createLoginTracker } from '../../../src/services/billing/loginTracker';

function setup() {
  const logins: string[] = [];
  const billing = { logIn: async (id: string) => void logins.push(id) } as unknown as BillingClient;
  return { tracker: createLoginTracker(billing), logins };
}

describe('createLoginTracker', () => {
  it('logs in the account once, however often the state is announced', async () => {
    const { tracker, logins } = setup();
    await tracker.sync('u1');
    await tracker.sync('u1');
    expect(logins).toEqual(['u1']);
  });
  it('logs in again when the account changes (sign-in, sign-out)', async () => {
    const { tracker, logins } = setup();
    await tracker.sync('guest');
    await tracker.sync('account');
    await tracker.sync('guest');
    expect(logins).toEqual(['guest', 'account', 'guest']);
  });
  it('does nothing without an account id', async () => {
    const { tracker, logins } = setup();
    await tracker.sync(null);
    expect(logins).toEqual([]);
  });
  it('a failing login is tried again on the next announcement', async () => {
    let fail = true;
    const logins: string[] = [];
    const billing = {
      logIn: async (id: string) => {
        if (fail) throw new Error('x');
        logins.push(id);
      },
    } as unknown as BillingClient;
    const tracker = createLoginTracker(billing);
    await tracker.sync('u1');
    fail = false;
    await tracker.sync('u1');
    expect(logins).toEqual(['u1']);
  });
});
