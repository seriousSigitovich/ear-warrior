// What the paywall shows of the store's offering (spec 025 FR-006, FR-018), as a view model built from what the payment
// SDK reports. The shapes below are the part of its objects that is used, declared here so nothing in this file needs the
// SDK. Prices are the store's own strings (the learner's currency, formatted by Google Play), never rebuilt. The trial is
// only what the store offers this learner: no intro offer in the answer means no trial text. Pure.

export interface StoreProduct {
  identifier: string;
  price: number;
  priceString: string;
  currencyCode: string;
  /** The yearly price per month, formatted by the store. */
  pricePerMonthString: string | null;
  introPrice: { price: number; periodUnit: string; periodNumberOfUnits: number } | null;
}

export interface StorePackage {
  identifier: string;
  packageType: string;
  product: StoreProduct;
}

export interface StoreOffering {
  availablePackages: StorePackage[];
}

export type PlanId = 'yearly' | 'monthly';

export interface PaywallPlan {
  id: PlanId;
  /** What to ask the store to buy. */
  packageId: string;
  title: string;
  priceLine: string;
  subLine: string | null;
  badge: string | null;
  trialDays: number | null;
  button: string;
  /** The terms in one line: the trial length and the price after it, how to cancel (Play's subscription rules). */
  terms: string;
}

export interface PaywallView {
  plans: PaywallPlan[];
  defaultPlanId: PlanId;
}

const CANCEL = 'Cancel anytime in Google Play.';

function planOf(p: StorePackage): PlanId | null {
  if (p.identifier === '$rc_annual' || p.packageType === 'ANNUAL') return 'yearly';
  if (p.identifier === '$rc_monthly' || p.packageType === 'MONTHLY') return 'monthly';
  return null;
}

/** Days of free trial the store offers on this product; null when none (or when it is not a free period of days or weeks). */
function trialDaysOf(p: StoreProduct): number | null {
  const i = p.introPrice;
  if (!i || i.price !== 0 || !(i.periodNumberOfUnits > 0)) return null;
  if (i.periodUnit === 'DAY') return i.periodNumberOfUnits;
  if (i.periodUnit === 'WEEK') return i.periodNumberOfUnits * 7;
  return null;
}

export function buildPaywallView(offering: StoreOffering | null): PaywallView | null {
  if (!offering) return null;
  const year = offering.availablePackages.find((p) => planOf(p) === 'yearly');
  const month = offering.availablePackages.find((p) => planOf(p) === 'monthly');
  const plans: PaywallPlan[] = [];

  if (year) {
    const p = year.product;
    const trial = trialDaysOf(p);
    const saving = month ? Math.round((1 - p.price / (month.product.price * 12)) * 100) : 0;
    const perMonth = p.pricePerMonthString ? `${p.pricePerMonthString} / month` : null;
    plans.push({
      id: 'yearly',
      packageId: year.identifier,
      title: 'Yearly',
      priceLine: `${p.priceString} / year`,
      subLine: perMonth ? (saving > 0 ? `${perMonth} · save ${saving}%` : perMonth) : null,
      badge: saving > 0 ? 'Best value' : null,
      trialDays: trial,
      button: trial ? `Start ${trial}-day free trial` : 'Subscribe yearly',
      terms: trial
        ? `${trial} days free, then ${p.priceString} per year. ${CANCEL}`
        : `${p.priceString} per year. ${CANCEL}`,
    });
  }
  if (month) {
    const p = month.product;
    plans.push({
      id: 'monthly',
      packageId: month.identifier,
      title: 'Monthly',
      priceLine: `${p.priceString} / month`,
      subLine: null,
      badge: null,
      trialDays: null,
      button: 'Subscribe monthly',
      terms: `${p.priceString} per month. ${CANCEL}`,
    });
  }
  return plans.length === 0 ? null : { plans, defaultPlanId: plans[0].id };
}
