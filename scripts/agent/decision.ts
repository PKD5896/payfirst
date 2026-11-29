// Turns the statistics and the money into one recommendation. Deterministic: the language
// model only explains this decision, it never makes it.
import type { Analysis } from "./analysis";
import type { Impact } from "./impact";
import { label, rupees } from "./labels";

export const MIN_PROFIT_PROBABILITY = 0.8;

export type Recommendation = {
  action: "ship" | "keep_running" | "dont_ship";
  variant: string | null; // the variant the recommendation is about
  headline: string;
  reasons: string[];
};

const pct = (x: number) => `${(100 * x).toFixed(1)}%`;

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

export function recommend(analysis: Analysis, impacts: Impact[]): Recommendation {
  const failed = analysis.checks.filter((c) => !c.ok);
  const candidate = analysis.candidate;

  if (!analysis.winner) {
    const blocking = failed.find((c) => c.name === "Traffic split is healthy" || c.name === "Guardrails hold");
    if (blocking) {
      return {
        action: "dont_ship",
        variant: candidate,
        headline: `Don't ship: ${blocking.name.toLowerCase()} check failed.`,
        reasons: [blocking.detail, "Investigate before trusting these results."],
      };
    }
    return {
      action: "keep_running",
      variant: candidate,
      headline: "Keep the experiment running: there is no clear winner yet.",
      reasons: failed.map((c) => `${c.name}: ${c.detail}`),
    };
  }

  const impact = impacts.find((i) => i.key === analysis.winner);
  if (!impact) {
    return { action: "ship", variant: analysis.winner, headline: `Ship ${label(analysis.winner)}.`, reasons: ["Passed every check."] };
  }

  const money = `${impact.netPerMonth >= 0 ? "+" : "−"}${rupees(impact.netPerMonth)}/month at your volume (chance of profit ${pct(impact.probProfit)})`;
  if (impact.netPerMonth > 0 && impact.probProfit >= MIN_PROFIT_PROBABILITY) {
    return {
      action: "ship",
      variant: analysis.winner,
      headline: `Ship ${label(analysis.winner)} to everyone.`,
      reasons: ["It wins on prepaid orders and passes every safety check.", `Net effect: ${money}.`],
    };
  }

  const deadweight =
    "Most of the cost goes to shoppers who would have paid by UPI anyway. Next: test it only where COD is most common (e.g. Tier-3 cities).";
  if (impact.netPerMonth > 0) {
    return {
      action: "dont_ship",
      variant: analysis.winner,
      headline: `${cap(label(analysis.winner))} wins on prepaid orders and looks profitable, but not certain enough for a full rollout.`,
      reasons: [
        `Net effect: ${money}; a full rollout needs at least ${pct(MIN_PROFIT_PROBABILITY)}.`,
        `It stays profitable while the incentive costs under ${rupees(impact.breakEvenIncentive)} per prepaid order (it costs ${rupees(impact.incentive)}).`,
        deadweight,
      ],
    };
  }
  return {
    action: "dont_ship",
    variant: analysis.winner,
    headline: `${cap(label(analysis.winner))} wins on prepaid orders, but rolling it out to everyone isn't clearly profitable.`,
    reasons: [
      `Net effect: ${money}.`,
      `It breaks even only if the incentive costs at most ${rupees(impact.breakEvenIncentive)} per prepaid order (it costs ${rupees(impact.incentive)}).`,
      deadweight,
    ],
  };
}
