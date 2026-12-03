// The paywall (spec 025 US2/US3, FR-006, FR-017, FR-018): why it is here, what Pro gives, the plans with the yearly one
// selected, the terms before the button, restore, and a one-tap close. Presentational: the screen owns the state.
import React from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Button } from '../common/Button';
import { Card } from '../common/Card';
import { Kicker } from '../common/Kicker';
import type { OfferingState } from '../../features/pro/usePaywall';
import type { PaywallPlan, PlanId } from '../../services/billing/offering';
import { colors, font, radius, textAlpha, withAlpha } from '../../theme/nocturne';

export interface PaywallSheetProps {
  /** Why the paywall is here, in a line. */
  reasonLine: string;
  /** How many melodies Pro opens that the learner does not have; null when the library cannot say. */
  moreMelodies: number | null;
  freeMaxLevel: number;
  offering: OfferingState;
  selected: PlanId | null;
  onChoose: (id: PlanId) => void;
  onBuy: () => void;
  onRestore: () => void;
  onRetry: () => void;
  onClose: () => void;
  busy: boolean;
  message: string | null;
}

export function PaywallSheet(p: PaywallSheetProps) {
  const plan =
    p.offering.status === 'ready'
      ? p.offering.view.plans.find((x) => x.id === p.selected)
      : undefined;
  return (
    <View style={styles.root}>
      <View style={styles.top}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Not now"
          accessibilityHint="Closes the paywall"
          onPress={p.onClose}
          hitSlop={8}
          style={({ pressed }) => [styles.close, pressed && styles.pressed]}
        >
          <Text style={styles.closeText}>Not now</Text>
        </Pressable>
      </View>

      <ScrollView contentContainerStyle={styles.scroll} showsVerticalScrollIndicator={false}>
        <Kicker>Ear Warrior Pro</Kicker>
        <Text style={styles.title} accessibilityRole="header">
          Play every melody by ear
        </Text>
        <Text style={styles.reason}>{p.reasonLine}</Text>

        <Card style={styles.gives}>
          <Text style={styles.givesTitle}>What Pro gives</Text>
          <Bullet>
            {p.moreMelodies
              ? `Levels ${p.freeMaxLevel + 1}–9: ${p.moreMelodies} more melodies`
              : `Levels ${p.freeMaxLevel + 1}–9: every melody`}
          </Bullet>
          <Bullet>Choose your own level with Fixed mode</Bullet>
          <Text style={styles.stays}>
            Always free: levels 1–{p.freeMaxLevel}, adaptive practice, your XP and progress.
          </Text>
        </Card>

        {p.offering.status === 'loading' ? (
          <Text style={styles.status} accessibilityLiveRegion="polite">
            Loading plans…
          </Text>
        ) : null}

        {p.offering.status === 'unavailable' ? (
          <View style={styles.unavailable} accessibilityRole="alert">
            <Text style={styles.status}>
              Plans cannot be loaded right now. Check your connection and Google Play, then try
              again.
            </Text>
            <Button label="Try again" variant="secondary" onPress={p.onRetry} />
          </View>
        ) : null}

        {p.offering.status === 'ready' ? (
          <View accessibilityRole="radiogroup" style={styles.plans}>
            {p.offering.view.plans.map((x) => (
              <PlanCard
                key={x.id}
                plan={x}
                selected={x.id === p.selected}
                disabled={p.busy}
                onPress={() => p.onChoose(x.id)}
              />
            ))}
          </View>
        ) : null}

        {plan ? <Text style={styles.terms}>{plan.terms}</Text> : null}

        {p.message ? (
          <Text style={styles.message} accessibilityRole="alert" accessibilityLiveRegion="polite">
            {p.message}
          </Text>
        ) : null}

        {plan ? (
          <Button
            label={p.busy ? 'Please wait…' : plan.button}
            variant="filled"
            disabled={p.busy}
            onPress={p.onBuy}
          />
        ) : null}

        <Button
          label="Restore purchases"
          variant="ghost"
          disabled={p.busy}
          onPress={p.onRestore}
          style={styles.restore}
        />
      </ScrollView>
    </View>
  );
}

function Bullet({ children }: { children: string }) {
  return (
    <View style={styles.bullet}>
      <Text style={styles.dot} accessibilityElementsHidden importantForAccessibility="no">
        •
      </Text>
      <Text style={styles.bulletText}>{children}</Text>
    </View>
  );
}

