// Plain-language explanation in English and Hindi. Gemini (free tier) writes it from the
// agent's computed facts; it never decides anything. Without a key, or if Gemini fails or
// returns something unusable, built-in templates are used instead.
import { GoogleGenAI } from "@google/genai";
import type { Analysis } from "./analysis";
import type { Recommendation } from "./decision";
import type { Impact } from "./impact";

import { label, rupees } from "./labels";

export type Explanation = { en: string; hi: string; source: "gemini" | "template" };

const pct = (x: number) => `${(100 * x).toFixed(1)}%`;
const inr = rupees;

/** The only numbers the explanation may use. */
export function buildFacts(analysis: Analysis, impacts: Impact[], rec: Recommendation, visitsPerDay: number) {
  return {
    question: "Which checkout nudge gets more shoppers to pay upfront by UPI instead of Cash on Delivery?",
    variants: analysis.variants.map((v) => ({
      name: label(v.key, "en"),
      paid_upfront_rate: pct(v.rate),
      lift_vs_neutral: v.inference ? pct(v.inference.lift) : null,
      chance_to_beat_neutral: v.inference ? pct(v.inference.chanceToWin) : null,
      chance_to_be_best: pct(v.probBest),
    })),
    safety_checks: analysis.checks.map((c) => `${c.ok ? "passed" : "FAILED"}: ${c.name}`),
    money_at_volume: `${visitsPerDay.toLocaleString("en-IN")} checkout visits per day`,
    money: impacts.map((i) => ({
      name: label(i.key, "en"),
      net_per_month: `${i.netPerMonth >= 0 ? "+" : "-"}${inr(i.netPerMonth)}`,
      chance_of_profit: pct(i.probProfit),
      break_even_cost_per_upi_order: inr(i.breakEvenIncentive),
    })),
    recommendation: { action: rec.action, about: label(rec.variant, "en"), headline: rec.headline, reasons: rec.reasons },
  };
}
type Facts = ReturnType<typeof buildFacts>;

export function templateExplanation(analysis: Analysis, impacts: Impact[], rec: Recommendation): Explanation {
  const control = analysis.variants.find((v) => v.key === "control")!;
  const best = analysis.variants.find((v) => v.key === (rec.variant ?? analysis.candidate));
  const imp = impacts.find((i) => i.key === best?.key);
  const en: string[] = [];
  const hi: string[] = [];

  if (best && best.inference) {
    en.push(
      `${cap(label(best.key, "en"))} got ${pct(best.rate)} of shoppers to pay upfront, versus ${pct(control.rate)} with ${label("control", "en")} ` +
        `(${pct(best.inference.lift)} more). There is a ${pct(best.inference.chanceToWin)} chance it truly beats the neutral checkout.`,
    );
    hi.push(
      `${label(best.key, "hi")} से ${pct(best.rate)} ग्राहकों ने पहले से भुगतान किया, जबकि ${label("control", "hi")} में ${pct(control.rate)} ने ` +
        `(${pct(best.inference.lift)} ज़्यादा)। इसके सच में बेहतर होने की संभावना ${pct(best.inference.chanceToWin)} है।`,
    );
  }
  if (imp) {
    const gain = imp.netPerMonth >= 0;
    en.push(
      `Counting fewer returns, extra orders and the cost of the offer itself, it would ${gain ? "add" : "cost"} about ${inr(imp.netPerMonth)} a month ` +
        `(chance of profit ${pct(imp.probProfit)}). ` +
        (gain
          ? `It stays profitable while the offer costs under ${inr(imp.breakEvenIncentive)} per UPI order.`
          : `It breaks even only if the offer costs at most ${inr(imp.breakEvenIncentive)} per UPI order.`),
    );
    hi.push(
      `कम रिटर्न, ज़्यादा ऑर्डर और ऑफ़र की अपनी लागत जोड़कर, इससे हर महीने लगभग ${inr(imp.netPerMonth)} का ${gain ? "फ़ायदा" : "नुक़सान"} होगा ` +
        `(मुनाफ़े की संभावना ${pct(imp.probProfit)})। यह तभी फ़ायदेमंद है जब ऑफ़र की लागत हर UPI ऑर्डर पर ${inr(imp.breakEvenIncentive)} से कम हो।`,
    );
  }
  if (rec.action === "ship") {
    en.push(`Recommendation: roll out ${label(rec.variant, "en")} to everyone.`);
    hi.push(`सुझाव: ${label(rec.variant, "hi")} को सभी ग्राहकों के लिए लागू करें।`);
  } else if (rec.action === "keep_running") {
    en.push("Recommendation: keep the experiment running until there is a clear winner.");
    hi.push("सुझाव: साफ़ विजेता मिलने तक प्रयोग चलने दें।");
  } else {
    en.push(
      "Recommendation: don't roll it out to everyone yet. Most of the cost goes to shoppers who would have paid by UPI anyway; " +
        "test the offer only where Cash on Delivery is most common, such as Tier-3 cities.",
    );
    hi.push(
      "सुझाव: अभी इसे सभी ग्राहकों के लिए लागू न करें। ज़्यादातर लागत उन ग्राहकों पर जाती है जो वैसे भी UPI से भुगतान करते; " +
        "ऑफ़र को वहीं आज़माएँ जहाँ कैश ऑन डिलीवरी सबसे ज़्यादा है, जैसे टियर-3 शहर।",
    );
  }
  return { en: en.join(" "), hi: hi.join(" "), source: "template" };
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

const SYSTEM = `You explain A/B test results to a busy e-commerce manager in India.
Use ONLY the facts in the JSON you are given. Do not invent, round differently or add numbers.
Do not change the recommendation. Plain language, no statistics jargon, no markdown.
Return JSON: {"en": "<at most 110 words, English>", "hi": "<the same explanation in natural Hindi, Devanagari script>"}`;

/** Accept Gemini's answer only if it is well-formed and quotes the key result. */
export function validateGemini(raw: string | undefined, facts: Facts): { en: string; hi: string } | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as { en?: unknown; hi?: unknown };
    if (typeof parsed.en !== "string" || typeof parsed.hi !== "string") return null;
    const en = parsed.en.trim();
    const hi = parsed.hi.trim();
    if (en.length < 40 || hi.length < 40 || en.length > 1_500 || hi.length > 1_500) return null;
    if (!/[ऀ-ॿ]/.test(hi)) return null; // must actually be Devanagari
    const keyRates = facts.variants.map((v) => v.paid_upfront_rate);
    if (!keyRates.some((r) => en.includes(r))) return null; // must quote at least one real result
    return { en, hi };
  } catch {
    return null;
  }
}

