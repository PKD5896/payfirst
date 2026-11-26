import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Analysis } from "./analysis";
import type { Recommendation } from "./decision";
import type { Impact } from "./impact";

const generateContent = vi.fn();
vi.mock("@google/genai", () => ({
  GoogleGenAI: class {
    models = { generateContent };
  },
}));

const { buildFacts, explain, templateExplanation, validateGemini } = await import("./explain");

const analysis: Analysis = {
  variants: [
    { key: "control", n: 1031, conversions: 310, rate: 310 / 1031, inference: null, probBest: 0.002 },
    { key: "upi_discount", n: 974, conversions: 312, rate: 312 / 974, inference: { lift: 0.065, ciLow: -0.074, ciHigh: 0.204, chanceToWin: 0.821 }, probBest: 0.028 },
    { key: "free_delivery", n: 995, conversions: 359, rate: 359 / 995, inference: { lift: 0.2, ciLow: 0.05, ciHigh: 0.349, chanceToWin: 0.996 }, probBest: 0.97 },
  ],
  guardrails: [],
  srmPValue: 0.82,
  candidate: "free_delivery",
  checks: [{ name: "Clear winner", ok: true, detail: "" }],
  winner: "free_delivery",
};
const impacts: Impact[] = [
  { key: "free_delivery", netPerMonth: -10754, probProfit: 0.48, incentive: 40, breakEvenIncentive: 39.5, components: { rtoSaved: 0, marginGained: 0, incentiveCost: 0 } },
];
const rec: Recommendation = { action: "dont_ship", variant: "free_delivery", headline: "h", reasons: ["r"] };
const facts = buildFacts(analysis, impacts, rec, 2000);

const goodAnswer = JSON.stringify({
  en: "Free delivery on UPI got 36.1% of shoppers to pay upfront versus 30.1%, but it is not clearly profitable yet.",
  hi: "UPI पर मुफ़्त डिलीवरी से 36.1% ग्राहकों ने पहले से भुगतान किया, लेकिन अभी यह साफ़ तौर पर फ़ायदेमंद नहीं है।",
});

describe("templateExplanation", () => {
  it("states the result, the money and the recommendation in both languages", () => {
    const t = templateExplanation(analysis, impacts, rec);
    expect(t.en).toContain("36.1%");
    expect(t.en).toContain("₹10,754");
    expect(t.en).toContain("₹39.50");
    expect(t.en).toMatch(/don't roll it out/);
    expect(t.hi).toContain("36.1%");
    expect(t.hi).toMatch(/[ऀ-ॿ]/);
    expect(t.hi).toContain("लागू न करें");
  });

  it("recommends shipping when the decision is to ship", () => {
    const t = templateExplanation(analysis, impacts, { ...rec, action: "ship" });
    expect(t.en).toMatch(/roll out free delivery on UPI to everyone/);
    expect(t.hi).toContain("सभी ग्राहकों के लिए लागू करें");
  });
});

describe("validateGemini", () => {
  it("accepts a well-formed answer that quotes a real result", () => {
    expect(validateGemini(goodAnswer, facts)).not.toBeNull();
  });

  it.each([
    ["not JSON", "Sure! Here is your summary"],
    ["missing Hindi", JSON.stringify({ en: "Free delivery got 36.1% of shoppers to pay upfront, a big lift over control." })],
    ["Hindi not in Devanagari", JSON.stringify({ en: "Free delivery got 36.1% of shoppers to pay upfront, a big lift.", hi: "UPI par muft delivery se 36.1% graahakon ne bhugtaan kiya." })],
    ["invented numbers only", JSON.stringify({ en: "Free delivery got 52% of shoppers to pay upfront, a huge lift over control.", hi: "UPI पर मुफ़्त डिलीवरी से 52% ग्राहकों ने पहले से भुगतान किया, बहुत बढ़िया।" })],
    ["empty", undefined],
  ])("rejects %s", (_label, raw) => {
    expect(validateGemini(raw, facts)).toBeNull();
  });
});

describe("explain", () => {
  beforeEach(() => generateContent.mockReset());

  it("uses templates without a key", async () => {
    const r = await explain(analysis, impacts, rec, { models: ["m1"], visitsPerDay: 2000 });
    expect(r.source).toBe("template");
    expect(generateContent).not.toHaveBeenCalled();
  });

  it("sends only the computed facts, with instructions not to invent numbers", async () => {
    generateContent.mockResolvedValue({ text: goodAnswer });
    const r = await explain(analysis, impacts, rec, { apiKey: "k", models: ["m1"], visitsPerDay: 2000 });
    expect(r).toMatchObject({ source: "gemini", model: "m1" });
    const call = generateContent.mock.calls[0][0];
    expect(JSON.parse(call.contents)).toEqual(facts);
    expect(call.config.systemInstruction).toMatch(/ONLY the facts/);
  });

  it("falls through busy models in order, then succeeds", async () => {
    generateContent
      .mockRejectedValueOnce(new Error('{"error":{"code":503,"status":"UNAVAILABLE"}}'))
      .mockResolvedValueOnce({ text: goodAnswer });
    const r = await explain(analysis, impacts, rec, { apiKey: "k", models: ["busy", "ok"], visitsPerDay: 2000 });
    expect(r).toMatchObject({ source: "gemini", model: "ok" });
    expect(generateContent.mock.calls.map((c) => c[0].model)).toEqual(["busy", "ok"]);
  });

  it("falls back to templates when every model fails or answers badly", async () => {
    generateContent.mockRejectedValueOnce(new Error('{"error":{"code":429,"status":"RESOURCE_EXHAUSTED"}}')).mockResolvedValueOnce({ text: "nope" });
    const r = await explain(analysis, impacts, rec, { apiKey: "k", models: ["a", "b"], visitsPerDay: 2000 });
    expect(r.source).toBe("template");
    expect(r.note).toContain("a: 429 RESOURCE_EXHAUSTED");
    expect(r.note).toContain("b: answer failed validation");
  });
});
