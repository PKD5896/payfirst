// Business impact in rupees: does a variant make money once return (RTO) costs and the cost of
// the incentive itself are counted? Pure functions; assumptions are explicit and overridable.
import { DELIVERY_FEE, UPI_DISCOUNT } from "../../src/lib/nudges";
import { PRODUCTS } from "../../src/lib/catalog";
import { betaSample, seededRandom } from "../lib/stats";
import type { Counts } from "./analysis";

export type Assumptions = {
  visitsPerDay: number; // checkout visits per day
  aov: number; // average order value, ₹
  margin: number; // contribution margin on a delivered order
  rtoRateCod: number; // share of COD orders returned to origin
  rtoRatePrepaid: number;
  rtoCost: number; // ₹ lost per returned order
  incentive: Record<string, number>; // ₹ the seller gives up per prepaid order, per variant
};

export const DEFAULT_ASSUMPTIONS: Assumptions = {
  visitsPerDay: 2_000,
  aov: Math.round(PRODUCTS.reduce((a, p) => a + p.price, 0) / PRODUCTS.length),
  margin: 0.25,
  rtoRateCod: 0.223, // Meesho FY25: 22.3% of COD orders undelivered (low end of the 22–38% range)
  rtoRatePrepaid: 0.027, // Meesho FY25: 2.7% of prepaid orders undelivered
  rtoCost: 350, // ClickPost 2026 cost model: ~₹350 per RTO on a ₹1,200 order
  incentive: { control: 0, upi_discount: UPI_DISCOUNT, free_delivery: DELIVERY_FEE },
};

export const ASSUMPTION_SOURCES = [
  "RTO rates: Meesho prospectus FY25 (COD 22.3%, prepaid 2.7% undelivered)",
  "RTO cost: ClickPost 2026 model (~₹350 per returned order)",
  "Visits/day, margin: illustrative; override with --visits-per-day and --margin",
];

/** Contribution per checkout visit for a variant with these funnel rates. */
export function contributionPerVisit(checkoutRate: number, prepaidRate: number, incentive: number, a: Assumptions): number {
  const prepaid = Math.min(prepaidRate, checkoutRate);
  const cod = checkoutRate - prepaid;
  const rto = cod * a.rtoRateCod + prepaid * a.rtoRatePrepaid;
  const delivered = checkoutRate - rto;
  return delivered * a.aov * a.margin - rto * a.rtoCost - prepaid * incentive;
}

export type Impact = {
  key: string;
  netPerMonth: number; // vs control, ₹ (point estimate from observed rates)
  probProfit: number; // chance the true net effect is positive
  incentive: number; // ₹ per prepaid order this variant gives away
  breakEvenIncentive: number; // highest ₹ per prepaid order at which the variant still breaks even
  components: { rtoSaved: number; marginGained: number; incentiveCost: number }; // ₹/month vs control
};

const rate = (c: Counts) => (c.n ? c.conversions / c.n : 0);

/**
 * `prepaid` = goal metric counts, `checkout` = guardrail metric counts, per variant.
 * probProfit samples both rates from Beta posteriors independently (an approximation: the
 * two metrics are correlated, which makes this slightly conservative).
 */
export function impactVsControl(
  prepaid: Record<string, Counts>,
  checkout: Record<string, Counts>,
  a: Assumptions = DEFAULT_ASSUMPTIONS,
  draws = 20_000,
  seed = 2,
): Impact[] {
  const visitsPerMonth = a.visitsPerDay * 30;
  const c0 = { checkout: rate(checkout.control), prepaid: rate(prepaid.control) };
  const base = contributionPerVisit(c0.checkout, c0.prepaid, a.incentive.control ?? 0, a);

  return Object.keys(prepaid)
    .filter((k) => k !== "control")
    .map((key) => {
      const v = { checkout: rate(checkout[key]), prepaid: rate(prepaid[key]) };
      const incentive = a.incentive[key] ?? 0;
      const net = (contributionPerVisit(v.checkout, v.prepaid, incentive, a) - base) * visitsPerMonth;

      const rtoPerVisit = (x: { checkout: number; prepaid: number }) =>
        (x.checkout - x.prepaid) * a.rtoRateCod + x.prepaid * a.rtoRatePrepaid;
      const deliveredPerVisit = (x: { checkout: number; prepaid: number }) => x.checkout - rtoPerVisit(x);

      const rand = seededRandom(seed);
      const post = (c: Counts) => betaSample(1 + c.conversions, 1 + c.n - c.conversions, rand);
      let wins = 0;
      for (let i = 0; i < draws; i++) {
        const ctl = contributionPerVisit(post(checkout.control), post(prepaid.control), a.incentive.control ?? 0, a);
        const trt = contributionPerVisit(post(checkout[key]), post(prepaid[key]), incentive, a);
        if (trt > ctl) wins++;
      }

      const withoutIncentive = contributionPerVisit(v.checkout, v.prepaid, 0, a);
      return {
        key,
        netPerMonth: net,
        probProfit: wins / draws,
        incentive,
        breakEvenIncentive: v.prepaid > 0 ? (withoutIncentive - base) / v.prepaid : 0,
        components: {
          rtoSaved: (rtoPerVisit(c0) - rtoPerVisit(v)) * a.rtoCost * visitsPerMonth,
          marginGained: (deliveredPerVisit(v) - deliveredPerVisit(c0)) * a.aov * a.margin * visitsPerMonth,
          incentiveCost: v.prepaid * incentive * visitsPerMonth,
        },
      };
    });
}
