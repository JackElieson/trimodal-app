# Trimodal Interference Model

How Trimodal turns one log of strength **and** cardio into *interference-aware*
guidance — the answer to *"why is my run trashed the day after squats?"* This is
the second half of the app's brain; read it alongside `docs/TRAINING_MODEL.md`
before changing anything in `lib/core/load/`. The frozen numeric conventions live
in `LoadConstants` and `lib/core/load/modality_regions.dart`; this document
explains *why*, *what the user sees*, and *how confident we are in each number*.

> **Status:** v1 ships the **3-region** model below as the foundation. A fuller
> model (a musculoskeletal/cardiovascular ATL split, finer regions) is a planned
> later milestone — so the engine treats the region set and decay rates as
> **versioned model config**, never hard-coded to three. See §7.

## 1. Why regions

`docs/TRAINING_MODEL.md` decomposes load **per discipline** (swim shoulders, run
impact) and **systemically** (one cardiovascular engine). That answers "how is my
running trending?" It does **not** answer the hybrid athlete's real question,
because *disciplines aren't the unit fatigue lives in* — **anatomy is**. A run and
a squat both hammer the **same legs**; a bench press and a row both tax the **same
push/pull musculature**; everything hard taxes the **same aerobic + central
engine**. So we decompose every session into **load regions** — thirteen body
parts plus one systemic bucket:

- **Legs** — quads, hamstrings, glutes, calves. Slowest to recover; driven by
  eccentric load and ground impact. *(The squat-then-run interference lives here.)*
- **Torso** — lower back, chest, shoulders, lats, upper back, core.
- **Arms** — biceps, triceps, forearms. Least mass, fastest to clear.
- **Systemic / cardiovascular** — the aerobic engine, CNS, metabolic/glycogen
  state. Not a body part, and never drawn as one.

This replaced an original three-region split (lower / upper / systemic) in
`cf9d283`. Three was too coarse to act on: "upper body is cooked" does not say
whether it was chest or back, and those recover independently and are trained on
different days.

`forearms` was added later (2026-08-26) on the same evidence that kept
`lowerBack`: no library exercise had it as a primary mover, but grip is a heavy
secondary across every deadlift, row, pull-up, shrug and carry — and it is
usually what ends the set. It is the one region that is **barely an interference
site**: only the rowing erg loads grip, so it never collides with running or
riding. It earns its place by being the first thing to fail on a heavy pull
rather than by colliding with cardio.

Three candidate regions were folded in on the evidence that nothing would ever
feed them: **adductors** → glutes, **traps** → upper back, **rear delts** →
shoulders. Each had one or two lifts and no cardio source, so each would have
cost a colour, an ATL window, a body-map shape and four guidance sentences to sit
permanently at "no data". **Shins** and **hip flexors** were considered and
dropped for the same reason.

Each region carries its **own** CTL/ATL/TSB series. Readiness is then a per-region
question — *"legs are cooked, run easy; bench is fresh"* — which no lifting-only or
cardio-only tracker can answer.

## 2. The currency is still sRPE

Nothing about the load currency changes: `sRPE = duration(min) × RPE(1–10)`,
computed exactly as in `docs/TRAINING_MODEL.md`. The interference model only
changes **where that load is deposited**: instead of one bucket, each session's
sRPE is split across the regions by a **region profile** (§3). All existing
EWMA conventions (CTL `1/42`, TSB from yesterday's CTL/ATL, zero-filled rest days,
7:28 ACWR) apply **per region**, unchanged — the region series reuse the exact
same `LoadMath` kernel.

## 3. Modality → region profiles (the cost table)

A **region profile** says how one unit of sRPE in a given **modality** deposits
into each region. They are **multipliers, not weights** — they need *not* sum to 1.
A back squat costs more total recovery than its bookkeeping sRPE implies (high
eccentric tension across a large muscle mass), so its multipliers sum to >1. This
is deliberate: we model *recovery cost*, not an accounting identity.

Profiles are **sparse**: a modality declares only the regions it actually
touches. Running deposits into quads, hamstrings, glutes, calves and systemic and
nothing else — writing a zero for the other eight would be inventing coefficients
rather than recording them.

**Cardio** routes through this table. **Strength does not**, since `cf9d283`: once
an exercise carries its own body-part tag, sending "a quads set" through a coarse
`lowerStrength` modality throws away the very information just gained. A
full-fidelity strength session decomposes per set via `strengthCostByRegion`,
keyed by the exercise's own region; the modality rows survive only as the
fallback for a quick-logged session with nothing but a focus tag.

The live table is `ModalityRegions.costTable` in
`lib/core/load/modality_regions.dart` — read it there rather than mirroring
thirteen columns here, where it would go stale. The claim that matters, and the
single most sellable insight in the app, is unchanged: **biking-after-legs ≠
running-after-legs**, because run deposits far more into the leg regions than
bike does at equal sRPE.

**Secondary deposits.** Almost nothing has the erectors as its *primary* mover,
so `lowerBack` tagged single-region would have sat near-empty while an athlete
deadlifted three times a week — worse than not having the region. The same is
true of grip. Sixteen lifts in the deadlift, row, pull-up and carry family
therefore carry slug-keyed multi-region overrides in `exerciseRegionOverrides`,
which replace their region's generic profile: a sumo deadlift and a conventional
one are both "hamstrings" and do not land the same.