function PlanCard({
  plan,
  selected,
  disabled,
  onPress,
}: {
  plan: PaywallPlan;
  selected: boolean;
  disabled: boolean;
  onPress: () => void;
}) {
  const label = [
    plan.title,
    plan.priceLine,
    plan.subLine,
    plan.trialDays ? `${plan.trialDays}-day free trial` : null,
    plan.badge,
  ]
    .filter(Boolean)
    .join('. ');
  return (
    <Pressable
      accessibilityRole="radio"
      accessibilityState={{ selected, disabled }}
      accessibilityLabel={label}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.plan,
        selected && styles.planSelected,
        pressed && styles.pressed,
      ]}
    >
      <View style={styles.planText}>
        <View style={styles.planHead}>
          <Text style={styles.planTitle}>{plan.title}</Text>
          {plan.badge ? <Text style={styles.badge}>{plan.badge}</Text> : null}
        </View>
        <Text style={styles.planPrice}>{plan.priceLine}</Text>
        {plan.subLine ? <Text style={styles.planSub}>{plan.subLine}</Text> : null}
        {plan.trialDays ? (
          <Text style={styles.planTrial}>{plan.trialDays}-day free trial</Text>
        ) : null}
      </View>
      <View style={[styles.radio, selected && styles.radioOn]}>
        {selected ? <View style={styles.radioDot} /> : null}
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.bg },
  top: { flexDirection: 'row', justifyContent: 'flex-end', paddingHorizontal: 16, paddingTop: 12 },
  close: {
    minHeight: 44,
    minWidth: 44,
    paddingHorizontal: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  closeText: { color: colors.accent, fontSize: 15 },
  pressed: { opacity: 0.7 },
  scroll: { paddingHorizontal: 24, paddingBottom: 32, gap: 14 },
  title: { color: colors.text, fontSize: 28, fontWeight: font.weightHeading, lineHeight: 34 },
  reason: { color: textAlpha[65], fontSize: 15, lineHeight: 22 },
  gives: { gap: 8 },
  givesTitle: { color: colors.text, fontSize: 14, fontWeight: font.weightHeading },
  bullet: { flexDirection: 'row', gap: 8 },
  dot: { color: colors.accent, fontSize: 15, lineHeight: 22 },
  bulletText: { color: colors.text, fontSize: 15, lineHeight: 22, flex: 1 },
  stays: { color: textAlpha[55], fontSize: 13, lineHeight: 19, marginTop: 4 },
  status: { color: textAlpha[65], fontSize: 14, lineHeight: 21 },
  unavailable: { gap: 12 },
  plans: { gap: 10 },
  plan: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    minHeight: 72,
    padding: 16,
    borderRadius: radius.md,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.divider,
  },
  planSelected: { borderColor: colors.accent, backgroundColor: withAlpha(colors.accent, 0.12) },
  planText: { flex: 1, gap: 2 },
  planHead: { flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
  planTitle: { color: colors.text, fontSize: 16, fontWeight: font.weightHeading },
  badge: {
    // The plain accent is 3.96:1 on the selected card; this tint is 6.2:1 (WCAG AA needs 4.5 for small text).
    color: colors.accentRamp[400],
    fontSize: 11,
    fontWeight: font.weightSemibold,
    letterSpacing: 0.6,
    textTransform: 'uppercase',
  },
  planPrice: { color: colors.text, fontSize: 15 },
  planSub: { color: textAlpha[65], fontSize: 13 },
  planTrial: { color: colors.accentRamp[400], fontSize: 13, fontWeight: font.weightSemibold },
  radio: {
    width: 22,
    height: 22,
    borderRadius: 11,
    borderWidth: 2,
    borderColor: colors.neutral[600],
    alignItems: 'center',
    justifyContent: 'center',
  },
  radioOn: { borderColor: colors.accent },
  radioDot: { width: 10, height: 10, borderRadius: 5, backgroundColor: colors.accent },
  terms: { color: textAlpha[65], fontSize: 13, lineHeight: 19 },
  message: { color: colors.warm, fontSize: 14, lineHeight: 20 },
  restore: { alignSelf: 'center' },
});
