# Trimodal Training Model

How Trimodal turns logged workouts into guidance. This is the "brain" of the
app — read it before changing anything in `lib/core/load/`. The frozen numeric
conventions live in `LoadConstants`; this document explains *why* and *what the
user sees*.

## Philosophy

1. **A status label, not a score.** We never collapse training state into a
   single 0–100 number — that hides the most important distinction and misleads.
   Instead we classify into a small set of named states (à la Garmin Training
   Status). The label is the headline; gauges and charts are the evidence.
2. **Two axes, not one.** Training state is fundamentally *Fitness* (how much
   work you can absorb) × *Form/Freshness* (how recovered you are now). The same
   "tired" can be productive (building) or dangerous (breaking down); a scalar
   can't tell them apart.
3. **Per-discipline *and* systemic.** Load is partly discipline-specific
   (swim shoulders, run impact) and partly systemic (one cardiovascular system —
   a hard bike taxes your run). We show both: per-discipline trajectory/balance,
   and one whole-athlete readiness for "train hard today?".
4. **Guidance, not a verdict.** Status is gated until there's enough data, framed
   as personal guidance, and always drillable to its inputs. We detect
   *overreaching risk*, we do not diagnose clinical overtraining syndrome.
5. **Honest about sRPE.** Session-RPE measures *load and fatigue* well. It does
   **not** measure *fitness or performance*. "Improving" is therefore *inferred*
   from rising fitness load + adequate recovery — a proxy, clearly labeled, until
   the power/pace/HR (TSS) layer and performance tests are added.

## The two axes → quadrants

|                | Fresh (rested)        | Fatigued                       |
|----------------|-----------------------|--------------------------------|
| **High fitness** | Peaked / race-ready  | Productive overload (good)     |
| **Low fitness**  | Detrained / undertrained | Overreached or unwell (bad) |

The status classifier is just a principled mapping of (fitness trend, load
balance, freshness, wellness) onto named states.

## Metrics (recap; frozen in `LoadConstants`)

- `sRPE = duration(min) × RPE(1–10)` per session.
- **Fitness (CTL)** — EWMA of daily load, `1/42`. **Fatigue (ATL)** — EWMA `1/7`.
- **Form (TSB)** — `CTL_yesterday − ATL_yesterday`. Positive = fresh.
- **ACWR** — `mean(acute 7d) / mean(chronic 28d)`. Rest days zero-filled.
  **Descriptive only.** The literature calls for this metric's dismissal as an
  injury-risk tool — it is mathematically coupled (the acute window sits inside
  the chronic one) and a randomly generated chronic value predicts injury about
  as well as the real one. Trimodal shows it as "this week against your recent
  normal" and must never present it as risk. See `INTERFERENCE_MODEL.md` §6.1.
- Computed **per discipline** (one series per sport) **and systemically**
  (all sessions). Derived, never persisted as source of truth.

## Per-discipline status

Inputs for discipline *d*: `CTL_d` now vs ~28 days ago (trend), and `ACWR_d`.

| Status | Meaning to the user | Rule of thumb |
|---|---|---|
| **No data** | "Keep logging" | < ~14 days of history for *d* |
| **Detraining** | Losing fitness in this sport | CTL_d falling > ~3% / month, or ACWR_d < 0.8 |
| **Maintaining** | Holding steady | CTL_d flat (±3%), ACWR_d in 0.8–1.3 |
| **Productive** | Building (inferred "improving") | CTL_d rising > ~3% / month, ACWR_d ≤ 1.5 |
| **Overreaching** | Ramping too fast here — ease off | CTL_d rising but ACWR_d > 1.5 |