> **This table shipped dead.** It was written in `cf9d283` and nothing read it
> until 2026-08-26 — the per-set decomposition only ever saw an exercise's
> single `Region` tag, never its identity. Lower back was quietly getting only
> what the generic hamstrings profile gave it (CTL 28 on the demo seed, against
> 50 once wired). If you add rows here, check `decomposeStrengthSets` is still
> being passed `profileOverride`; without it they are decorative.

This is also the mechanism the 18 compound lifts will eventually use.

This table is **the single most sellable insight in the app**: it is *why
biking-after-legs ≠ running-after-legs* (bike lower 0.6 vs run lower 1.8). The
numbers are first-pass estimates from biomechanics/EMG intuition — **principled,
not precise**. They are tunable, and the long-term aim is to personalize them from
each athlete's outcome data. They live in code in
`ModalityRegions.profileFor` and are frozen + versioned like every other load
constant (changing them retroactively shifts historical region curves).

### How a session picks its modality

- **Cardio** (`Sport.run/bike/swim/...`): the sport maps directly to a modality
  via `ModalityRegions.forSport`. `Sport.other` falls back to **quick-log**.
- **Full-fidelity strength** (set-by-set): decompose **per set**, not per
  session. Each set resolves to a cost profile — a named override for the lift
  (`exerciseRegionOverrides`: a back squat is quads 1.4, glutes 0.5, lower back
  0.4, …) or else its exercise's region tag through `strengthProfileFor`, which
  takes the leaner isolation row for an isolation lift. Sets have no duration
  of their own, so the session's sRPE stays the load currency and is **split
  across its sets by an effort proxy**: volume-load (reps × weight), with a
  bodyweight set scored at bodyweight × the lift's fraction plus whatever was
  added (a plate on the dip belt), an assisted set at bodyweight minus the
  help (floored), a machine kilogram scaled by its load equivalence (§8.1), a
  warm-up weighted 0.3, a rep cap on unweighted work, and a small nudge from
  the set's own RPE. Each set's share goes through its profile and the session's
  region load is the sum, normalised so it never exceeds the session
  (`ModalityRegions.decomposeStrengthSets`). This is *where the work landed*,
  not a claim about absolute per-set load — and since 2026-09 it feeds the
  **systemic** series, the per-session LOAD BY REGION card and each region's
  CTL, **never a muscle's colour**. A muscle is coloured by its dose in hard
  sets (§5.1), which does not need the session's minutes at all.
- **Quick-logged strength** (no set list to read): a **focus tag**
  (lower / upper / full) picks the same three strength modalities.

> **`full-body strength` is a v1 stand-in (confidence: low).** The plan's
> first-pass cost table named eight modalities; the systemic-tagged strength case
> (cleans, carries, conditioning lifts) reuses the quick-log default profile for
> now. It is a *named, independently-tunable* modality precisely so a future
> revision can give it its own numbers without touching the others.

## 4. Per-region EWMA conventions (frozen)

CTL philosophy is unchanged — **`1/42` for every region**. The **key addition** is
that **fatigue (ATL) decays at a different rate per region**, because different
tissues recover at different speeds:

Grouped **by tissue behaviour, not per muscle**. The ordinal claim (large
eccentric-loaded muscle clears slower than small isolation muscle) is defensible;
thirteen distinct day-counts would be thirteen numbers with one paper between
them.

| Group | Regions | ATL window | α | Why |
|---|---|---:|---:|---|
| Lower body | quads, hamstrings, glutes, calves, lower back | **10 days** | 1/10 | eccentric + impact damage lingers longest |
| Large upper | chest, shoulders, lats, upper back, core | **8 days** | 1/8 | recovers faster than lower |
| Small isolation | biceps, triceps, forearms | **6 days** | 1/6 | less mass, less damage, faster to clear |
| Systemic / CV | systemic | **4 days** | 1/4 | aerobic/metabolic fatigue clears fastest |

These freeze in `LoadConstants` (`lowerBodyAtlDays` / `upperBodyAtlDays` /
`smallMuscleAtlDays` / `systemicAtlDays`); `ModalityRegions.atlAlphaFor` maps a
`Region` to its α. TSB and
ACWR use the existing formulas **per region**. ACWR's *primary safety signal* stays
**systemic** — per-region ACWR is noisier and is shown as context, not a verdict.

> **ACWR carries a published call for its own dismissal (reviewed 2026-08-28).**
> Impellizzeri et al. (2020): *"there is no evidence supporting the use of ACWR
> in training-load-management systems."* Lolli et al. (2017) showed the ratio is
> mathematically coupled — the acute window is contained in the chronic one —
> producing spurious correlation. Most damaging: an ACWR built from **randomly
> generated** chronic values was associated with injury about as strongly as the
> real one, prompting *"time to dismiss ACWR and its components."*
>
> The app already refuses the claim the criticism is aimed at: `rampBandFor`
> says "Easing off" and "Spiking", never a risk or an injury probability, and
> `LoadConstants.acwrHighRisk` is a band edge rather than a prediction. Read as
> *"this week against your recent normal"* — a description of the ratio's own
> arithmetic — it survives. Read as a safety signal it does not, and the phrase
> "primary safety signal" above is retired. **No surface may present ACWR as
> injury risk.** Whether it earns its place on screen at all is an open product
> question, not a settled one.