/** Newest first; the next model is tried when one is busy or unavailable. */
export const DEFAULT_MODELS = [
  "gemini-3.8-flash",
  "gemini-3.7-flash",
  "gemini-3.6-flash",
  "gemini-3.5-flash",
  "gemini-3.5-flash-lite",
  "gemini-3.1-flash-lite",
];

function shortError(err: unknown): string {
  const msg = err instanceof Error ? err.message : String(err);
  const code = /"code":\s*(\d+)/.exec(msg)?.[1];
  const status = /"status":\s*"([A-Z_]+)"/.exec(msg)?.[1];
  return code ? `${code}${status ? " " + status : ""}` : msg.slice(0, 80);
}

export async function explain(
  analysis: Analysis,
  impacts: Impact[],
  rec: Recommendation,
  opts: { apiKey?: string; models: string[]; visitsPerDay: number; timeoutMs?: number; disabledReason?: string },
): Promise<Explanation & { note?: string; model?: string }> {
  const fallback = templateExplanation(analysis, impacts, rec);
  if (!opts.apiKey) return { ...fallback, note: opts.disabledReason ?? "GEMINI_API_KEY not set" };

  const facts = buildFacts(analysis, impacts, rec, opts.visitsPerDay);
  const ai = new GoogleGenAI({ apiKey: opts.apiKey });
  const failures: string[] = [];
  for (const model of opts.models) {
    try {
      const response = await ai.models.generateContent({
        model,
        contents: JSON.stringify(facts),
        config: {
          systemInstruction: SYSTEM,
          responseMimeType: "application/json",
          abortSignal: AbortSignal.timeout(opts.timeoutMs ?? 8_000),
        },
      });
      const ok = validateGemini(response.text, facts);
      if (ok) return { ...ok, source: "gemini", model };
      failures.push(`${model}: answer failed validation`);
    } catch (err) {
      failures.push(`${model}: ${shortError(err)}`);
    }
  }
  return { ...fallback, note: `Gemini unavailable (${failures.join("; ")})` };
}
