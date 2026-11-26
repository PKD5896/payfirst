// PayFirst experiment agent.
//
//   npm run agent                      analyse, explain, ask before acting
//   npm run agent -- --dry-run         same, but only show what shipping would do
//   npm run agent -- --no-prompt       report only (CI / scripts)
//   npm run agent -- --visits-per-day 5000 --margin 0.3   your own business numbers
//
// It reads the results from Flagsmith, checks them, prices them in rupees, explains them in
// English and Hindi, and only changes anything after a human types "ship" or "control".
import { createInterface } from "node:readline/promises";
import { parseArgs } from "node:util";
import { requireEnv } from "../lib/flagsmith-admin";
import { analyze } from "./analysis";
import { recommend } from "./decision";
import { DEFAULT_MODELS, explain } from "./explain";
import { FlagsmithExperiment } from "./flagsmith-data";
import { label, rupees } from "./labels";
import { ASSUMPTION_SOURCES, DEFAULT_ASSUMPTIONS, impactVsControl, type Assumptions } from "./impact";

const { values: args } = parseArgs({
  options: {
    "dry-run": { type: "boolean", default: false },
    "no-prompt": { type: "boolean", default: false },
    "no-refresh": { type: "boolean", default: false },
    "no-ai": { type: "boolean", default: false },
    answer: { type: "string" }, // testing only, and only with --dry-run
    lang: { type: "string", default: "both" },
    "visits-per-day": { type: "string" },
    margin: { type: "string" },
    "rto-cod": { type: "string" },
    "rto-cost": { type: "string" },
  },
});

const color = process.stdout.isTTY;
const paint = (code: string) => (s: string) => (color ? `\x1b[${code}m${s}\x1b[0m` : s);
const bold = paint("1");
const dim = paint("2");
const green = paint("32");
const red = paint("31");
const yellow = paint("33");
const cyan = paint("36");

const pct = (x: number) => `${(100 * x).toFixed(1)}%`;
const signedPct = (x: number) => `${x >= 0 ? "+" : ""}${(100 * x).toFixed(1)}%`;
const inr = (x: number) => `${x < 0 ? "−" : "+"}${rupees(Math.round(x))}`;
const name = (key: string) => label(key);
const section = (title: string) => console.log(`\n${bold(cyan(title))}`);

function numberArg(value: string | undefined, fallback: number): number {
  if (value === undefined) return fallback;
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0) throw new Error(`Invalid number: ${value}`);
  return n;
}

