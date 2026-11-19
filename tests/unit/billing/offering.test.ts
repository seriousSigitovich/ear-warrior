// Spec 025 FR-006/FR-018: what the paywall shows of the store's offering — the yearly plan first and selected, the monthly
// equivalent and the saving, the trial only when the store offers it, and the price that applies after it. Pure.
import {
  buildPaywallView,
  type StoreOffering,
  type StorePackage,
} from '../../../src/services/billing/offering';

const yearly = (over: Partial<StorePackage['product']> = {}): StorePackage => ({
  identifier: '$rc_annual',
  packageType: 'ANNUAL',
  product: {
    identifier: 'ear_warrior_pro:yearly',
    price: 39.99,
    priceString: '€39.99',
    currencyCode: 'EUR',
    pricePerMonthString: '€3.33',
    introPrice: { price: 0, periodUnit: 'DAY', periodNumberOfUnits: 7 },
    ...over,
  },
});
const monthly = (over: Partial<StorePackage['product']> = {}): StorePackage => ({
  identifier: '$rc_monthly',
  packageType: 'MONTHLY',
  product: {
    identifier: 'ear_warrior_pro:monthly',
    price: 4.99,
    priceString: '€4.99',
    currencyCode: 'EUR',
    pricePerMonthString: '€4.99',
    introPrice: null,
    ...over,
  },
});
const offering = (...p: StorePackage[]): StoreOffering => ({ availablePackages: p });

describe('buildPaywallView', () => {
  it('lists the yearly plan first and selected, then the monthly', () => {
    const v = buildPaywallView(offering(monthly(), yearly()))!;
    expect(v.plans.map((p) => p.id)).toEqual(['yearly', 'monthly']);
    expect(v.defaultPlanId).toBe('yearly');
  });

  it('the yearly plan shows its price, the monthly equivalent and the saving against 12 monthly payments', () => {
    const y = buildPaywallView(offering(yearly(), monthly()))!.plans[0];
    expect(y.priceLine).toBe('€39.99 / year');
    expect(y.subLine).toBe('€3.33 / month · save 33%');
    expect(y.badge).toBe('Best value');
    expect(y.packageId).toBe('$rc_annual');
  });

  it('the trial is on the yearly plan, with the price that applies after it, in the button and the terms (FR-018)', () => {
    const y = buildPaywallView(offering(yearly(), monthly()))!.plans[0];
    expect(y.trialDays).toBe(7);
    expect(y.button).toBe('Start 7-day free trial');
    expect(y.terms).toBe('7 days free, then €39.99 per year. Cancel anytime in Google Play.');
  });

  it('without an intro offer (the learner already had the trial) the yearly plan has no trial text', () => {
    const y = buildPaywallView(offering(yearly({ introPrice: null }), monthly()))!.plans[0];
    expect(y.trialDays).toBeNull();
    expect(y.button).toBe('Subscribe yearly');
    expect(y.terms).toBe('€39.99 per year. Cancel anytime in Google Play.');
  });

  it('a paid intro price is not a free trial', () => {
    const y = buildPaywallView(
      offering(
        yearly({ introPrice: { price: 1.99, periodUnit: 'MONTH', periodNumberOfUnits: 1 } }),
        monthly(),
      ),
    )!.plans[0];
    expect(y.trialDays).toBeNull();
  });

  it('a trial given in weeks is counted in days', () => {
    const y = buildPaywallView(
      offering(yearly({ introPrice: { price: 0, periodUnit: 'WEEK', periodNumberOfUnits: 1 } })),
    )!.plans[0];
    expect(y.trialDays).toBe(7);
    expect(y.terms.startsWith('7 days free')).toBe(true);
  });

  it('the monthly plan has no trial and no saving', () => {
    const m = buildPaywallView(offering(yearly(), monthly()))!.plans[1];
    expect(m.priceLine).toBe('€4.99 / month');
    expect(m.subLine).toBeNull();
    expect(m.badge).toBeNull();
    expect(m.trialDays).toBeNull();
    expect(m.button).toBe('Subscribe monthly');
    expect(m.terms).toBe('€4.99 per month. Cancel anytime in Google Play.');
  });

  it('prices are the store strings, in the learner currency, never rebuilt', () => {
    const v = buildPaywallView(
      offering(
        yearly({
          priceString: '$42.99',
          currencyCode: 'USD',
          pricePerMonthString: '$3.58',
          price: 42.99,
        }),
        monthly({ priceString: '$5.49', price: 5.49 }),
      ),
    )!;
    expect(v.plans[0].priceLine).toBe('$42.99 / year');
    expect(v.plans[1].priceLine).toBe('$5.49 / month');
  });

  it('with only one plan, that plan is the default', () => {
    const v = buildPaywallView(offering(monthly()))!;
    expect(v.plans.map((p) => p.id)).toEqual(['monthly']);
    expect(v.defaultPlanId).toBe('monthly');
  });

  it('a yearly plan with no monthly one to compare to shows no saving', () => {
    const y = buildPaywallView(offering(yearly()))!.plans[0];
    expect(y.subLine).toBe('€3.33 / month');
    expect(y.badge).toBeNull();
  });

  it('packages it does not know are ignored; nothing usable, or no offering, is no view', () => {
    const other: StorePackage = { ...monthly(), identifier: 'weekly', packageType: 'WEEKLY' };
    expect(buildPaywallView(offering(other))).toBeNull();
    expect(buildPaywallView(offering())).toBeNull();
    expect(buildPaywallView(null)).toBeNull();
  });

  it('finds a package by its type when the identifier is custom', () => {
    const custom: StorePackage = { ...yearly(), identifier: 'my_year' };
    expect(buildPaywallView(offering(custom))!.plans[0].id).toBe('yearly');
  });
});
