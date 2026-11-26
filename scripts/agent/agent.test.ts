import { describe, expect, it } from "vitest";
import { analyze, probabilityBest, type ExperimentData } from "./analysis";
import { recommend } from "./decision";
import { DEFAULT_ASSUMPTIONS, contributionPerVisit, impactVsControl } from "./impact";

// The real experiment's numbers (3,000 simulated shoppers, Flagsmith results 2026-11-26).
const REAL: ExperimentData = {
  id: 536,
  name: "COD vs UPI-prepaid nudge",
  hypothesis: "₹25 off raises prepaid orders by ≥15%",
  status: "running",
  startedAt: "2026-11-26T05:45:44Z",
  asOf: "2026-11-26T05:48:01Z",
  allocations: { control: 34, upi_discount: 33, free_delivery: 33 },
  optionIds: { upi_discount: 37002, free_delivery: 37003 },
  goal: {
    name: "prepaid_order_completed",
    expected: "increase",
    counts: { control: { n: 1031, conversions: 310 }, upi_discount: { n: 974, conversions: 312 }, free_delivery: { n: 995, conversions: 359 } },
    inference: {
      control: null,
      upi_discount: { lift: 0.065, ciLow: -0.074, ciHigh: 0.204, chanceToWin: 0.821 },
      free_delivery: { lift: 0.2, ciLow: 0.05, ciHigh: 0.349, chanceToWin: 0.996 },
    },
  },
  guardrails: [
    {
      name: "checkout_completed",
      expected: "not_decrease",
      counts: { control: { n: 1031, conversions: 717 }, upi_discount: { n: 974, conversions: 695 }, free_delivery: { n: 995, conversions: 724 } },
      inference: {
        control: null,
        upi_discount: { lift: 0.026, ciLow: -0.032, ciHigh: 0.084, chanceToWin: 0.81 },
        free_delivery: { lift: 0.046, ciLow: -0.012, ciHigh: 0.104, chanceToWin: 0.941 },
      },
    },
  ],
  flagsmithSrmPValue: null,
};

const withGoal = (patch: Partial<ExperimentData["goal"]>): ExperimentData => ({ ...REAL, goal: { ...REAL.goal, ...patch } });

describe("probabilityBest", () => {
  it("sums to 1 and favours the clearly better arm", () => {
    const p = probabilityBest({ a: { n: 1000, conversions: 300 }, b: { n: 1000, conversions: 400 } }, 20_000);
    expect(p.a + p.b).toBeCloseTo(1);
    expect(p.b).toBeGreaterThan(0.99);
  });

  it("is about even for identical arms", () => {
    const p = probabilityBest({ a: { n: 500, conversions: 100 }, b: { n: 500, conversions: 100 } }, 20_000);
    expect(p.a).toBeGreaterThan(0.45);
    expect(p.a).toBeLessThan(0.55);
  });
});

describe("analyze", () => {
  it("finds free_delivery as the winner on the real data", () => {
    const a = analyze(REAL, 20_000);
    expect(a.candidate).toBe("free_delivery");
    expect(a.winner).toBe("free_delivery");
    expect(a.checks.every((c) => c.ok)).toBe(true);
    expect(a.srmPValue).toBeGreaterThan(0.01);
    expect(a.variants.find((v) => v.key === "free_delivery")!.probBest).toBeGreaterThan(0.95);
  });

  it("refuses a winner without enough data", () => {
    const a = analyze(
      withGoal({ counts: { control: { n: 30, conversions: 9 }, upi_discount: { n: 30, conversions: 10 }, free_delivery: { n: 30, conversions: 20 } } }),
      5_000,
    );
    expect(a.checks.find((c) => c.name === "Enough data")!.ok).toBe(false);
    expect(a.winner).toBeNull();
  });

  it("flags a broken traffic split", () => {
    const a = analyze({ ...REAL, flagsmithSrmPValue: 0.0001 }, 5_000);
    expect(a.checks.find((c) => c.name === "Traffic split is healthy")!.ok).toBe(false);
    expect(a.winner).toBeNull();
  });

  it("blocks a winner that breaks a guardrail", () => {
    const broken: ExperimentData = {
      ...REAL,
      guardrails: [
        {
          ...REAL.guardrails[0],
          inference: { ...REAL.guardrails[0].inference, free_delivery: { lift: -0.12, ciLow: -0.2, ciHigh: -0.04, chanceToWin: 0.001 } },
        },
      ],
    };
    const a = analyze(broken, 5_000);
    expect(a.checks.find((c) => c.name === "Guardrails hold")!.ok).toBe(false);
    expect(recommend(a, []).action).toBe("dont_ship");
  });
});

