// Tells the payment SDK which server account is buying (spec 025, research R4): the account id is the customer id, so a
// purchase belongs to the account and moves with it at sign-in. Once per account; a failed call is tried again next time.
import type { BillingClient } from './billing';

export function createLoginTracker(billing: Pick<BillingClient, 'logIn'>) {
  let last: string | null = null;
  return {
    async sync(userId: string | null): Promise<void> {
      if (!userId || userId === last) return;
      try {
        await billing.logIn(userId);
        last = userId;
      } catch {
        // not remembered: the next announcement tries again
      }
    },
  };
}
