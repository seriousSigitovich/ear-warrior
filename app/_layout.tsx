// Root navigation shell (T015). expo-router Stack inside the safe-area provider.
// Nocturne: dark ground, headerless Home, slim accent-tinted back headers on inner screens.
import React, { useEffect, useState } from 'react';
import { AppState } from 'react-native';
import { Stack, usePathname } from 'expo-router';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { StatusBar } from 'expo-status-bar';
import { useAuthLifecycle } from '../src/features/auth/useAuth';
import { colors } from '../src/theme/nocturne';
import { initSentry, setSentryUser, wrapWithSentry } from '../src/services/observability/sentry';
import { getAuthService } from '../src/features/auth/authService';
import { currentPlace, setScreen, track } from '../src/features/analytics/tracker';
import { screenFromPath } from '../src/services/logging/eventLog';
import { requestSync } from '../src/services/sync/instance';
import { getOrCreateDeviceId, keyValueOverRowStore } from '../src/lib/deviceId';
import { KEY_VALUE_TABLE, defaultRowStore } from '../src/services/storage/db';
import { getUpdater } from '../src/services/updates/launchUpdate';
import { refreshTunes, startTunes } from '../src/services/tunes/instance';
import { startEntitlement } from '../src/services/billing/instance';
import { useEntitlementForeground } from '../src/features/pro/usePro';
import { startRewards } from '../src/services/rewards/instance';
import { getDifficultyRepository } from '../src/features/difficulty/difficultyRepository';
import { effectiveRank } from '../src/features/difficulty/adapt';

initSentry();

// Tags every report with the signed-in email, or the anonymous device id for a guest.
function useSentryUser(): void {
  useEffect(() => {
    let deviceId: string | null = null;
    const apply = () => setSentryUser(getAuthService().getState(), deviceId);
    const unsubscribe = getAuthService().onAuthChange(apply);
    getOrCreateDeviceId(keyValueOverRowStore(defaultRowStore(), KEY_VALUE_TABLE))
      .then((id) => {
        deviceId = id;
        apply();
      })
      .catch(() => apply());
    return unsubscribe;
  }, []);
}

// Funnel analytics: every screen the learner reaches, and where they were when they left the app —
// the last `app_background` of a device is where its first run stopped.
function useScreenTracking(): void {
  const pathname = usePathname();
  useEffect(() => {
    const screen = screenFromPath(pathname);
    setScreen(screen);
    track('screen_view', { screen });
  }, [pathname]);

  useEffect(() => {
    let activeSince = Date.now();
    let leftAt: number | null = null;
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'background' && leftAt === null) {
        leftAt = Date.now();
        const { screen, phase } = currentPlace();
        track('app_background', {
          screen,
          phase,
          active_s: Math.round((leftAt - activeSince) / 1000),
        });
      } else if (state === 'active' && leftAt !== null) {
        track('app_resume', { away_s: Math.round((Date.now() - leftAt) / 1000) });
        leftAt = null;
        activeSince = Date.now();
      }
    });
    return () => sub.remove();
  }, []);
}

// Sync (spec 019): at launch and when the app comes back, take what other devices earned; when it goes to the
// background, send what was earned here (a melody left half-way, phrases not yet sent).
function useSync(): void {
  useEffect(() => {
    void requestSync();
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') void requestSync();
      else if (state === 'background') void requestSync({ force: true });
    });
    // Signing in (or the saved session coming back at launch) changes who the data belongs to: sync at once, not
    // when the one-minute throttle of a run that found nobody signed in has run out.
    const unsubscribe = getAuthService().onAuthChange(() => void requestSync({ force: true }));
    return () => {
      sub.remove();
      unsubscribe();
    };
  }, []);
}

// OTA: download a published update right at launch and whenever the app comes back, in the background; switch to it
// when the app leaves the screen, so the next open is already the new version (no wait for a second launch).
function useOtaUpdate(): void {
  useEffect(() => {
    const updater = getUpdater();
    if (!updater) return;
    void updater.check();
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') void updater.check();
      else if (state === 'background') void updater.applyIfReady();
    });
    return () => sub.remove();
  }, []);
}

// The library (spec 024) is what every screen reads: fill it from the device before anything draws, so a screen never
// sees an empty one. The device's copy is a quick local read; the server is asked afterwards, in the background.
function useTunesReady(): boolean {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    let cancelled = false;
    const level = async () => effectiveRank(await getDifficultyRepository().load());
    void startTunes(level)
      .catch(() => undefined)
      .finally(() => {
        if (cancelled) return;
        startRewards();
        // Spec 025: what the learner may open can change (a purchase, a lapse): the library is then asked for again.
        startEntitlement(() => void refreshTunes(level));
        setReady(true);
      });
    return () => {
      cancelled = true;
    };
  }, []);
  return ready;
}

function RootLayout() {
  const tunesReady = useTunesReady();
  useOtaUpdate();
  useEntitlementForeground();
  useAuthLifecycle();
  useSentryUser();
  // One launch of the app = one `app_open`; day-2 return is read off these server-side.
  useEffect(() => track('app_open'), []);
  useScreenTracking();
  useSync();
  if (!tunesReady) return null;
  return (
    <SafeAreaProvider>
      <StatusBar style="light" />
      <Stack
        screenOptions={{
          headerStyle: { backgroundColor: colors.bg },
          headerShadowVisible: false,
          headerTintColor: colors.accent,
          headerTitle: '',
          contentStyle: { backgroundColor: colors.bg },
        }}
      >
        <Stack.Screen name="index" options={{ headerShown: false }} />
        <Stack.Screen name="practice" />
        <Stack.Screen name="settings" />
        <Stack.Screen name="progress" />
        <Stack.Screen name="melodies" />
        <Stack.Screen name="challenges" />
        <Stack.Screen name="journey" />
        <Stack.Screen name="sign-in" />
        <Stack.Screen name="paywall" options={{ headerShown: false, presentation: 'modal' }} />
        <Stack.Screen name="level-finished" options={{ headerShown: false }} />
        <Stack.Screen name="first-melody" options={{ headerShown: false }} />
      </Stack>
    </SafeAreaProvider>
  );
}

export default wrapWithSentry(RootLayout);
