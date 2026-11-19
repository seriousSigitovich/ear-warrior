// Difficulty settings screen (T041, US2). Backed by the persisted DifficultySettings row, so the
// mode toggle and the level picker take real effect and survive restart (FR-011b). In fixed mode the
// ladder is tappable and every rank is selectable — there is no unlock gating.
import React, { useCallback, useEffect, useState } from 'react';
import {
  Alert,
  Linking,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  ViewStyle,
} from 'react-native';
import { useRouter } from 'expo-router';
import { DifficultyMode, DifficultySettings } from '../src/models';
import { MAX_RANK, MIN_RANK } from '../src/services/melody/levels';
import { levelSummary } from '../src/services/melody/curated';
import { useLibraryVersion } from '../src/features/tunes/useLibrary';
import { usePro } from '../src/features/pro/usePro';
import { effectiveSettings } from '../src/features/difficulty/access';
import { FIXED_MODE_LOCKED } from '../src/lib/proCopy';
import {
  DEFAULT_DIFFICULTY_SETTINGS,
  effectiveRank,
  setFixedRank,
  setMode,
} from '../src/features/difficulty/adapt';
import { KEY_VALUE_TABLE, defaultRowStore } from '../src/services/storage/db';
import { getOrCreateDeviceId, keyValueOverRowStore } from '../src/lib/deviceId';
import { FEEDBACK_EMAIL, buildFeedbackUrl } from '../src/lib/feedback';
import { getDifficultyRepository } from '../src/features/difficulty/difficultyRepository';
import { Screen } from '../src/components/common/Screen';
import { Button } from '../src/components/common/Button';
import { getAuthService } from '../src/features/auth/authService';
import { useAuth } from '../src/features/auth/useAuth';
import { describeError } from '../src/services/auth/messages';
import { Kicker } from '../src/components/common/Kicker';
import { Card } from '../src/components/common/Card';
import { colors, font, radius, textAlpha, withAlpha } from '../src/theme/nocturne';

const RANKS = Array.from({ length: MAX_RANK - MIN_RANK + 1 }, (_, i) => MIN_RANK + i);

export default function Settings() {
  const [repo] = useState(getDifficultyRepository);
  const [settings, setSettings] = useState<DifficultySettings>(DEFAULT_DIFFICULTY_SETTINGS);
  // Spec 025: Fixed mode and the level picker are Pro's. A free learner sees them locked and is told what they get instead.
  const { access } = usePro();
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    repo.load().then((loaded) => {
      if (!cancelled) setSettings(loaded);
    });
    return () => {
      cancelled = true;
    };
  }, [repo]);

  /** Apply a pure transition, show it immediately, and persist it. */
  const commit = useCallback(
    (next: DifficultySettings) => {
      setSettings(next);
      void repo.save(next);
    },
    [repo],
  );

  // What is in effect: for a free learner Adaptive at no more than the free level, whatever is saved.
  const view = effectiveSettings(settings, access);
  const rank = effectiveRank(view);
  useLibraryVersion(); // the level summary reads the catalog
  const summary = levelSummary(rank);
  const fixed = view.mode === 'fixed';
  const locked = access.limited;

  return (
    <Screen edges={['bottom']}>
      <ScrollView contentContainerStyle={styles.scroll}>
        <Kicker>Settings</Kicker>
        <Text style={styles.title}>Difficulty</Text>

        <View style={styles.seg} accessibilityRole="radiogroup">
          <SegOption
            label="Adaptive"
            active={!fixed}
            onPress={() => commit(setMode(settings, 'adaptive' as DifficultyMode))}
          />
          <SegOption
            label={locked ? 'Fixed · Pro' : 'Fixed'}
            active={fixed}
            locked={locked}
            onPress={() =>
              locked
                ? setNotice(FIXED_MODE_LOCKED)
                : commit(setMode(settings, 'fixed' as DifficultyMode))
            }
            last
          />
        </View>

        <View style={styles.dots} accessibilityRole="radiogroup">
          {RANKS.map((r) => (
            <LevelDot
              key={r}
              rank={r}
              state={r < rank ? 'done' : r === rank ? 'current' : 'todo'}
              locked={locked}
              onPress={() =>
                locked
                  ? setNotice(FIXED_MODE_LOCKED)
                  : commit(setMode(setFixedRank(settings, r), 'fixed' as DifficultyMode))
              }
            />
          ))}
        </View>
        <Text style={styles.ladderCaption}>
          {fixed
            ? `Level ${rank} of ${MAX_RANK} — tap to change`
            : locked
              ? `Level ${rank} of ${MAX_RANK} — adjusts as you practice.`
              : `Level ${rank} of ${MAX_RANK} — adjusts as you practice. Tap a level to fix it.`}
        </Text>
        {notice ? (
          <Text style={styles.notice} accessibilityRole="alert">
            {notice}
          </Text>
        ) : null}

        <Card style={styles.levelCard}>
          <Text style={styles.cardKicker}>Current level</Text>
          <Text style={styles.cardTitle}>
            Level {rank} · {summary.tunes} melodies
          </Text>
          <View style={styles.hr} />
          <Row label="Notes per melody" value={summary.notes} />
          <Row label="Tempo" value={summary.tempo} />
        </Card>

        <Text style={styles.footnote}>
          {fixed
            ? 'Fixed mode keeps this level until you change it. Your adaptive level is remembered separately.'
            : 'Adaptive mode raises the level after 3 correct melodies in a row and lowers it after 2 missed. Retries and unclear recordings don’t count.'}
        </Text>

        <AccountSection />
        <FeedbackSection />
      </ScrollView>
    </Screen>
  );
}