describe("impact", () => {
  it("prepaid orders cost less in returns than COD orders", () => {
    const allCod = contributionPerVisit(0.7, 0, 0, DEFAULT_ASSUMPTIONS);
    const allPrepaid = contributionPerVisit(0.7, 0.7, 0, DEFAULT_ASSUMPTIONS);
    expect(allPrepaid).toBeGreaterThan(allCod);
  });

  it("charges the incentive on every prepaid order, including ones that would have happened anyway", () => {
    const [fd] = impactVsControl(
      { control: { n: 1000, conversions: 300 }, free_delivery: { n: 1000, conversions: 300 } },
      { control: { n: 1000, conversions: 700 }, free_delivery: { n: 1000, conversions: 700 } },
      DEFAULT_ASSUMPTIONS,
      2_000,
    );
    // No lift at all: the variant just gives ₹40 away on 30% of visits.
    expect(fd.netPerMonth).toBeCloseTo(-0.3 * 40 * DEFAULT_ASSUMPTIONS.visitsPerDay * 30, 0);
    expect(fd.probProfit).toBeLessThan(0.05);
  });

  it("break-even incentive makes the net effect zero", () => {
    const imp = impactVsControl(REAL.goal.counts, REAL.guardrails[0].counts, DEFAULT_ASSUMPTIONS, 2_000);
    for (const i of imp) {
      const atBreakEven = impactVsControl(REAL.goal.counts, REAL.guardrails[0].counts, {
        ...DEFAULT_ASSUMPTIONS,
        incentive: { ...DEFAULT_ASSUMPTIONS.incentive, [i.key]: i.breakEvenIncentive },
      }, 500);
      expect(atBreakEven.find((x) => x.key === i.key)!.netPerMonth).toBeCloseTo(0, 0);
    }
  });

  it("components add up to the net effect", () => {
    for (const i of impactVsControl(REAL.goal.counts, REAL.guardrails[0].counts, DEFAULT_ASSUMPTIONS, 500)) {
      const { rtoSaved, marginGained, incentiveCost } = i.components;
      expect(rtoSaved + marginGained - incentiveCost).toBeCloseTo(i.netPerMonth, 0);
    }
  });
});

describe("recommend", () => {
  it("ships a winner that is clearly profitable", () => {
    const a = analyze(REAL, 5_000);
    const r = recommend(a, [{ key: "free_delivery", netPerMonth: 50_000, probProfit: 0.9, incentive: 40, breakEvenIncentive: 60, components: { rtoSaved: 0, marginGained: 0, incentiveCost: 0 } }]);
    expect(r).toMatchObject({ action: "ship", variant: "free_delivery" });
  });

  it("does not ship a statistical winner that loses money", () => {
    const a = analyze(REAL, 5_000);
    const r = recommend(a, [{ key: "free_delivery", netPerMonth: -10_000, probProfit: 0.45, incentive: 40, breakEvenIncentive: 39, components: { rtoSaved: 0, marginGained: 0, incentiveCost: 0 } }]);
    expect(r.action).toBe("dont_ship");
    expect(r.reasons.join(" ")).toContain("₹39");
  });

  it("keeps running when there is no clear winner yet", () => {
    const a = analyze(
      withGoal({
        inference: { control: null, upi_discount: { lift: 0.02, ciLow: -0.1, ciHigh: 0.14, chanceToWin: 0.6 }, free_delivery: { lift: 0.03, ciLow: -0.1, ciHigh: 0.15, chanceToWin: 0.65 } },
        counts: { control: { n: 1000, conversions: 300 }, upi_discount: { n: 1000, conversions: 305 }, free_delivery: { n: 1000, conversions: 308 } },
      }),
      5_000,
    );
    expect(recommend(a, []).action).toBe("keep_running");
  });
});

describe("rupees", () => {
  it("shows paise only when they matter", async () => {
    const { rupees } = await import("./labels");
    expect(rupees(40)).toBe("₹40");
    expect(rupees(39.5)).toBe("₹39.50");
    expect(rupees(-115024)).toBe("₹1,15,024");
    expect(rupees(19.04)).toBe("₹19.04");
  });
});