> **Note — two systemic series coexist by design.** The legacy whole-athlete
> series in `docs/TRAINING_MODEL.md` keeps its ATL `1/7` (it answers "train hard
> today?" across *all* load). The interference model's **systemic region** uses
> ATL `1/4` and counts only the *systemic share* of each session. They are
> different questions; both are valid; neither is retconned.

**Confidence in the decay rates: medium for lower/systemic, low for the exact
upper and small-muscle figures.** The *ordering* (lower slowest → systemic fastest) is well
supported; the exact day counts are estimates to be tuned in beta.

## 5. From load to guidance: the interference rules

The point of the region series is **readiness**, surfaced as words, never
percentages.

### 5.1 Per-region fatigue: dose for muscles, ratio for systemic

Muscles and the engine are judged differently, because they are different
things. A **muscle** is coloured by the **dose** it was actually given, in the
unit lifters count in. The **systemic** bar keeps the whole-athlete **ratio**
model. Both land on the same four bands, and the same ramp:

| Band | Colour | What the user sees |
|---|---|---|
| **High** | red | "quads are carrying well above their usual. A hard run will feel worse than the pace says." |
| **Medium** | orange | "quads are carrying more than usual. Expect squats or a hard run to feel heavier than normal." |
| **Light** | yellow | "quads are carrying about their usual." |
| **Fresh** | green | "quads are clear." |

**The words describe a state and its consequence, never an instruction.** The
copy used to read "cooked — easy or recovery only". Four reasons that was
wrong, and the rule that replaced it:

- **The data cannot tell the two cases apart.** A high band is as often a
  session that went exactly to plan as it is a hole being dug. Calling a
  planned heavy squat day a mistake is wrong most of the times it fires.
- **Fatigue is how training works.** Putting the worst colour on the screen
  precisely when overload has happened discourages the mechanism that produces
  the result.
- **The model has no standing to prescribe.** It knows how much work landed
  here and how long ago. It does not know the plan, the race, or whether today
  was meant to be hard.
- **A state can be checked; a verdict cannot.** "Carrying about two sessions'
  worth" can be held against how the legs actually feel, and the model learns
  from the mismatch. "You need recovery", told to an athlete who feels fine, is
  simply wrong with nothing to reconcile. Verdicts also get gamed: people learn
  to avoid the colour, or stop logging the session that would cause it.

"Needs recovery" still belongs in the app. It belongs at the whole-athlete
level — Form, ramp, the wellness check-in — where the question really is about
the person rather than about one muscle.

> **This replaced a four-rung readiness ladder (Recover / Caution→Light /
> Normal / Primed) on 2026-08-26.** That set mixed an instruction, an
> intensity and two states, and painted them red/amber/**blue**/green — a ramp
> nobody can order without a key. The words are now four points on one scale
> and the colours run green to red.

#### Muscles: residual dose in hard-set equivalents (`MuscleDose`, 2026-09)

Until 2026-09 a muscle was banded on the ratio below, from its share of each
session's sRPE against a 42-day average seeded by the typed onboarding
baseline. That painted a real nine-set leg day (3×5 back squat, 3×5 hip
abduction, 3×5 leg press) **green**: the athlete's typed "5 sessions a week,
30 minutes, RPE 3" had seeded her quads at ~39 sRPE/day, and a 45-minute
session's quad share did not clear it. Minutes × RPE is the right currency for
the whole athlete and the wrong one for a muscle — nine hard sets are nine
hard sets whether they took twenty minutes or sixty, and "heavy" only means
anything relative to what *that* athlete can lift.

So a muscle's colour is now its **residual dose in hard-set equivalents
(HSE)**:

```
set dose[r]  = credit[r] × effort(rpe, set type) × intensity(weight, reps)
cardio       = the region's share of the session's sRPE ÷ 40
residual     = Σ over the last 10 days of that day's dose × 2^(−days ago / half-life)
usual        = mean daily dose over the last 42 days × the steady-state factor
colour       = residual ÷ max(usual, 4 sets)
```

- **credit** is the per-region set credit lifters already count in
  (`WeeklyVolume.creditFor`): the exercise's cost profile scaled so the
  hardest-hit muscle gets a full set. A back squat is one quad set, 0.36 of a
  glute set, 0.29 of a lower-back set; a hip abduction is one glute set.
  Systemic is never credited — it is not a muscle.
- **effort** is proximity to failure: a warm-up is worth nothing; an unrated
  set is exactly one hard set (so an unrated session's dose is its hard-set
  count — the unit stays legible); an unrated set to failure or AMRAP is RPE
  10; otherwise `1 + (RPE − 8) × 0.125`, clamped 0.5–1.25.

  | RPE | 10 | 9 | 8 | 7 | 6 | 5 |
  |---|---|---|---|---|---|---|
  | factor | 1.25 | 1.125 | 1.00 | 0.875 | 0.75 | 0.625 |

- **intensity** is the set's Brzycki e1RM as a fraction of the athlete's own
  best for that lift from **before that day**: 0.8 at or below 60 %, 1.2 at or
  above 90 %, linear between (75 % reads exactly 1.0). Exactly 1.0 when the
  ratio means nothing: the first-ever session of a lift (the app cannot yet
  know how heavy 45 kg is for her), a bodyweight or assisted lift (the weight
  column is not the load), no external load, or more than 12 reps. "Before the
  day" rather than all-time on purpose — against the all-time best every first
  session is its own PR and reads maximal.
- **cardio, and strength logged without sets**, come through their sRPE
  deposit converted at **40 sRPE per hard set**. A 60-minute RPE 6 run (360)
  puts 4.5 sets into the quads and calves, 3.6 into the hamstrings, 3.15 into
  the glutes; a hard hour (RPE 8) is six quad sets — a full leg session, which
  is what a runner's legs feel like next morning. This is the interference
  thesis made numeric: a run and a squat land in the same quads in the same
  unit. Every session goes through exactly one door — sets if it has them,
  the deposit if not.
- **decay** is a half-life by the same tissue groups as the ATL windows (§4),
  each window ÷ 5: lower body 2.0 d, large upper 1.6 d, small muscles 1.2 d.
  Lower keeps 71 % after a day, 35 % after three, 9 % after seven — so the
  decay and the seven-day "fresh" gate agree. Today's dose counts in full.

#### The bar is personal, with a floor

The residual is judged against **what this muscle usually carries**, not
against a fixed number: its mean daily dose over the last six weeks, multiplied
by the steady-state factor (what a repeated daily dose settles at under the
decay above, about 3.3 for lower body). Steady training therefore sits at a
ratio of 1.0 by construction.

| residual ÷ usual | band | what it means |
|---|---|---|
| < 0.5 | Fresh | clear, or well under what this muscle is used to |
| 0.5 – 1.25 | Light | about its usual: an ordinary day |
| 1.25 – 2.5 | Medium | above its usual, a session's worth sitting in it |
| ≥ 2.5 | High | well above its usual, more than twice a normal window |

**Why the bar cannot be fixed.** A fixed threshold works for lifting, which is
episodic, and fails for endurance, which is daily. An hour of running a day
settles at ~14.9 quad sets' worth and never moves, so an absolute bar paints
that athlete red every morning forever, and a signal that reads the same every
day answers nothing. Riding daily is the same story at ~13.0, daily swimming
at ~7.6 in the lats. Tolerance is trained, so the bar has to be trained too.

**Why the bar needs a floor.** `doseUsualFloorHse` (4 sets' worth) is the
assumed tolerance of an untrained muscle. Without it, someone who trains twice
a month has a usual near zero and every session they ever do reads as the top
band. With it, a muscle with no history bands at exactly **2 / 5 / 10 sets** —
where the absolute first version drew its lines — so a new athlete sees the
absolute model and grows into the personal one. The ratios above were chosen
to make that identity exact.

Three athletes, all pinned in `muscle_dose_test.dart`:

| athlete | reading |
|---|---|
| an hour's running daily | ~14.9 sets' worth against a usual of ~14.9: **Light**, and a 2.5 h run the same day moves it to **Medium** |
| six squat sets twice a week | **Medium** on the day, **Light** two days later |
| one leg session every three weeks | floored, so **Medium** on the day and **Fresh** four days later |

Worked examples for a muscle with **no history**, where the floor applies and
the reading is the plain absolute one (`test/core/load/muscle_dose_test.dart`
pins them):

| case | today | +1 d | +2 d | +4 d |
|---|---|---|---|---|
| (a) the leg day above, unrated, no history: quads 6.0, glutes 4.8 | **Medium** / Light | 4.2 Light / 3.4 Light | 3.0 Light / 2.4 Light | 1.5 Fresh / 1.2 Fresh |
| (b) 5×5 squats at 90 % of best, RPE 9: quads 6.75 | Medium | 4.8 Light | 3.4 Light | 1.7 Fresh |
| (c) two of (a) on consecutive days: 2nd day quads 10.2 | **High** (glutes Medium) | 7.2 Medium | 5.1 Medium | 3.6 Light |
| (d) three easy 30-min RPE 3 runs in a row: 3rd day quads 2.5 | Light (hams, glutes Fresh) | all Fresh | | |
| (e) one 60-min RPE 6 run: quads 4.5 | Light | 3.2 Light | 2.25 Light | Fresh (+3 d) |

(b) then (e) the next day is 9.3 — nearly High; both on the same day is 11.25,
High. (b) reads only 12 % above (a) because **sets are the currency** and
effort and intensity are bounded modifiers, by design. The day after heavy
squats sits at the Light/Medium border; the lever is `doseMediumMin`, at the
cost of an hour's easy run also reading Medium on the day. Leave it and tune
in use.

**There is no novice cap.** The old sRPE ratio needed one because its
denominator was a muscle's 42-day sRPE average, near zero for a beginner, so a
first honest leg session went straight through the red threshold. The floor
does that job here without a special case, and without silencing an athlete who
genuinely did do a lot. The labels still describe fatigue and never accuse.

**The typed baseline colours no muscle.** It seeds the systemic curve only
(whole-athlete readiness: Form, ACWR, the engine bar). A "5 sessions a week"
answer said nothing about which muscles, and letting it set a muscle's
denominator is exactly what hid the leg day.

**The usual is shown, never only used.** The risk of any personal scale is
that it says "normal for you" just as calmly while the usual itself doubles
over a month. So a muscle's usual day is drawn as a line across the fortnight
of bars on `/region/:id`, and the whole-athlete Form and ramp gauges remain the
second backstop for a rising baseline.

A later per-region **soreness check-in** will override these colours and
calibrate the constants per athlete; nothing here blocks it (`bandFor` takes
plain numbers).

#### Systemic: the Form ratio

The engine's TSB is judged **relative to its own CTL** (the same
scale-invariant "Form balance" ratio as `formZone`, so a big-load and a
small-load athlete classify alike), seeded from the typed baseline so it starts
where Today starts:

| Form ratio | Band |
|---|---|
| below −0.30 | **High** |
| −0.30 to −0.10 | **Medium** |
| −0.10 to +0.05 | **Light** |
| above +0.05 | **Fresh** |

**Relative is the load-bearing word.** The score is fatigue ÷ the engine's own
42-day average, so three weeks in, one ordinary session can read High while a
twelve-week athlete needs three hard days back to back. The model cannot tell
"you did too much" from "you are new", so the top band is withheld until the
region has the same history the whole-athlete gate asks for. This is the
property that made the ratio the wrong model for a muscle, and it is
acceptable for the engine because minutes × RPE really is what the whole
athlete did.

#### Both

**There is deliberately no "unknown" band.** A muscle nothing has loaded is not
a mystery, it is **Fresh** — nothing is fatiguing it. A region not loaded in
`regionFreshAfterDays` (7) is Fresh too, short-circuited before the arithmetic
runs (the muscle decay agrees; this makes it certain). Whether that freshness is
*earned* or *neglect* is answered by the Volume mode and the region's own screen
(`regionVolumeProvider`), not by a fifth colour. The old grey meant two
different things (never trained / not enough signal) and needed a second
channel to disambiguate it anyway.

Because the bands can no longer express "no history", the surface gate is a
separate flag: `InterferenceForecast.hasTraining`, read straight off the
deposits. Without it an empty log would render a perfectly fresh body, which is
true and useless.

Poor wellness (sleep/soreness, via the existing check-in `wellnessScore`) moves
a region **one rung worse**, clamped at High — on both halves of the map.

### 5.2 Rules layered on top (M1+, specced here so the model is whole)

- **Same-day session ordering.** Strength → endurance is ~fine (slight endurance
  modulation); endurance → strength penalizes strength quality (glycogen/CNS) —
  *"lift before you run when both are hard."*
- **Consecutive same-region hard days** — *now falls out of the dose model
  (2026-09), no extra rule.* Two of the same leg day back to back put the
  quads at ~10 HSE, High, because the second day's sets land on 71 % of the
  first's (§5.1, example c). The ATL "carryover penalty" this bullet once
  specced is not needed and not built.
- ~~**Endurance Volume Index** = weekly endurance sRPE ÷ systemic CTL. High EVI →
  *"watch strength recovery"*; very high → *"your endurance volume is taxing
  strength adaptation"*.~~ **Cut 2026-08-28 — do not build.** This was the one
  chronic-adaptation claim in the model, and it is the claim the evidence does
  not support: a 2025 RCT (n = 96, 12 weeks) found no impairment to strength or
  hypertrophy from concurrent training, whether or not it shared a muscle group
  (§6.1). Telling an athlete their running is costing them strength would be
  asserting something two meta-analyses and an RCT decline to. If a version of
  this returns it must be an **acute** statement — "your legs are carrying a lot
  this week, expect the bar to feel heavy" — never a claim about adaptation.
- **Wellness modulates everything** (see §5.1).

### 5.3 The killer surface: the Interference Forecast (Home)

Every morning, Home answers *"what is my body ready for today?"* per region in
plain language — *"Heavy squats yesterday: legs are cooked, a hard run will feel
worse than the pace says — keep it Z2 or train upper. Bench is fresh."* This is the
wedge; it must be the hero of Home, not buried in analytics.

**The surface is a body map**, front and back silhouettes with each muscle tinted
by the selected mode (`0ae436b`). It replaced a row per flagged region, which at
thirteen body parts spent the whole screen to say "normal" twelve times — and got
*longer* exactly when the athlete was most fatigued. A silhouette is fixed height
and says all thirteen at once. Tapping a muscle opens `/region/:id` for the
sentence, the history, and what loads it.

The figure carries **fatigue and nothing else** — each muscle's
`RegionFatigue` band, which since 2026-09 is its absolute dose in hard sets
(§5.1). *"What can I train hard today?"* Volume — days in the last 7 that
deposited load into this region, *"what am I skipping?"* — was once a second
view mode, then a solid-versus-outlined channel on the same figure; both are
gone, and it lives on the region's own screen in words. It is deliberately a
**count of days, not a share of load**: per-region sRPE is not comparable
across regions (every session feeds `systemic`; biceps only move when someone
curls), so a load-share heatmap would read "systemic hot, everything else
cold" every day. That objection does not reach the fatigue channel: a dose in
hard sets is comparable across muscles by construction, and systemic is not
on the figure at all.

**`systemic` gets no body shape.** It is not a body part; it renders as a labelled
bar beneath the figures. Drawing "your aerobic engine" onto an anatomy would be a
lie shaped like a fact.

Colour is never alone on this surface (§6): the legend spells out every band,
every muscle carries a spoken `Semantics` label, and the sentence for any one
muscle is a tap away on `/region/:id`, above a bar per day of its last
fortnight's dose. An untrained muscle is **Fresh**, not unfilled — there is no
fifth state — and only its own screen says whether that is rest or neglect.

### 5.4 Cardio intensity zones & the "keep easy days easy" nudge

The interference lever the athlete can actually pull is **endurance intensity**:
easy (Z1–Z2) cardio volume interferes far less with strength adaptation than
threshold-and-above work. So every cardio session is assigned an intensity zone —
the stored per-workout value when set, otherwise a **default from its RPE**
(CR-10):

| RPE | Zone |
|---|---|
| ≤ 2 | Z1 · Recovery |
| 3–4 | Z2 · Endurance |
| 5–6 | Z3 · Tempo |
| 7–8 | Z4 · Threshold |
| 9–10 | Z5 · Severe |

Trends surfaces the **time-per-zone distribution** (cardio only — strength has no
meaningful cardio zone) plus the **easy share** = Z1+Z2 minutes ÷ total cardio
minutes. Below the target (`easyShareTarget`, first-pass **0.70** — the classic
80/20 polarised split, deliberately softened) the app shows a *gentle* nudge:
*"keep easy days easy."* The distribution isn't judged at all below
`zoneJudgeMinMinutes` (60 min in the window) — a split of two short sessions is
noise, not a pattern. Zones are derived at read time; the only persisted field is
the optional per-session override (plan §6).

## 6. Framing honesty (non-negotiable)

Every readiness surface carries, in substance:

> *Guidance based on your logged load, sleep, and soreness — not a diagnosis or a
> performance prediction. Only the effort itself reveals what you can do today. Use
> it to choose **intensity**, not whether to train.*

We classify into broad bands and words, never numbers like "legs 43 % fatigued."
sRPE is subjective, ACWR is *discredited* (§6.1), and the region decomposition is
*our* synthesis — so the bar for confidence-claiming is high and the language stays
humble. Beta validation (does readiness match how the athlete *felt* ≥70 % of the
time?) is the real test before any of this is trusted.

### 6.1 What the literature actually says (reviewed 2026-08-28)

This section replaces three assertions this document used to make without
checking. Sources are listed in §9.

**The acute claim is supported; the chronic one is not.** "Interference" names
two different things and the evidence diverges sharply:

* **Acute residual fatigue** — *are the legs tired today?* Well supported.
  Carry-over from one session impairs the next "for several hours to days",
  via impaired neural recruitment, degraded movement economy, soreness and
  glycogen depletion. Prior running cut strength-endurance by 12 % after 5 km
  and 22 % after 7 km.
* **Chronic adaptation interference** — *does cardio blunt strength gains?*
  Equivocal to null. A 2025 RCT (n = 96, 12 weeks) split groups by same- versus
  separate-muscle-group specifically and found squat 1RM up 19–22 % and bench
  13–17 % **in every group, with no between-group difference**. Wilson's 2012
  meta-analysis (21 studies, 422 effect sizes) found only a small lower-body
  strength/power decrement (≈ −0.3 SMD) with hypertrophy unaffected.

**Everything this model surfaces is the acute claim, and it must stay that
way.** Readiness, the body map and the forecast all answer "what is fatigued
right now". None of them may claim that endurance volume is costing the athlete
adaptation — see the deleted Endurance Volume Index in §5.2.

**Region decomposition is justified by acute fatigue, not by chronic
interference.** Residual fatigue is local by definition: the muscles that did
the work are the muscles that are tired. The chronic literature is a weaker
support than this document previously implied — the 2025 RCT found no
same-versus-separate difference — so the decomposition is defended on the acute
mechanism alone, which is enough.

**Running costing more than cycling is now evidenced, not assumed.** Wilson
found decrements with running but *not* cycling, attributed to running's
eccentric component and larger active muscle mass. Some newer work disputes the
size of the gap, so the ordering is claimable and the magnitude is not.

**sRPE is valid for resistance training.** Checked because this model applies an
endurance-derived currency to lifting. Session-RPE is validated and reliable for
resistance work, correlating well with heart-rate-derived TRIMP. The validation
uses **total session duration**, including rest between sets — which is exactly
what `LoadMath.sessionLoad` does with a session-level RPE. A lifting session
with long rests reading high is a known property of the validated method, not a
defect to correct.

## 7. Versioning & the path to the fuller model

The committed next step is splitting ATL into parallel **musculoskeletal (~1/9)**
and **cardiovascular (~1/4)** streams.

**This section used to claim that "nothing assumes exactly three" and that
changing the region set needs "no migration". Both were false**, and the
three-to-thirteen change in `cf9d283` proved it. Recording what it actually cost,
so the next person is not misled the same way:

- **`Exercises.region` is persisted, not derived.** It is a non-nullable
  `textEnum<Region>()` stored as the enum's `.name`.
  The region *series* are derived; the *input tag* is not. Renaming a region
  needs a schema migration (that one was v13), and `EnumNameConverter` **throws**
  on an unrecognised name, so a stale row is a crash and not a fallback.
- **Dart exhaustiveness makes the change atomic.** Every `switch` over `Region`
  must gain its arms in the same commit the enum changes — a half-migrated enum
  does not compile. That is a feature, and it is why `cf9d283` is one large commit
  rather than the seven the plan called for.
- **A parallel three-shaped enum exists.** `StrengthFocus { lower, upper, full }`
  is separately persisted and drives a three-segment picker. It stayed three-way
  deliberately: a quick log exists to be fast, and a thirteen-segment picker would
  defeat it.
- **Watch for last-element sentinels.** Two widgets used
  `if (region != Region.systemic)` as an "is last" check, which is silently wrong
  the moment a region is declared after `systemic`.

What *is* true: all frozen numbers (ATL windows, the cost table, Brzycki
coefficients) are centralized in `LoadConstants` + `ModalityRegions` and
versioned, and region **series** are derived and never persisted as truth — so
re-tuning a *constant* does recompute cleanly with no migration.

## 8. Parameter confidence summary

| Parameter | Value | Confidence | Basis |
|---|---|---|---|
| Region set (13 body parts + systemic) | — | high | anatomy; recovery clearly differs by tissue |
| Grip fed by the pull family, not grip work | — | high | nobody logs wrist curls; every deadlift is a grip test |
| Folding adductors/traps/rear delts | — | med | no cardio source and 1–2 lifts each; would sit at "no data" |
| CTL α (all regions) | 1/42 | high | inherited TrainingPeaks convention |
| ATL ordering (lower > upper > small > systemic) | — | high | **evidenced** [7]: multi-joint lower needs 48–72 h vs 24 h single-joint; smaller muscles clear faster; aerobic fastest |
| Lower ATL window | 10 d | med | DOMS peaks 24–72 h, resolves 5–7 d [7]; the *window* is estimated, the ordering is not |
| Upper ATL window | 8 d | low | estimated relative to lower; only the ordering is evidenced |
| Small-muscle ATL window | 6 d | low | estimated relative to upper; only the ordering is evidenced |
| Systemic ATL window | 4 d | med | aerobic recovery is fast [7] |
| Cost table (strength rows) | §3 | med | biomechanics/EMG intuition |
| Cost table (cardio + full-body) | §3 | low | first-pass estimates; **no literature assigns per-muscle recovery cost per modality** — this stays a synthesis however much is read |
| Running costs legs more than cycling | run 1.75 vs bike 0.60 | med | **evidenced** [1]: decrements with running but not cycling, from eccentric load + larger active mass; magnitude disputed [8] |
| sRPE as the load currency for lifting | duration × session RPE | high | **evidenced** [5][6]: validated for resistance training against HR-derived TRIMP, using total session duration |
| Region decomposition (acute fatigue) | §3 | med | **evidenced** [4]: residual fatigue is local and persists hours-to-days |
| Region decomposition (chronic adaptation) | — | **refuted** | [2] found no impairment same- or separate-muscle-group; do not claim it (§6.1) |
| ACWR as an injury-risk signal | — | **refuted** | [9][10][11]: mathematical coupling; random chronic values predict as well as real ones |
| Brzycki 1RM coefficients | 1.0278 / 0.0278 | high | established formula, ~1–10 reps |
| Systemic fatigue band thresholds | shared with `formZone` | low | reused first-pass; systemic only since 2026-09 |
| Muscle dose: effort factor | RPE 8 = 1, ±0.125 per RPE, 0.5–1.25 | low | first pass; bounded so a rating cannot outvote a counted set (§5.1) |
| Muscle dose: intensity factor | 0.8–1.2 over 60–90 % of prior best e1RM | low | heavier relative loads → longer force loss [7]; the magnitude is a guess |
| Muscle dose: sRPE per hard-set equivalent | 40 | low | puts a hard hour's run at a full quad session; tune in beta |
| Muscle dose half-lives (lower / upper / small) | 2.0 / 1.6 / 1.2 d | ordering med, values low | ATL windows ÷ 5; DOMS and force loss peak 24–48 h, resolve by 72–96 h [7] |
| Muscle dose bands | 0.5 / 1.25 / 2.5 × usual | low | steady training sits at 1.0 by construction; the multiples are a first pass |
| Untrained-muscle floor | 4 HSE | low | chosen so a muscle with no history bands at 2 / 5 / 10 sets, the absolute first pass |
| "Usual" window | 42 d | med | matches the Fitness average, so usual means one thing in both |
| Muscle dose window | 10 d | med | ≤ 4 % of a lower-body session left outside it |
| Intensity against the best BEFORE the day, not all-time | — | med | design choice: a first session cannot be its own PR |
| "Fresh after 7 days untrained" | 7 d | med | matches the volume window, so outlined and fresh agree |
| Region staleness multiplier | 3 × ATL window | low | informal EWMA-forgetting heuristic; §5.1 |
| Volume window ("times hit") | 7 d | med | the unit athletes plan in, not a derived number |
| RPE → zone default mapping | §5.4 | med | CR-10 ↔ 5-zone convention, coarse by design |
| Easy-share target | 0.70 | low | softened 80/20 heuristic; tune in beta |

When in doubt, the model is **directional guidance**. Tune in beta against lived
experience; never let a number outrun its confidence.

### 8.1 A machine kilogram is not a barbell kilogram

Found by tracing a real session end-to-end (2026-08-28) and fixed the same day.
The effort proxy is volume-load, `reps x weight`, which treated every kilogram
as equivalent. It is not: a mechanically-advantaged machine lets an athlete move
far more weight for the same effort.

In the traced leg day — squat 3x5x140, RDL 3x8x100, leg press 2x10x200,
pull-ups 3x8, one 60-second plank — the leg press took **36% of the session**,
the largest single share, against 21% for the squat. After
`exerciseLoadEquivalence` the shares read squat 26%, RDL 27%, leg press 21%,
pull-ups 23%, plank 3% — and the lower back, which only the squat and RDL feed,
rose from 118 to 178.

Applied only to **compound machines with a free-weight analogue**, because the
analogue is what makes the number calibratable. Isolation machines and cables
are deliberately excluded: they have nothing to calibrate against, their stack
numbers are not comparable between brands, and they are already leaner at the
profile level through `isolationCostByRegion` — a factor here would discount
them twice.

The values are estimates from typical strength-standard ratios and are
**tunable**. The right long-term answer is per-athlete: once someone has logged
both a squat and a leg press, their own ratio is the honest equivalence and
beats any default in the table.

| Parameter | Value | Confidence | Basis |
|---|---|---|---|
| Bodyweight fraction (holds) | plank 0.10 | med | a plank supports ~a tenth of bodyweight, and the reps field is seconds |
| Bodyweight fraction (push-up) | 0.65 | med | ~65% of bodyweight in a standard push-up — the one measured value here |
| Bodyweight fraction (others) | §library | low | scaled by inspection of how much mass the movement supports |
| Load equivalence (leg press) | 0.45 | low | lifters commonly press ~2.2x their squat |
| Load equivalence (others) | §library | low | typical strength-standard ratios, estimated |
| Assisted-machine floor | 0.10 of bodyweight | low | a set on a full stack is still not zero work |

### 8.2 On an assist machine the weight field means the opposite

Added with the library expansion (2026-08-28), because adding the assisted
pull-up / dip machine without it would have introduced a new error rather than
closing a gap.

Everywhere else in the app the weight on a set is load. On an assist machine it
is **help**: 40 kg selected is 40 kg the athlete is *not* lifting. Scored the
ordinary way, every kilogram of assistance reads as a kilogram of work — so the
athlete who needs the most help posts the biggest set of the day, and a block
spent progressing from 50 kg of assistance down to 20 kg shows their lats
getting *less* work every week while they get stronger.

`exerciseAssistedFraction` marks these lifts and scores them as bodyweight
movements at `bodyweight x fraction - assistance`, floored at
`LoadConstants.assistedEffortFloor`. The floor exists because nothing stops an
athlete selecting a stack heavier than they are, which would otherwise score
the set at zero or below and drop it out of the region split entirely.

Deliberately a two-entry map, not a general mechanism: it is for the assist
machines, and a custom exercise nobody has characterised keeps the ordinary
rules.

## 9. Sources

Reviewed 2026-08-28. Before this, the whole document cited one unnamed
"DOMS/strength-recovery literature" — every other number was asserted. These are
what §6.1 and the table above rest on; anything not traceable to one of them is
still a synthesis and should say so.

1. Wilson et al. (2012), *Concurrent Training: A Meta-Analysis Examining
   Interference of Aerobic and Resistance Exercises*, JSCR. 21 studies, 422
   effect sizes.
2. Feuerbacher et al. (2025), *Neuromuscular Adaptations to Same Versus Separate
   Muscle-Group Concurrent Aerobic and Strength Training*, Scand J Med Sci
   Sports. RCT, n = 96, 12 weeks.
3. *Endurance Training Intensity Does Not Mediate Interference to Maximal
   Lower-Body Strength Gain during Short-Term Concurrent Training* (PMC5093324).
4. Doma et al. (2017), *Implications of Impaired Endurance Performance following
   Single Bouts of Resistance Training*, Sports Medicine.
5. Haddad et al. (2017), *Session-RPE Method for Training Load Monitoring:
   Validity, Ecological Usefulness, and Influencing Factors*.
6. *Validity of Session Rating of Perceived Exertion for Quantifying Internal
   Training Load during High-Intensity Functional Training* (PMC6162408).
7. *Different time course recovery of muscle edema within the quadriceps femoris
   and functional performance after single- vs multi-joint exercises*
   (PMC10286608).
8. Barbell Medicine, *Concurrent Training and the Interference Effect* — a
   practitioner review noting the run-versus-bike gap is contested.
9. Impellizzeri et al. (2020), *Acute:Chronic Workload Ratio: Conceptual Issues
   and Fundamental Pitfalls*, IJSPP 15(6).
10. Lolli et al. (2017), *Mathematical coupling causes spurious correlation
    within the conventional acute-to-chronic workload ratio calculations*.
11. *Acute to random workload ratio is 'as' associated with injury as acute to
    actual chronic workload ratio: time to dismiss ACWR and its components*
    (2020).
