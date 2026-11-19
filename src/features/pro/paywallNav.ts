// Opening the paywall from the places that lead to it (spec 025 FR-005). Every way in names its reason, and the policy
// decides: nothing is offered to a learner who opens everything, and the finish-level paywall only once.
import { useCallback } from 'react';
import { useRouter } from 'expo-router';
import { keyValueOverRowStore } from '../../lib/deviceId';
import {
  NOTHING_SEEN,
  afterShown,
  readSeen,
  shouldShowPaywall,
  writeSeen,
  type PaywallReason,
} from '../../lib/paywallPolicy';
import { opensAllLevels } from '../../services/billing/entitlement';
import { KEY_VALUE_TABLE, defaultRowStore } from '../../services/storage/db';
import { getEntitlement } from '../../services/billing/instance';
import { usePro } from './usePro';

/** Open the paywall for a locked tap (the learner chose to tap it, so it is always shown to a free learner). */
export function useOpenPaywall(): (reason: Exclude<PaywallReason, 'level_finished'>) => void {
  const router = useRouter();
  const { info } = usePro();
  return useCallback(
    (reason) => {
      if (
        !shouldShowPaywall(reason, {
          opensAll: opensAllLevels(info, Date.now()),
          seen: NOTHING_SEEN,
        })
      )
        return;
      router.push({ pathname: '/paywall', params: { reason } });
    },
    [router, info],
  );
}

/** The ladder reached the end of the free levels: open the "level finished" screen, once for the learner's life. */
export async function showLevelFinishedOnce(open: () => void): Promise<void> {
  const kv = keyValueOverRowStore(defaultRowStore(), KEY_VALUE_TABLE);
  const seen = await readSeen(kv);
  const opensAll = opensAllLevels(getEntitlement().current(), Date.now());
  if (!shouldShowPaywall('level_finished', { opensAll, seen })) return;
  await writeSeen(kv, afterShown('level_finished', seen));
  open();
}
