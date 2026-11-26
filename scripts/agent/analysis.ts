// Statistical analysis of the experiment results. Pure functions: no network, fully testable.
import { betaSample, chiSquareTest, seededRandom } from "../lib/stats";

export type Counts = { n: number; conversions: number };
export type Inference = { lift: number; ciLow: number; ciHigh: number; chanceToWin: number };
export type ExpectedDirection = "increase" | "decrease" | "not_increase" | "not_decrease";

export type MetricResult = {
  name: string;
  expected: ExpectedDirection;
  counts: Record<string, Counts>; // by variant key, including "control"
  inference: Record<string, Inference | null>; // Flagsmith's treatment-vs-control inference
};

export type ExperimentData = {
  id: number;
  name: string;
  hypothesis: string;
  status: string;
  startedAt: string | null;
  asOf: string | null;
  allocations: Record<string, number>; // configured split in %, including control
  optionIds: Record<string, number>; // Flagsmith multivariate option id per treatment key
  goal: MetricResult;
  guardrails: MetricResult[];
  flagsmithSrmPValue: number | null;
};

export const THRESHOLDS = {
  minPerArm: 50, // Flagsmith shows "collecting data" below this
  minConversionsPerArm: 5,
  srmAlpha: 0.01,
  winProbability: 0.95, // Flagsmith's "winning" threshold
};

export type VariantStats = Counts & {
  key: string;
  rate: number;
  inference: Inference | null;
  probBest: number;
};

export type GuardrailStats = {
  name: string;
  expected: ExpectedDirection;
  variants: { key: string; rate: number; inference: Inference | null; breached: boolean }[];
};

export type Check = { name: string; ok: boolean; detail: string };

export type Analysis = {
  variants: VariantStats[];
  guardrails: GuardrailStats[];
  srmPValue: number;
  candidate: string | null; // best treatment by chance of being best
  checks: Check[];
  winner: string | null; // candidate that passed every check
};

const pct = (x: number) => `${(100 * x).toFixed(1)}%`;

/** Probability that each variant has the highest true rate (Beta(1,1) prior, Monte Carlo). */
export function probabilityBest(counts: Record<string, Counts>, draws = 50_000, seed = 1): Record<string, number> {
  const keys = Object.keys(counts);
  const wins = Object.fromEntries(keys.map((k) => [k, 0]));
  const rand = seededRandom(seed);
  for (let i = 0; i < draws; i++) {
    let bestKey = keys[0];
    let best = -1;
    for (const k of keys) {
      const { n, conversions } = counts[k];
      const x = betaSample(1 + conversions, 1 + n - conversions, rand);
      if (x > best) {
        best = x;
        bestKey = k;
      }
    }
    wins[bestKey]++;
  }
  return Object.fromEntries(keys.map((k) => [k, wins[k] / draws]));
}

/** A guardrail is breached when Flagsmith's 95% interval says it moved the wrong way. */
function isBreached(expected: ExpectedDirection, inf: Inference | null): boolean {
  if (!inf) return false;
  if (expected === "not_decrease" || expected === "increase") return inf.ciHigh < 0;
  return inf.ciLow > 0; // not_increase / decrease
}

export function analyze(data: ExperimentData, draws = 50_000): Analysis {
  const goal = data.goal;
  const keys = Object.keys(goal.counts);
  const probBest = probabilityBest(goal.counts, draws);

  const variants: VariantStats[] = keys.map((key) => {
    const c = goal.counts[key];
    return { key, ...c, rate: c.n ? c.conversions / c.n : 0, inference: goal.inference[key] ?? null, probBest: probBest[key] };
  });

  const guardrails: GuardrailStats[] = data.guardrails.map((g) => ({
    name: g.name,
    expected: g.expected,
    variants: Object.entries(g.counts).map(([key, c]) => ({
      key,
      rate: c.n ? c.conversions / c.n : 0,
      inference: g.inference[key] ?? null,
      breached: isBreached(g.expected, g.inference[key] ?? null),
    })),
  }));

  // Sample-ratio mismatch: observed exposures vs the configured split.
  const srmPValue =
    data.flagsmithSrmPValue ??
    chiSquareTest(
      keys.map((k) => goal.counts[k].n),
      keys.map((k) => data.allocations[k] ?? 0),
    ).pValue;

  const treatments = variants.filter((v) => v.key !== "control");
  const candidate = treatments.length ? treatments.reduce((a, b) => (b.probBest > a.probBest ? b : a)).key : null;
  const cand = variants.find((v) => v.key === candidate);

  const smallest = variants.reduce((a, b) => (b.n < a.n ? b : a));
  const fewestConv = variants.reduce((a, b) => (b.conversions < a.conversions ? b : a));
  const breaches = guardrails.flatMap((g) => g.variants.filter((v) => v.key === candidate && v.breached).map(() => g.name));

  const checks: Check[] = [
    {
      name: "Enough data",
      ok: smallest.n >= THRESHOLDS.minPerArm && fewestConv.conversions >= THRESHOLDS.minConversionsPerArm,
      detail: `smallest group ${smallest.n} shoppers (need ${THRESHOLDS.minPerArm}), fewest conversions ${fewestConv.conversions} (need ${THRESHOLDS.minConversionsPerArm})`,
    },
    {
      name: "Traffic split is healthy",
      ok: srmPValue >= THRESHOLDS.srmAlpha,
      detail: `sample-ratio check p = ${srmPValue.toPrecision(3)} (problem if below ${THRESHOLDS.srmAlpha})`,
    },
    {
      name: "Clear winner",
      ok: !!cand && (cand.inference?.chanceToWin ?? 0) >= THRESHOLDS.winProbability && cand.probBest >= THRESHOLDS.winProbability,
      detail: cand
        ? `${cand.key}: ${pct(cand.inference?.chanceToWin ?? 0)} chance to beat control, ${pct(cand.probBest)} chance to be best (need ${pct(THRESHOLDS.winProbability)})`
        : "no treatment variants",
    },
    {
      name: "Guardrails hold",
      ok: breaches.length === 0,
      detail: breaches.length ? `${candidate} hurts ${breaches.join(", ")}` : `no guardrail moved the wrong way for ${candidate}`,
    },
  ];

  return { variants, guardrails, srmPValue, candidate, checks, winner: checks.every((c) => c.ok) ? candidate : null };
}