A separate **balance** signal flags neglect across disciplines (e.g. "upper-body
work is < X% of your load / not trained in N days") — for a hybrid athlete this
is the "you've quietly stopped lifting during the marathon block" catch that no
single-modality tool surfaces.

## Systemic readiness ("train hard today?")

Inputs: systemic **TSB**, systemic **ACWR**, **wellness** score (daily check-in),
and **monotony/strain** (Foster).

| Status | Meaning | Rule of thumb |
|---|---|---|
| **No data** | "Keep logging" | insufficient history |
| **Strained** | Back off / recover | Form in high-risk band, OR poor wellness, OR high monotony/strain, OR ACWR > 1.5 |
| **Productive** | Train as planned — this load is building you | Form in optimal band, wellness ok |
| **Maintaining** | Neutral | Form grey zone |
| **Peaked / Fresh** | Rested — race or quality day | Form positive (taper) |

Wellness is the cheapest, biggest accuracy upgrade available without a device —
it is **early roadmap, not "later."**

## The two gauges (drill-in evidence behind the label)

A gauge is a radial dial with colored zones, a needle, and the raw number in the
center. Two of them:

### Form gauge — "how fresh am I?" (number = Form balance, TSB ÷ CTL)
Form is judged **relative to Fitness** — TSB as a fraction of CTL ("Form
balance") — so the bands are *scale-invariant*: they classify the same whether
your weekly load is small or large. (Earlier raw-TSB cutoffs were TrainingPeaks
**TSS**-scale and mis-fired on the ~5× larger **sRPE** scale, pinning normal
training permanently in the bottom band. The thresholds below are the
frozen-but-tunable ratios in `LoadConstants`.)

The bottom band is **displayed** as "Deep fatigue". It is deliberately not
called a risk: the framing disclaimer on every fatigue surface says the model
is not a diagnosis or a performance prediction, and a red "High risk" under a
number contradicted it.

| Form balance (TSB ÷ CTL) | Zone | Color |
|---|---|---|
| `< -30%` | **Deep fatigue** (shown); `FormZone.highRisk` in code | red |
| `-30% … -10%` | **Optimal training (build here)** | green |
| `-10% … +5%` | Grey / neutral | grey |
| `+5% … +25%` | Fresh / race-ready | green |
| `> +25%` | Over-tapered / transition | amber |

Counterintuitive but important: **negative is where you live while building.**
This is exactly why a 0–100 score fails — it would paint productive training as
a low score.

### Ramp gauge — "am I loading safely?" (number = ACWR)
| ACWR band | Zone | Color |
|---|---|---|
| `< 0.8` | Detraining / undertrained | amber |
| `0.8 … 1.3` | **Sweet spot** | green |
| `1.3 … 1.5` | Pushing it | amber |
| `> 1.5` | Spike / injury risk | red |

If only one number is ever shown, show **TSB** — it's the most
decision-relevant ("hard day or easy day?"). ACWR is the safety check beside it.

## Wellness check-in (early roadmap)

A ~10-second daily entry that powers systemic readiness.

- Fields: sleep quality, soreness, mood, energy, motivation (each 1–5);
  optional resting HR, optional HRV; optional note.
- Model sketch: `WellnessEntry(uid, date, sleep, soreness, mood, energy,
  motivation, restingHr?, hrv?, note?, source, updatedAt, syncState)` — same
  offline-first contract as `Session` (`syncState` is a legacy, unread column).
- A wellness score normalizes these to 0–1 and feeds the systemic classifier and
  the "Strained" trigger. Later, device wellness (Garmin/Apple Health HRV, sleep,
  resting HR) can **auto-fill** the check-in.

## Honest caveats (state these in-product where relevant)

- **ACWR is contested.** Since ~2019 the acute:chronic ratio has been
  criticized for mathematical coupling and weak predictive validity. Treat it as
  **one input, down-weighted**, never the whole story; prefer it as a "are you
  spiking?" guardrail, not an injury oracle. (An EWMA / uncoupled 7:21 variant is
  a future refinement.)
- **sRPE ≠ performance.** Consistent load (rising CTL) does not prove you got
  faster. Label "improving" as inferred until performance data exists.
- **Data gating.** Don't show Fitness/Form until ~14 days, ACWR until ~28 days.
- **Not medical.** "Strained" ≠ a diagnosis.

## Device data strategy (how Garmin/etc. gets in)

There is no instant "connect Garmin" button — Garmin's direct APIs (Health API
for HRV/sleep/Body Battery; Activity API for workouts) are partner-gated. So we
get device data through intermediaries, in this order:

1. **Apple HealthKit (start here, iOS).** Garmin Connect writes workouts to
   Apple Health. Read on-device via the Flutter `health` package — no backend,
   no API approval, user's own data (no third-party API terms). Gets HR-based
   load; not clean power/laps.
2. **Strava OAuth (broad coverage).** Garmin auto-syncs to Strava; one
   integration captures most devices. Needs a small backend (a cloud
   function of some kind) for the client secret + token refresh + activity webhooks.
   **Caveat:** Strava tightened its API terms in 2024 around analytics/displaying
   third-party data — review current terms before committing.
3. **Garmin Health API (later / premium).** Only when we want HRV/sleep/Body
   Battery to auto-fill the wellness check-in — the readiness data Strava lacks.
   Requires partner approval.

**Why this needs no rework:** every `Session` already carries a `source`
(`manual/strava/garmin/healthkit`) and `externalId`, and load source is pluggable
behind one seam. An importer just writes `Session`s with `source` + `externalId`,
computing TSS instead of sRPE once thresholds exist. Dedup keys on
`source + externalId + time overlap`. The CTL/ATL/TSB/ACWR pipeline is untouched.

## Build implications (roadmap deltas vs the original plan)

- **Add now (pure, tested):** per-discipline + systemic series; Form/ACWR zone
  classifiers; per-discipline + systemic status classifiers. (`lib/core/load/`.)
- **Promote to early:** the daily wellness check-in (screen + `WellnessEntry`
  table) — it makes the systemic status trustworthy.
- **Dashboard (S14):** lead with the systemic readiness label + the two gauges;
  show a per-discipline status chip row.
- **Integrations (S28):** reorder to HealthKit → Strava → Garmin Health; the
  first import target is HealthKit on iOS, not a generic "connect services."
