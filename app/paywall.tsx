// The paywall (spec 025). Opened only by a reason: the finish-level screen, or a tap on something locked.
import React, { useCallback, useMemo } from 'react';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { PaywallSheet } from '../src/components/paywall/PaywallSheet';
import { usePaywall } from '../src/features/pro/usePaywall';
import { useLibraryVersion } from '../src/features/tunes/useLibrary';
import { reasonLine, type PaywallReason } from '../src/lib/paywallPolicy';
import { getLibrary } from '../src/services/tunes/library';

const REASONS: readonly PaywallReason[] = [
  'level_finished',
  'locked_level',
  'locked_melody',
  'fixed_mode',
  'weak_spots',
];

export default function Paywall() {
  const router = useRouter();
  const params = useLocalSearchParams<{ reason?: string }>();
  const reason = (REASONS as readonly string[]).includes(params.reason ?? '')
    ? (params.reason as PaywallReason)
    : 'locked_level';
  const close = useCallback(
    () => (router.canGoBack() ? router.back() : router.replace('/')),
    [router],
  );
  const p = usePaywall(reason, close);
  useLibraryVersion(); // the number of melodies Pro opens comes from the catalog
  const more = useMemo(
    () => getLibrary().filter((t) => t.rank > p.freeMaxLevel).length,
    [p.freeMaxLevel],
  );

  return (
    <>
      <Stack.Screen options={{ headerShown: false, presentation: 'modal' }} />
      <PaywallSheet
        reasonLine={reasonLine(reason, p.freeMaxLevel)}
        moreMelodies={more > 0 ? more : null}
        freeMaxLevel={p.freeMaxLevel}
        offering={p.offering}
        selected={p.selected}
        onChoose={p.choose}
        onBuy={() => void p.buy()}
        onRestore={() => void p.restore()}
        onRetry={() => void p.retry()}
        onClose={p.close}
        busy={p.busy}
        message={p.message}
      />
    </>
  );
}
