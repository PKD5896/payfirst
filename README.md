# PayFirst

**Which checkout nudge gets Indian shoppers to pay by UPI instead of Cash on Delivery — and is it worth the money?**

PayFirst is a small ethnic-wear store that runs one well-designed A/B test with [Flagsmith Experimentation](https://docs.flagsmith.com/experimentation), plus an agent that reads the results, prices them in rupees, explains them in English and Hindi, and only ships the winner through the same flag after a human says so.

Built for the [WeMakeDevs × Flagsmith Experimentation Hackathon](https://www.wemakedevs.org/hackathons/flagsmith), **Track 01: Test Something Real**.

🎬 **Demo video (under 3 min):** [youtu.be/Er4CW0pQ4jw](https://youtu.be/Er4CW0pQ4jw)

---

## The result in 30 seconds

- **Hypothesis:** ₹25 off for paying by UPI raises prepaid orders by at least 15%. **Not supported** (+6.5%, only an 82% chance it beats the control).
- **Winner:** **free delivery on UPI**: 36.1% of shoppers paid upfront vs 30.1% with a neutral checkout (**+20%, 99.6% chance it beats the control**), with no drop in total orders.
- **The catch:** free delivery is also given to shoppers who would have paid by UPI anyway. At a 25% margin it roughly breaks even (−₹10,754/month at 2,000 checkout visits a day; it pays for itself only if waiving delivery costs ≤ ₹39.50, and it costs ₹40). The agent flags this; the merchant decides with their real margin.
- **Shipped:** at a 30% margin (+₹1,40,941/month, 66% chance of profit) the merchant typed `ship`. On 29 Nov 2026 the agent completed the experiment with free delivery rolled out to **100% of shoppers through the same `checkout_nudge` flag**.

> Traffic is simulated, which the hackathon allows. The shopper behaviour is a stated model (see [Honest notes](#honest-notes)), so the numbers show the method working end to end, not a real-world finding.

---

## The problem

Most online orders in India are still Cash on Delivery (COD), and COD orders fail at the door far more often. Each failure is shipped back to the seller (RTO, "return to origin"), who pays for logistics twice.

| | | Source |
|---|---|---|
| Prepaid share of orders (2025) | 41% overall; 46% metro, 40% Tier-2, 34.5% Tier-3 | ClickPost, 635M orders ([Social Samosa, Dec 2025](https://www.socialsamosa.com/report/prepaid-e-commerce-orders-rise-10958917)) |
| Undelivered orders, COD vs prepaid | 22.3% vs 2.7% (FY25) | Meesho prospectus, via [ClickPost](https://www.clickpost.ai/blog/ecommerce-rto-statistics-india) |
| COD RTO rate across sources | 22–38% | Meesho, ClickPost, [Razorpay](https://razorpay.com/blog/cash-on-delivery-and-the-challenges/) |
| Cost of one RTO | ~₹350 on a ₹1,200 order (model estimate) | [ClickPost](https://www.clickpost.ai/blog/ecommerce-rto-statistics-india) |

Brands nudge shoppers towards UPI, but published case studies change several things at once, so nobody knows which single nudge works. A controlled A/B test answers that.

We deliberately **don't test a COD fee**: in October 2025 the Consumer Affairs Minister called extra COD charges a "dark pattern" and the CCPA began investigating ([Inc42](https://inc42.com/buzz/ccpa-probing-ecommerce-platforms-for-cash-on-delivery-dark-patterns/)). Every variant is a reward, never a penalty, and a unit test enforces that COD never costs more than in the control.

---

## The experiment

| | |
|---|---|
| **Flag** | `checkout_nudge` (multivariate) |
| **Variants** | `control` neutral checkout · `upi_discount` ₹25 off on UPI · `free_delivery` free delivery (₹40) on UPI |
| **Split** | 34 / 33 / 33, bucketed by an anonymous shopper ID |
| **Goal metric** | `prepaid_order_completed`: the shopper completed an order paid by UPI (expected to **increase**) |
| **Guardrail** | `checkout_completed`: the shopper placed any order (must **not decrease**) |
| **Hypothesis** | Offering ₹25 off for paying by UPI will raise prepaid orders by at least 15% versus a neutral checkout, without reducing total checkouts. |
| **Exposure** | Recorded only when the checkout renders, the moment the shopper sees their variant (never on prefetch) |

<table>
  <tr>
    <td align="center"><img src="docs/screenshots/checkout-control.png" width="240" alt="Neutral checkout: UPI and COD cost the same"><br><b>control</b><br>UPI and COD cost the same</td>
    <td align="center"><img src="docs/screenshots/checkout-upi-discount.png" width="240" alt="Checkout with ₹25 off on UPI"><br><b>upi_discount</b><br>₹25 off on UPI</td>
    <td align="center"><img src="docs/screenshots/checkout-free-delivery.png" width="240" alt="Checkout with free delivery on UPI"><br><b>free_delivery</b><br>Free delivery on UPI</td>
  </tr>
</table>

No payment method is preselected in any variant: a default would itself be a nudge.

---

## Results

Experiment 536, started 26 Nov 2026, 3,000 simulated shoppers. Figures as computed by Flagsmith.

**Goal: paid upfront by UPI**

| Variant | Shoppers | Paid upfront | Lift vs control (95% interval) | Chance to beat control | Chance to be best of 3* |
|---|---|---|---|---|---|
| Neutral checkout | 1,031 | 30.1% | — | — | 0.2% |
| ₹25 off on UPI | 974 | 32.0% | +6.5% (−7.4% to +20.4%) | 82.1% | 2.8% |
| **Free delivery on UPI** | 995 | **36.1%** | **+20.0% (+5.0% to +34.9%)** | **99.6%** | **97.0%** |

**Guardrail: placed any order**: 69.5% → 71.4% (₹25 off) and 72.8% (free delivery). Neither nudge cost orders.

\* Computed by the agent from the same counts (Bayesian, Monte Carlo); Flagsmith compares each variant with the control only.

### What the agent concluded

```
Safety checks
  ✓ Enough data                smallest group 974 shoppers (need 50)
  ✓ Traffic split is healthy   sample-ratio check p = 0.818
  ✓ Clear winner               free_delivery: 99.6% chance to beat control, 97.0% chance to be best
  ✓ Guardrails hold            no guardrail moved the wrong way for free_delivery

Money, vs the neutral checkout (2,000 checkout visits/day)
  Variant              Net per month   Chance of profit   Break-even cost per UPI order
  ₹25 off on UPI          −₹1,15,024              34.1%   ₹19.02 (costs ₹25)
  free delivery on UPI      −₹10,754              48.0%   ₹39.50 (costs ₹40)

Recommendation
  Free delivery on UPI wins on prepaid orders, but rolling it out to everyone isn't clearly profitable.
  · Most of the cost goes to shoppers who would have paid by UPI anyway.
    Next: test it only where COD is most common (e.g. Tier-3 cities).

आसान हिंदी में (written by gemini-3.5-flash from the numbers above)
  UPI पर फ्री डिलीवरी से सबसे ज्यादा 36.1% ग्राहकों ने एडवांस पेमेंट किया, जो न्यूट्रल चेकआउट से 20.0% ज्यादा है।
  हालांकि, इसे लागू न करने की सलाह है। ...
```

The verdict depends mostly on the merchant's margin, because free delivery also brings extra orders:

| Margin (`--margin`) | Free delivery, net per month | Chance of profit |
|---|---|---|
| 20% | −₹1,62,450 | 22% |
| 25% (default) | −₹10,754 | 48% |
| 30% | +₹1,40,941 | 66% |
| 35% | +₹2,92,637 | 77% |

The agent only recommends a full rollout at ≥ 80% chance of profit. In the demo, the merchant re-runs it with their own margin (30%), accepts the risk and types `ship`.

### Shipped

On 29 Nov 2026 the agent called Flagsmith's complete endpoint with the winner: experiment 536 is **completed** with rollout decision **free_delivery**, and the `checkout_nudge` flag now serves free delivery to 100% of shoppers (`SPLIT; weight=100`). Every new shopper sees free delivery on UPI.

---

## The agent

`npm run agent` turns the experiment into a decision a busy manager can act on.

1. **Reads** the experiment, its variants and results from the Flagsmith Admin API (asking Flagsmith to recompute first).
2. **Analyses** them: rates, Flagsmith's lift and chance-to-beat-control, plus its own chance-to-be-best across all three variants.
3. **Runs safety checks**: enough data, a healthy traffic split (sample-ratio test), a clear winner (≥ 95%), guardrails held. It never offers to ship anything that fails a check.
4. **Prices it in rupees**: fewer returns + margin on extra orders − the cost of the offer itself, with a chance of profit and a break-even cost. Assumptions are sourced and overridable (`--margin`, `--visits-per-day`, `--rto-cod`, `--rto-cost`).
5. **Recommends** ship / keep running / don't ship. Deterministic code makes this decision.
6. **Explains** it in English and Hindi with the Gemini free tier. Gemini only gets the computed numbers, is told not to invent any, and its answer is rejected unless it is valid Devanagari Hindi that quotes real results. If a model is busy it tries the next (`gemini-3.8-flash` → `3.7-flash` → `3.6-flash` → `3.5-flash` → `3.5-flash-lite` → `3.1-flash-lite`), then falls back to built-in templates.
7. **Waits for a human.** Nothing changes until a person types `ship` (roll the winner out to 100% and end the experiment) or `control`. `--dry-run` shows the exact API call instead.

---

## How Flagsmith is used

Flagsmith decides what every shopper sees, records what they did, computes the results, and ships the decision.

| Flagsmith feature | Where | What it does |
|---|---|---|
| Multivariate flag with keyed variants | [`scripts/setup-experiment.ts`](scripts/setup-experiment.ts) | `checkout_nudge` with `upi_discount` and `free_delivery`; versions live behind the flag |
| Experiment metrics (occurrence) | `setup-experiment.ts` | Goal `prepaid_order_completed`, guardrail `checkout_completed` |
| Experiment with hypothesis and rollout | `setup-experiment.ts`, [`scripts/experiment.ts`](scripts/experiment.ts) | 34/33/33 split; `npm run experiment -- start` |
| Node SDK, local evaluation | [`src/lib/flagsmith.ts`](src/lib/flagsmith.ts) | Variants evaluated in-process from the cached environment (server-side key): no API call per page view |
| `getExperimentFlag` → exposure event | [`src/app/checkout/page.tsx`](src/app/checkout/page.tsx) | Exposure recorded exactly where the shopper sees the variant |
| `trackEvent` → conversion events | `src/lib/flagsmith.ts`, [`src/app/api/orders/route.ts`](src/app/api/orders/route.ts) | Server-side, after the order is priced and saved |
| Managed warehouse + Bayesian results | Flagsmith | Stores events, computes lift, intervals, chance to win |
| Results API | [`scripts/agent/flagsmith-data.ts`](scripts/agent/flagsmith-data.ts) | The agent refreshes and reads results |
| Complete with rollout decision | `scripts/agent/flagsmith-data.ts` | Ships the winner to 100% **through the same flag** |

Prices are always computed on the server from the shopper's variant, so the price shown at checkout and the price charged always match (verified for every variant in the end-to-end tests).

```mermaid
flowchart LR
  S[Shopper] -->|opens checkout| C[Checkout page]
  C -->|getExperimentFlag<br/>local evaluation| F[(Flagsmith SDK)]
  F -->|variant| C
  F -.->|$flag_exposure| E[Flagsmith events API]
  S -->|UPI or COD| O[POST /api/orders]
  O -->|same variant,<br/>server-side price| F
  O -.->|checkout_completed<br/>prepaid_order_completed| E
  E --> W[(Warehouse)] --> R[Experiment results]
  R -->|Admin API| A[Agent]
  A -->|explain| G[Gemini]
  A -->|human types ship| X[Complete experiment:<br/>winner at 100%]
```

---

## Run it yourself

**You need:** Node.js 24 (tested) and npm, a free [Flagsmith](https://dub.sh/flagsmith) account, and optionally a free [Gemini API key](https://aistudio.google.com).

1. **Install**
   ```bash
   git clone https://github.com/PKD5896/payfirst.git
   cd payfirst
   npm install
   cp .env.example .env.local
   ```
2. **Flagsmith setup**: create a project, then in its **Development** environment:
   - *Environment Settings → Warehouse*: select **Flagsmith** and click **Enable**.
   - *SDK Keys*: copy the client-side key into `FLAGSMITH_ENVIRONMENT_KEY` and create a server-side key for `FLAGSMITH_SERVER_KEY`.
   - *Organisation Settings → API Keys*: create a key for `FLAGSMITH_ADMIN_API_KEY`.
   - Optional: put your Gemini key in `GEMINI_API_KEY`.
3. **Check the connection and create the experiment**
   ```bash
   npm run check:flagsmith      # verifies the server key and sends one event
   npm run setup:experiment     # flag, variants, metrics, experiment (safe to re-run)
   ```
   Put the printed experiment ID in `FLAGSMITH_EXPERIMENT_ID`.
4. **Run the store**
   ```bash
   npm run build && npm start   # http://localhost:3000
   ```
   Add `?debug=1` to a checkout URL to see your variant and a "new shopper" link.
5. **Start the experiment and send traffic**
   ```bash
   npm run experiment -- start
   npm run simulate -- --shoppers 3000          # add --dry-run to keep events local
   ```
6. **Ask the agent**
   ```bash
   npm run agent -- --dry-run                   # analyse, explain, show what shipping would do
   npm run agent -- --margin 0.30               # your own business numbers; type "ship" to roll out
   ```

---

## Testing and reliability

| | |
|---|---|
| Unit tests (Vitest) | 116: pricing, variant logic, order API, proxy, Flagsmith wrapper, statistics, shopper model, agent analysis, money model, decisions, Gemini validation and fallbacks: `npm test` |
| End-to-end (Playwright) | 37 journeys on desktop Chrome and Pixel 7, every variant × UPI/COD, asserting the exact events each shopper sent (to a local sink, never the real experiment): `npm run test:e2e` |
| Load and failure tests | `npm run loadtest`: 30,000 orders with 0 errors and 0 lost events; when Flagsmith hangs or refuses connections, orders still go through in ~100 ms (p50) and shoppers get the control checkout. Details in [docs/PERFORMANCE.md](docs/PERFORMANCE.md) |

Checkout never depends on Flagsmith being up: flag checks have a 500 ms budget and a circuit breaker, the environment loads at server start, and events are buffered and retried.

---

## Honest notes

- **Traffic is simulated.** [`scripts/lib/shopper-model.ts`](scripts/lib/shopper-model.ts) states every assumption. Baseline UPI shares by city tier come from ClickPost's 2025 data. The variant effects (₹25 off: +6 points, free delivery: +9 points, slightly less abandonment) are plausible assumptions, not measurements. Free delivery is assumed stronger because shoppers tend to over-respond to "free". The simulator sends shoppers through the real app, and Flagsmith's counts match its own tallies exactly.
- **Payments are mocked.** The UPI sheet is a demo, and orders live in memory.
- **Business numbers:** RTO rates and cost are sourced (above); margin and traffic volume are illustrative and meant to be overridden.

---

## Why this fits Track 01

| Track 01 asks for | PayFirst |
|---|---|
| One experiment done well beats many features | One experiment, three variants, a goal and a guardrail |
| A clear hypothesis to test | Written into the experiment in Flagsmith, and it turned out wrong |
| Versions behind a flag | `checkout_nudge` multivariate flag with keyed variants |
| A metric from real events | Events fire server-side when an order is actually placed, not on clicks |
| Results you can explain | The agent explains them in English and Hindi, in rupees, with its safety checks shown |

---

## Project structure

```
src/app/                 store · checkout (variant + mock UPI) · order/[id] · api/orders · reset-shopper
src/lib/                 flagsmith.ts (SDK, resilience) · nudges.ts (variant → offer, pricing) · orders.ts
src/proxy.ts             anonymous shopper ID (Next.js 16 proxy)
src/instrumentation.ts   loads the Flagsmith environment at server start
scripts/setup-experiment.ts   creates the flag, metrics and experiment
scripts/simulate.ts      simulated shoppers through the real app
scripts/agent/           the agent: analysis, money, decision, explanations, Flagsmith data
scripts/load-test.ts     load and outage scenarios
e2e/                     Playwright tests
docs/                    DESIGN.md · PERFORMANCE.md · screenshots
```

Stack: Next.js 16, TypeScript, Tailwind CSS 4, `@flagsmith/nodejs`, `@google/genai`, Vitest, Playwright.

---

## Sources

- ClickPost data on 635M orders, prepaid share by city tier, via [Social Samosa (Dec 2025)](https://www.socialsamosa.com/report/prepaid-e-commerce-orders-rise-10958917)
- RTO rates (Meesho FY25 prospectus) and RTO cost model: [ClickPost, RTO statistics India](https://www.clickpost.ai/blog/ecommerce-rto-statistics-india)
- COD challenges: [Razorpay](https://razorpay.com/blog/cash-on-delivery-and-the-challenges/)
- CCPA on COD fees as a dark pattern: [Inc42 (Oct 2025)](https://inc42.com/buzz/ccpa-probing-ecommerce-platforms-for-cash-on-delivery-dark-patterns/)
- [Flagsmith Experimentation docs](https://docs.flagsmith.com/experimentation)

## License

[MIT](LICENSE)
