// The learner's Pro for screens (spec 025): what the server last said, drawn at once from the device copy, and a way to
// ask again. Nothing here unlocks anything — the server refuses locked content whatever a screen shows.
import { useEffect, useSyncExternalStore } from 'react';
import { AppState } from 'react-native';
import { getEntitlement, getPurchaseFlow } from '../../services/billing/instance';
import { isProNow, type EntitlementInfo } from '../../services/billing/entitlement';
import { levelAccess, type LevelAccess } from '../difficulty/access';

export interface ProState {
  info: EntitlementInfo;
  /** Pro right now (a stale copy whose period has run out does not count). */
  isPro: boolean;
  /** What the ladder may do for this learner; `limited` for a free learner while the paywall is enforced. */
  access: LevelAccess;
  /** Ask the server again; `fromStore` makes it re-read the store first (after a purchase or a restore). */
  refresh: (fromStore?: boolean) => Promise<EntitlementInfo | null>;
}

/** The access as of now, for code that is not a component (the practice loop reads it when it folds an attempt). */
export function currentAccess(): LevelAccess {
  const info = getEntitlement().current();
  return levelAccess({
    pro: isProNow(info, Date.now()),
    enforced: info.enforced,
    freeMaxLevel: info.freeMaxLevel,
  });
}

export function usePro(): ProState {
  const svc = getEntitlement();
  const info = useSyncExternalStore(svc.subscribe, svc.current, svc.current);
  const pro = isProNow(info, Date.now());
  return {
    info,
    isPro: pro,
    access: levelAccess({ pro, enforced: info.enforced, freeMaxLevel: info.freeMaxLevel }),
    refresh: (fromStore) => svc.refresh(fromStore),
  };
}

/** Ask again whenever the app returns to the foreground (a renewal, a cancellation or a refund may have happened). Mount once. */
export function useEntitlementForeground(): void {
  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      if (state !== 'active') return;
      void getEntitlement()
        .refresh()
        .then(() => getPurchaseFlow()?.retryPending())
        .catch(() => undefined);
    });
    return () => sub.remove();
  }, []);
}