/** Optional email sign-in (spec 005). Hidden in a build without a backend; practice never depends on it. */
function AccountSection() {
  const router = useRouter();
  const { state, available } = useAuth();
  if (!available) return null;

  const fail = (error: Parameters<typeof describeError>[0]) => {
    const { title, hint } = describeError(error);
    Alert.alert(title, hint);
  };
  const confirmSignOut = () =>
    Alert.alert(
      'Sign out?',
      'Your practice history stays on this phone. You can sign in again any time.',
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Sign out', onPress: () => void getAuthService().signOut() },
      ],
    );
  const confirmDelete = () =>
    Alert.alert(
      'Delete your account?',
      'This removes your email and its link to your usage data. Practice history on this phone stays. Your Google account isn’t changed. This can’t be undone.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete account',
          style: 'destructive',
          onPress: () =>
            void getAuthService()
              .deleteAccount()
              .then((res) => {
                if (!res.ok) fail(res.error);
              }),
        },
      ],
    );

  return (
    <View style={styles.account}>
      <Kicker>Account</Kicker>
      <Card style={styles.accountCard}>
        {state.status === 'signedIn' ? (
          <>
            <Text style={styles.accountLabel}>Signed in as</Text>
            <Text style={styles.accountEmail} accessibilityLabel={`Signed in as ${state.email}`}>
              {state.email}
            </Text>
            <View style={styles.accountButtons}>
              <Button
                label="Sign out"
                variant="secondary"
                onPress={confirmSignOut}
                style={styles.grow}
              />
              <Button
                label="Delete account"
                variant="secondary"
                onPress={confirmDelete}
                style={styles.grow}
              />
            </View>
          </>
        ) : (
          <>
            <Text style={styles.accountLabel}>
              You’re practising anonymously. Signing in is optional — it only lets us follow up with
              you about feedback.
            </Text>
            <Button label="Sign in" variant="secondary" onPress={() => router.push('/sign-in')} />
          </>
        )}
      </Card>
    </View>
  );
}

/** Opens the mail app with the context pre-filled; falls back to showing the address when there is no mail app. */
function FeedbackSection() {
  const write = async () => {
    let deviceId: string | null = null;
    try {
      deviceId = await getOrCreateDeviceId(
        keyValueOverRowStore(defaultRowStore(), KEY_VALUE_TABLE),
      );
    } catch {
      // The mail still goes out, just without the install id.
    }
    try {
      await Linking.openURL(
        buildFeedbackUrl({ platform: Platform.OS, osVersion: Platform.Version, deviceId }),
      );
    } catch {
      Alert.alert('No mail app found', `Write to us at ${FEEDBACK_EMAIL}.`);
    }
  };

  return (
    <View style={styles.account}>
      <Kicker>Feedback</Kicker>
      <Card style={styles.accountCard}>
        <Text style={styles.accountLabel}>
          Something broke, or something annoyed you? Tell us — we read every message.
        </Text>
        <Button label="Write to us" variant="secondary" onPress={() => void write()} />
      </Card>
    </View>
  );
}

