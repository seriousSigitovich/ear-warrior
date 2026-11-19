// When the paywall may appear and what it says first (spec 025, FR-005). The only ways in are the five reasons below:
// there is none for app entry or onboarding, so the paywall cannot be raised there. The finish-level paywall is offered
// once; the locked taps are the learner's own choice and always open it. Pure apart from the injected key-value store.
import type { KeyValueStore } from './deviceId';
import { lockedLevelsText } from './proCopy';

export type PaywallReason =
  'level_finished' | 'locked_level' | 'locked_melody' | 'fixed_mode' | 'weak_spots';

export interface PaywallSeen {
  levelFinishedShown: boolean;
}

export const NOTHING_SEEN: PaywallSeen = { levelFinishedShown: false };
export const PAYWALL_SEEN_KEY = 'ew.paywall.seen';

/** `opensAll`: the learner is Pro, or the paywall is not enforced — nothing is locked, so nothing is offered. */
export function shouldShowPaywall(
  reason: PaywallReason,
  ctx: { opensAll: boolean; seen: PaywallSeen },
): boolean {
  if (ctx.opensAll) return false;
  return reason === 'level_finished' ? !ctx.seen.levelFinishedShown : true;
}

/** What to remember once the paywall has been shown for `reason`. */
export function afterShown(reason: PaywallReason, seen: PaywallSeen): PaywallSeen {
  return reason === 'level_finished' ? { ...seen, levelFinishedShown: true } : seen;
}

export async function readSeen(kv: KeyValueStore): Promise<PaywallSeen> {
  try {
    const raw: unknown = JSON.parse((await kv.getItem(PAYWALL_SEEN_KEY)) ?? 'null');
    return typeof raw === 'object' &&
      raw !== null &&
      (raw as PaywallSeen).levelFinishedShown === true
      ? { levelFinishedShown: true }
      : NOTHING_SEEN;
  } catch {
    return NOTHING_SEEN;
  }
}

export async function writeSeen(kv: KeyValueStore, seen: PaywallSeen): Promise<void> {
  await kv.setItem(PAYWALL_SEEN_KEY, JSON.stringify(seen)).catch(() => undefined);
}

/** The first line of the paywall: why it is here. */
export function reasonLine(reason: PaywallReason, freeMaxLevel: number): string {
  switch (reason) {
    case 'level_finished':
      return `You finished level ${freeMaxLevel}. Pro opens the rest.`;
    case 'locked_level':
    case 'locked_melody':
      return lockedLevelsText(freeMaxLevel);
    case 'fixed_mode':
      return 'Choosing your own level is part of Pro.';
    case 'weak_spots':
      return 'The full ear report is part of Pro.';
  }
}

type Track = (name: 'paywall_shown' | 'paywall_dismissed', props: Record<string, string>) => void;

/** One `paywall_shown` and at most one `paywall_dismissed` per opening; a purchase that closes it is not a dismissal. */
export function createPaywallTracker(track: Track) {
  let shown = false;
  let closed = false;
  return {
    shown(reason: PaywallReason) {
      if (shown) return;
      shown = true;
      track('paywall_shown', { reason });
    },
    dismissed(reason: PaywallReason) {
      if (!shown || closed) return;
      closed = true;
      track('paywall_dismissed', { reason });
    },
    /** The learner bought: closing is no longer a dismissal. */
    completed() {
      closed = true;
    },
  };
}
