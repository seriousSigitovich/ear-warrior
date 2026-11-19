// The state of the paywall screen (spec 025 US2/US3): the plans the store offers, the selected one, a purchase or restore in
// flight, and what to tell the learner. The rules live in pure modules (offering, purchaseFlow, messages, paywallPolicy);
// this only holds them together for the screen. Events: shown once on opening, dismissed once on closing without buying,
// plan selected / purchase started / purchase failed with their reasons.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { track } from '../analytics/tracker';
import { createPaywallTracker, type PaywallReason } from '../../lib/paywallPolicy';
import { getBilling, getPurchaseFlow } from '../../services/billing/instance';
import { messageFor } from '../../services/billing/messages';
import { buildPaywallView, type PaywallView, type PlanId } from '../../services/billing/offering';
import type { FlowOutcome } from '../../services/billing/purchaseFlow';
import { usePro } from './usePro';

export type OfferingState =
  { status: 'loading' } | { status: 'unavailable' } | { status: 'ready'; view: PaywallView };

export function usePaywall(reason: PaywallReason, onClose: () => void) {
  const { info } = usePro();
  const [offering, setOffering] = useState<OfferingState>({ status: 'loading' });
  const [selected, setSelected] = useState<PlanId | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const tracker = useRef(createPaywallTracker(track));

  const load = useCallback(async () => {
    setOffering({ status: 'loading' });
    const view = buildPaywallView((await getBilling()?.getOffering()) ?? null);
    if (!view) {
      setOffering({ status: 'unavailable' });
      return;
    }
    setOffering({ status: 'ready', view });
    setSelected((s) => s ?? view.defaultPlanId);
  }, []);

  useEffect(() => {
    tracker.current.shown(reason);
    void load();
  }, [reason, load]);

  const plan = useMemo(
    () =>
      offering.status === 'ready'
        ? (offering.view.plans.find((p) => p.id === selected) ?? offering.view.plans[0])
        : null,
    [offering, selected],
  );

  const choose = useCallback((id: PlanId) => {
    setSelected(id);
    setMessage(null);
    track('plan_selected', { plan: id });
  }, []);

  /** Close after a result: a purchase that went through is not a dismissal. */
  const finish = useCallback(
    (outcome: FlowOutcome) => {
      if (outcome.kind === 'done') {
        tracker.current.completed();
        onClose();
        return;
      }
      if (outcome.kind === 'pending') tracker.current.completed();
      setMessage(messageFor(outcome, 'buy'));
    },
    [onClose],
  );

  const buy = useCallback(async () => {
    const flow = getPurchaseFlow();
    if (!flow || !plan || busy) return;
    setBusy(true);
    setMessage(null);
    track('purchase_started', { plan: plan.id });
    try {
      const outcome = await flow.purchase(plan.packageId);
      if (outcome.kind === 'cancelled')
        track('purchase_failed', { plan: plan.id, why: 'cancelled' });
      else if (outcome.kind === 'failed')
        track('purchase_failed', { plan: plan.id, why: outcome.why });
      finish(outcome);
    } finally {
      setBusy(false);
    }
  }, [plan, busy, finish]);

  const restore = useCallback(async () => {
    const flow = getPurchaseFlow();
    if (!flow || busy) return;
    setBusy(true);
    setMessage(null);
    try {
      const outcome = await flow.restore();
      if (outcome.kind === 'done') {
        tracker.current.completed();
        onClose();
      } else {
        setMessage(messageFor(outcome, 'restore'));
      }
    } finally {
      setBusy(false);
    }
  }, [busy, onClose]);

  const close = useCallback(() => {
    tracker.current.dismissed(reason);
    onClose();
  }, [reason, onClose]);

  return {
    offering,
    plan,
    selected: plan?.id ?? null,
    choose,
    buy,
    restore,
    close,
    retry: load,
    busy,
    message,
    freeMaxLevel: info.freeMaxLevel,
  };
}