function SegOption({
  label,
  active,
  onPress,
  last,
  locked,
}: {
  label: string;
  active: boolean;
  onPress: () => void;
  last?: boolean;
  locked?: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="radio"
      accessibilityState={{ selected: active }}
      accessibilityHint={locked ? 'Part of Pro' : undefined}
      onPress={onPress}
      style={[styles.segOpt, !last && styles.segDivider, active && styles.segActive]}
    >
      <Text style={[styles.segText, active && styles.segTextActive]}>{label}</Text>
    </Pressable>
  );
}

function LevelDot({
  rank,
  state,
  onPress,
  locked,
}: {
  rank: number;
  state: 'done' | 'current' | 'todo';
  onPress: () => void;
  locked?: boolean;
}) {
  const dot =
    state === 'current' ? styles.dotCurrent : state === 'done' ? styles.dotDone : styles.dotTodo;
  // The dots are 22–26pt, below the 44pt minimum, so the tap target is padded out around them
  // rather than the visual being enlarged (SC-009). Tapping one in adaptive mode switches to fixed.
  return (
    <Pressable
      accessibilityRole="radio"
      accessibilityState={{ selected: state === 'current' }}
      accessibilityLabel={`Level ${rank} of ${MAX_RANK}`}
      accessibilityHint={
        locked ? 'Choosing a level is part of Pro' : 'Sets the fixed difficulty level'
      }
      onPress={onPress}
      style={styles.dotTarget}
    >
      <View style={dot} />
    </Pressable>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.row}>
      <Text style={styles.rowLabel}>{label}</Text>
      <Text style={styles.rowValue}>{value}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  title: {
    color: colors.text,
    fontSize: 26,
    fontWeight: font.weightHeading,
    marginTop: 6,
    marginBottom: 22,
  },

  seg: {
    flexDirection: 'row',
    alignSelf: 'flex-start',
    borderWidth: 1,
    borderColor: colors.divider,
    borderRadius: radius.md,
    overflow: 'hidden',
    marginBottom: 26,
  },
  segOpt: { paddingVertical: 7, paddingHorizontal: 14 },
  segDivider: { borderRightWidth: 1, borderRightColor: colors.divider },
  // A tint rather than an outline: the container clips its children (overflow hidden), which on
  // Android cut the accent border off at the edges.
  segActive: { backgroundColor: withAlpha(colors.accent, 0.16) },
  segText: { color: colors.text, fontSize: 13 },
  segTextActive: { color: colors.accent },

  dots: { flexDirection: 'row', alignItems: 'center', marginBottom: 8, marginHorizontal: -8 },
  // Nine ranks share the row, so targets flex to the available width (≈39pt on a 375pt phone).
  dotTarget: { flex: 1, minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  dotDone: { width: 22, height: 22, borderRadius: 11, backgroundColor: colors.neutral[600] },
  dotCurrent: {
    width: 26,
    height: 26,
    borderRadius: 13,
    backgroundColor: colors.accent,
    // iOS only: Android's elevation shadow is a dark square halo, not a glow.
    ...Platform.select<ViewStyle>({
      ios: {
        shadowColor: colors.accent,
        shadowOpacity: 0.45,
        shadowRadius: 8,
        shadowOffset: { width: 0, height: 0 },
      },
    }),
  },
  dotTodo: {
    width: 22,
    height: 22,
    borderRadius: 11,
    borderWidth: 1.5,
    borderColor: colors.divider,
  },
  ladderCaption: { color: textAlpha[60], fontSize: 13, marginBottom: 24 },
  notice: { color: colors.warm, fontSize: 13, lineHeight: 19, marginTop: -12, marginBottom: 24 },

  levelCard: { padding: 16, gap: 10 },
  cardKicker: { color: colors.accent, fontSize: 10, letterSpacing: 1, textTransform: 'uppercase' },
  cardTitle: { color: colors.text, fontSize: 17, fontWeight: font.weightHeading },
  hr: { height: 1, backgroundColor: colors.divider, marginVertical: 2 },
  row: { flexDirection: 'row', justifyContent: 'space-between' },
  rowLabel: { color: textAlpha[65], fontSize: 13 },
  rowValue: { color: colors.text, fontSize: 13 },

  scroll: { flexGrow: 1 },
  footnote: { color: textAlpha[45], fontSize: 12, lineHeight: 18, marginTop: 24 },

  account: { marginTop: 32, gap: 10 },
  accountCard: { padding: 16, gap: 12 },
  accountLabel: { color: textAlpha[65], fontSize: 13, lineHeight: 19 },
  accountEmail: { color: colors.text, fontSize: 16, fontWeight: font.weightHeading },
  accountButtons: { flexDirection: 'row', gap: 10 },
  grow: { flex: 1 },
});
