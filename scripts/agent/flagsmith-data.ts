// Reads the experiment, its variants and its results from the Flagsmith Admin API, and ships
// a decision. Results are recomputed on request at most once every 5 minutes.
import { admin, type Paginated } from "../lib/flagsmith-admin";
import type { ExpectedDirection, ExperimentData, Inference, MetricResult } from "./analysis";

type ApiExperiment = {
  id: number;
  name: string;
  hypothesis: string;
  status: string;
  started_at: string | null;
  feature: number | { id: number };
  metrics: { metric: number; metric_name: string; expected_direction: ExpectedDirection }[];
  experiment_rollout: { multivariate_feature_state_values: { multivariate_feature_option: number; percentage_allocation: number }[] };
};
type ApiResults = {
  results: {
    as_of: string | null;
    is_final: boolean;
    payload: {
      srm_p_value: number | null;
      metrics: {
        metric_id: number;
        variants: Record<string, { n: number; sum: number }>;
        inference: Record<string, { lift: number; ci_low: number; ci_high: number; chance_to_win: number } | null>;
      }[];
    } | null;
  } | null;
};

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export class FlagsmithExperiment {
  private readonly base: string;
  constructor(
    private readonly envKey: string,
    private readonly experimentId: string,
  ) {
    this.base = `environments/${envKey}/experiments/${experimentId}`;
  }

  /** Ask Flagsmith to recompute, then wait for fresher results. Returns a note for the report. */
  async refresh(log: (msg: string) => void): Promise<void> {
    const before = await admin<ApiResults>(`${this.base}/results/`);
    try {
      await admin(`${this.base}/results/refresh/`, { method: "POST" });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      log(msg.includes("429") ? "Results were refreshed less than 5 minutes ago; using the latest computed results." : `Could not refresh results (${msg.slice(0, 120)}); using the latest computed results.`);
      return;
    }
    log("Asked Flagsmith to recompute the results…");
    for (let i = 0; i < 24; i++) {
      await sleep(5_000);
      const now = await admin<ApiResults>(`${this.base}/results/`);
      if (now.results?.as_of && now.results.as_of !== before.results?.as_of) return;
    }
    log("Recompute is taking a while; using the latest computed results.");
  }

  async load(): Promise<ExperimentData> {
    const [env, exp, res] = await Promise.all([
      admin<{ project: number }>(`environments/${this.envKey}/`),
      admin<ApiExperiment>(`${this.base}/`),
      admin<ApiResults>(`${this.base}/results/`),
    ]);
    const featureId = typeof exp.feature === "number" ? exp.feature : exp.feature.id;
    const opts = await admin<Paginated<{ id: number; key: string | null }> | { id: number; key: string | null }[]>(
      `projects/${env.project}/features/${featureId}/mv-options/`,
    );
    const options = Array.isArray(opts) ? opts : opts.results;
    const keyById = new Map(options.map((o) => [o.id, o.key ?? String(o.id)]));

    const allocations: Record<string, number> = {};
    const optionIds: Record<string, number> = {};
    let treatmentShare = 0;
    for (const mv of exp.experiment_rollout.multivariate_feature_state_values) {
      const key = keyById.get(mv.multivariate_feature_option) ?? String(mv.multivariate_feature_option);
      allocations[key] = mv.percentage_allocation;
      optionIds[key] = mv.multivariate_feature_option;
      treatmentShare += mv.percentage_allocation;
    }
    allocations.control = 100 - treatmentShare;

    const payload = res.results?.payload;
    if (!payload) throw new Error("Flagsmith has no computed results yet. Send traffic, then run the agent again.");

    const toMetric = (m: ApiExperiment["metrics"][number]): MetricResult => {
      const r = payload.metrics.find((x) => x.metric_id === m.metric);
      if (!r) throw new Error(`No results for metric ${m.metric_name}`);
      const inference: Record<string, Inference | null> = {};
      for (const [k, v] of Object.entries(r.inference ?? {})) {
        inference[k] = v && { lift: v.lift, ciLow: v.ci_low, ciHigh: v.ci_high, chanceToWin: v.chance_to_win };
      }
      return {
        name: m.metric_name,
        expected: m.expected_direction,
        counts: Object.fromEntries(Object.entries(r.variants).map(([k, v]) => [k, { n: v.n, conversions: v.sum }])),
        inference,
      };
    };

    const goalMeta = exp.metrics.find((m) => m.expected_direction === "increase" || m.expected_direction === "decrease");
    if (!goalMeta) throw new Error("The experiment has no goal metric");
    return {
      id: exp.id,
      name: exp.name,
      hypothesis: exp.hypothesis,
      status: exp.status,
      startedAt: exp.started_at,
      asOf: res.results?.as_of ?? null,
      allocations,
      optionIds,
      goal: toMetric(goalMeta),
      guardrails: exp.metrics.filter((m) => m !== goalMeta).map(toMetric),
      flagsmithSrmPValue: payload.srm_p_value,
    };
  }

  /** Ends the experiment and rolls the chosen variant out to 100%. Cannot be undone. */
  async shipVariant(optionId: number): Promise<void> {
    await admin(`${this.base}/complete/`, { method: "POST", body: { rollout_decision: "variant", rollout_variant: optionId } });
  }

  /** Ends the experiment and keeps the control experience for everyone. Cannot be undone. */
  async keepControl(): Promise<void> {
    await admin(`${this.base}/complete/`, { method: "POST", body: { rollout_decision: "control" } });
  }

  async status(): Promise<{ status: string; rollout_decision?: string | null }> {
    return admin(`${this.base}/`);
  }
}