async function main() {
  const assumptions: Assumptions = {
    ...DEFAULT_ASSUMPTIONS,
    visitsPerDay: numberArg(args["visits-per-day"], DEFAULT_ASSUMPTIONS.visitsPerDay),
    margin: numberArg(args.margin, DEFAULT_ASSUMPTIONS.margin),
    rtoRateCod: numberArg(args["rto-cod"], DEFAULT_ASSUMPTIONS.rtoRateCod),
    rtoCost: numberArg(args["rto-cost"], DEFAULT_ASSUMPTIONS.rtoCost),
  };
  const experiment = new FlagsmithExperiment(requireEnv("FLAGSMITH_ENVIRONMENT_KEY"), requireEnv("FLAGSMITH_EXPERIMENT_ID"));

  console.log(bold("PayFirst experiment agent"));
  if (!args["no-refresh"]) await experiment.refresh((m) => console.log(dim(m)));
  const data = await experiment.load();
  console.log(`${bold(data.name)} ${dim(`(experiment ${data.id}, ${data.status}, results as of ${data.asOf ?? "?"})`)}`);
  console.log(dim(`Hypothesis: ${data.hypothesis}`));

  const analysis = analyze(data);
  const checkoutMetric = data.guardrails.find((g) => g.name === "checkout_completed");
  const impacts = checkoutMetric ? impactVsControl(data.goal.counts, checkoutMetric.counts, assumptions) : [];
  const rec = recommend(analysis, impacts);

  section(`Goal: ${data.goal.name}`);
  console.log(dim("  Variant                  Shoppers  Paid upfront          Lift vs control   Chance to beat control   Chance to be best"));
  for (const v of analysis.variants) {
    const inf = v.inference;
    const row =
      `  ${name(v.key).padEnd(24)} ${String(v.n).padStart(8)}  ${pct(v.rate).padStart(12)}   ` +
      `${(inf ? `${signedPct(inf.lift)} (${signedPct(inf.ciLow)}…${signedPct(inf.ciHigh)})` : "—").padStart(22)}   ` +
      `${(inf ? pct(inf.chanceToWin) : "—").padStart(22)}   ${pct(v.probBest).padStart(17)}`;
    console.log(v.key === analysis.winner ? green(row) : row);
  }

  for (const g of analysis.guardrails) {
    section(`Guardrail: ${g.name} (must not decrease)`);
    for (const v of g.variants) {
      const inf = v.inference;
      const status = v.breached ? red("✗ breached") : inf ? green("✓ ok") : "";
      console.log(`  ${name(v.key).padEnd(24)} ${pct(v.rate).padStart(7)}   ${inf ? signedPct(inf.lift).padStart(7) : "      —"}   ${status}`);
    }
  }

  section("Safety checks");
  for (const c of analysis.checks) console.log(`  ${c.ok ? green("✓") : red("✗")} ${c.name.padEnd(26)} ${dim(c.detail)}`);

  if (impacts.length) {
    section(`Money, vs the neutral checkout (${assumptions.visitsPerDay.toLocaleString("en-IN")} checkout visits/day)`);
    console.log(dim("  Variant                  Net per month   Chance of profit   Break-even cost per UPI order   (fewer returns · extra orders · offer cost)"));
    for (const i of impacts) {
      const net = inr(i.netPerMonth);
      const c = i.components;
      console.log(
        `  ${name(i.key).padEnd(24)} ${(i.netPerMonth >= 0 ? green : red)(net.padStart(13))}   ${pct(i.probProfit).padStart(16)}   ` +
          `${`${rupees(i.breakEvenIncentive)} (costs ${rupees(i.incentive)})`.padStart(29)}   ` +
          dim(`${inr(c.rtoSaved)} · ${inr(c.marginGained)} · ${inr(-c.incentiveCost)}`),
      );
    }
    console.log(dim(`  Assumptions: AOV ₹${assumptions.aov}, margin ${pct(assumptions.margin)}, COD returns ${pct(assumptions.rtoRateCod)}, prepaid returns ${pct(assumptions.rtoRatePrepaid)}, ₹${assumptions.rtoCost} per return.`));
    for (const s of ASSUMPTION_SOURCES) console.log(dim(`  · ${s}`));
  }

  section("Recommendation");
  const tone = rec.action === "ship" ? green : rec.action === "keep_running" ? yellow : red;
  console.log(`  ${bold(tone(rec.headline))}`);
  for (const r of rec.reasons) console.log(`  · ${r}`);

  const text = await explain(analysis, impacts, rec, {
    apiKey: args["no-ai"] ? undefined : process.env.GEMINI_API_KEY?.trim(),
    disabledReason: args["no-ai"] ? "AI turned off with --no-ai" : undefined,
    models: process.env.GEMINI_MODEL?.trim() ? [process.env.GEMINI_MODEL.trim()] : DEFAULT_MODELS,
    visitsPerDay: assumptions.visitsPerDay,
  });
  const src = text.source === "gemini" ? `written by ${text.model} from the numbers above` : `template${text.note ? `; ${text.note}` : ""}`;
  if (args.lang !== "hi") {
    section(`In plain English ${dim(`(${src})`)}`);
    console.log(`  ${text.en}`);
  }
  if (args.lang !== "en") {
    section(`आसान हिंदी में ${dim(`(${src})`)}`);
    console.log(`  ${text.hi}`);
  }

  // --- Human decision -------------------------------------------------------------------
  if (data.status !== "running" && data.status !== "paused") {
    console.log(dim(`\nThe experiment is ${data.status}; nothing to decide.`));
    return;
  }
  if (args.answer !== undefined && !args["dry-run"]) {
    throw new Error("--answer only works with --dry-run: a real rollout needs a person at the keyboard.");
  }
  if (args["no-prompt"] || (!process.stdin.isTTY && args.answer === undefined)) {
    console.log(dim("\nNo changes made (report only)."));
    return;
  }

  const shippable = analysis.winner; // never offer to ship something that failed a safety check
  section("Your decision");
  if (shippable) {
    const warn = rec.action === "ship" ? "" : red(" (against the recommendation)");
    console.log(`  ship     Roll out ${bold(name(shippable))} to 100% and end the experiment${warn}. Cannot be undone.`);
  }
  console.log(`  control  End the experiment and keep ${name("control")} for everyone. Cannot be undone.`);
  console.log(`  Enter    Keep the experiment running.`);

  let answer: string;
  if (args.answer !== undefined) {
    answer = args.answer.trim().toLowerCase();
    console.log(`\n> ${answer}`);
  } else {
    const rl = createInterface({ input: process.stdin, output: process.stdout });
    answer = (await rl.question("\n> ")).trim().toLowerCase();
    rl.close();
  }

  if (answer === "ship" && shippable) {
    const optionId = data.optionIds[shippable];
    if (args["dry-run"]) {
      console.log(yellow(`DRY RUN: would POST .../experiments/${data.id}/complete/ {"rollout_decision":"variant","rollout_variant":${optionId}}`));
      return;
    }
    await experiment.shipVariant(optionId);
    const after = await experiment.status();
    console.log(green(`Shipped ${name(shippable)}: experiment ${after.status}, rollout decision "${after.rollout_decision}".`));
  } else if (answer === "control") {
    if (args["dry-run"]) {
      console.log(yellow(`DRY RUN: would POST .../experiments/${data.id}/complete/ {"rollout_decision":"control"}`));
      return;
    }
    await experiment.keepControl();
    const after = await experiment.status();
    console.log(green(`Kept the neutral checkout: experiment ${after.status}.`));
  } else {
    console.log("No changes made. The experiment keeps running.");
  }
}

main().catch((err) => {
  console.error(red(err instanceof Error ? err.message : String(err)));
  process.exit(1);
});
