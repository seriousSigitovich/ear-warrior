// What the paywall says after a purchase or a restore (spec 025; constitution III: what happened and what to do next, and
// for a payment whether anything was charged). Pure.
import type { FlowOutcome } from './purchaseFlow';

export function messageFor(outcome: FlowOutcome, context: 'buy' | 'restore'): string | null {
  switch (outcome.kind) {
    case 'done':
      return null;
    case 'cancelled':
      return 'Payment was cancelled. Nothing was charged.';
    case 'pending':
      return 'Payment received. Pro will switch on in a moment.';
    case 'nothing':
      return 'No purchases found for this Google account.';
    case 'failed':
      if (outcome.why === 'offline')
        return context === 'buy'
          ? 'No connection. Try again online. Nothing was charged.'
          : 'No connection. Try again online.';
      if (outcome.why === 'store_unavailable')
        return 'Google Play is not available right now. Try again later.';
      return context === 'buy'
        ? 'The payment did not go through. Nothing was charged. Try again.'
        : 'Purchases could not be restored. Try again.';
  }
}
