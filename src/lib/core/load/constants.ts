// Training-load constants, ported from the Flutter app's `LoadConstants`.
//
// Two kinds live here and they are not interchangeable:
//   FROZEN   — the EWMA conventions. Changing one shifts every historical
//              curve, so it needs an explicit decision, not a tweak.
//   TUNABLE  — thresholds and first-pass estimates. Everything derived from
//              them is recomputed from the log, so retuning is safe.
//
// The reasoning behind each number is in docs/TRAINING_MODEL.md and
// docs/INTERFERENCE_MODEL.md; the comments here say what a constant is, not
// why it has the value it has.

export const LoadConstants = {
	// ---- FROZEN: whole-athlete EWMA ------------------------------------------

	/** Fitness (CTL) window in days. TrainingPeaks-classic `1/N` smoothing. */
	ctlDays: 42,
	/** Fatigue (ATL) window in days. */
	atlDays: 7,
	ctlAlpha: 1 / 42,
	atlAlpha: 1 / 7,
	/** Acute window for ACWR, in days. */
	acwrAcuteDays: 7,
	/** Chronic window for ACWR, in days. */
	acwrChronicDays: 28,
	/** Days of history before Fitness/Form mean anything. */
	formReadyDays: 14,
	/** Days of history before ACWR is shown. */
	acwrReadyDays: 28,
	acwrSweetSpotLow: 0.8,
	acwrSweetSpotHigh: 1.3,
	acwrHighRisk: 1.5,
	/** Monday, as an ISO weekday. */
	defaultFirstDayOfWeek: 1,

	// ---- TUNABLE: status classification --------------------------------------

	/** Window over which a discipline's fitness trend is measured. */
	fitnessTrendDays: 28,
	/** Fractional CTL change over that window that counts as building/detraining. */
	fitnessTrendThreshold: 0.03,

	// Form bands as a fraction of Fitness (TSB / CTL), so they are scale-free.
	tsbHighRiskRatio: -0.3,
	tsbOptimalRatio: -0.1,
	tsbGreyRatio: 0.05,
	tsbFreshRatio: 0.25,

	/**
	 * The load of an ordinary active week, in sRPE: 150 minutes at RPE 4, the
	 * least that activity guidelines ask of an adult. A week no bigger than this
	 * is never read as a strain, however far above the athlete's own recent usual
	 * it is: a ratio is loudest where its denominator is thinnest. Above it,
	 * nothing changes. A judgement, not a measurement, and not in
	 * the Flutter app.
	 */
	ordinaryWeekLoad: 600,

	/** Wellness score (0–1) at or below which things read one rung worse. */
	wellnessStrainedMax: 0.4,
	/** Foster monotony at or above which variety is a concern. */
	monotonyHigh: 2,
	/** A wellness check-in older than this many days is ignored. */
	wellnessRecencyDays: 2,

	// ---- TUNABLE: cardio intensity zones from RPE ----------------------------

	zoneZ1MaxRpe: 2,
	zoneZ2MaxRpe: 4,
	zoneZ3MaxRpe: 6,
	zoneThresholdMaxRpe: 8,
	/** Target share of cardio time in Z1–Z2. */
	easyShareTarget: 0.7,
	/** Minimum cardio minutes before the zone view judges the distribution. */
	zoneJudgeMinMinutes: 60,

	// ---- FROZEN: per-region fatigue windows ----------------------------------
	// Every region shares CTL (1/42); ATL differs by tissue group.

	lowerBodyAtlDays: 10,
	upperBodyAtlDays: 8,
	smallMuscleAtlDays: 6,
	systemicAtlDays: 4,
	/** Trailing window for "how many days this week hit this muscle". */
	volumeWindowDays: 7,
	/** Days without load after which a region simply reads fresh. */
	regionFreshAfterDays: 7,

	// ---- TUNABLE: the strength effort proxy ----------------------------------

	/** Stand-in bodyweight for an athlete who has not entered one. */
	defaultBodyweightKg: 75,
	/** What a warm-up set is worth against a working set of the same tonnage. */
	warmupEffortWeight: 0.3,
	/** Reps beyond which a bodyweight set's effort stops climbing (holds are logged as reps). */
	bodyweightRepCap: 30,
	/** The least an assisted rep can be worth, as a share of bodyweight. */
	assistedEffortFloor: 0.1,
	/** The fastest a repetition can physically be, in seconds. */
	minSecondsPerRep: 1.5,
	/** Wall-clock minutes a working set typically costs, rest included. */
	typicalMinutesPerSet: 2.5,
	/** Session RPE when nothing better is available. */
	defaultSessionRpe: 7,
	/** How much a set's own RPE moves its share of the session, per point from the default. */
	rpeEffortWeight: 0.08,
	/** ATL windows without a deposit before a region's readiness goes stale. */
	regionStaleAtlMultiplier: 3,

	// ---- TUNABLE: muscle dose in hard-set equivalents ------------------------

	/** The RPE at which a set is worth exactly one hard set. */
	doseEffortAnchorRpe: 8,
	/** How much a set's dose moves per RPE point from the anchor. */
	doseEffortPerRpe: 0.125,
	doseEffortMin: 0.5,
	doseEffortMax: 1.25,
	// Intensity: the set's e1RM as a fraction of the athlete's prior best.
	doseIntensityLowRatio: 0.6,
	doseIntensityHighRatio: 0.9,
	doseIntensityMin: 0.8,
	doseIntensityMax: 1.2,
	/** sRPE deposited into a region by cardio per hard set of that muscle. */
	srpePerHardSetEquivalent: 40,
	// How long a muscle's dose takes to halve, in days.
	lowerBodyDoseHalfLifeDays: 2,
	upperBodyDoseHalfLifeDays: 1.6,
	smallMuscleDoseHalfLifeDays: 1.2,
	/** Days of dose summed into today's residual. */
	doseWindowDays: 10,
	/** Days of daily dose drawn on a region's own screen. */
	doseChartDays: 14,
	/** How far back a muscle looks to learn its usual day. */
	doseHabitualDays: 42,
	/** What an untrained muscle is assumed to tolerate, in residual HSE. */
	doseUsualFloorHse: 4,
	// Residual dose as a multiple of what this muscle usually carries.
	doseRatioLightMin: 0.5,
	doseRatioMediumMin: 1.25,
	doseRatioHighMin: 2.5,

	// ---- Estimated 1RM (Brzycki) ---------------------------------------------

	brzyckiIntercept: 1.0278,
	brzyckiSlope: 0.0278,
	/** Highest rep count whose estimated 1RM is trusted for progression. */
	e1rmTrustedMaxReps: 12,

	// ---- TUNABLE: estimating RPE for imported sessions -----------------------

	/** Age-predicted max HR: `maxHrIntercept - maxHrPerYear * age` (Fox). */
	maxHrIntercept: 220,
	maxHrPerYear: 1,
	/** Assumed max HR with neither a stored max nor a birth year. */
	assumedMaxHr: 185,
	/** Assumed resting HR when the profile has none. */
	assumedRestingHr: 60,
	// %HR-reserve to RPE: `round(hrr * slope + intercept)`, clamped 1..10.
	hrrToRpeSlope: 14.3,
	hrrToRpeIntercept: -4.15,
	// Upper bounds of each heart-rate zone, as a fraction of reserve or of max.
	zoneHrrZ1Max: 0.6,
	zoneHrrZ2Max: 0.7,
	zoneHrrZ3Max: 0.8,
	zoneHrrZ4Max: 0.9,
	/** Fallback RPE for an import with no usable heart rate. */
	importedDefaultRpe: 5,
	/** Fallback RPE once pace has established the session was walked. */
	walkAssumedRpe: 2,
	/** Fallback RPE for a session pace says was part run, part walk. */
	runWalkAssumedRpe: 4,

	// ---- TUNABLE: estimating RPE from pace -----------------------------------

	/** The percentile of recent speeds treated as the athlete's reference effort. */
	paceReferencePercentile: 0.9,
	/** Sessions of history a pace reference needs before it is used. */
	paceReferenceMinSessions: 5,
	/** How far back the pace reference looks, in days. */
	paceReferenceDays: 120,
	// Fraction of reference speed to RPE: `round(f * slope + intercept)`, clamped.
	paceToRpeSlope: 16.67,
	paceToRpeIntercept: -8.67,
	/** Average speed below which a "run" was a walk, in m/s. */
	walkMaxSpeedMps: 1.9,
	/** Average speed at or above which a "run" was run throughout, in m/s. */
	runMinSpeedMps: 2.8,
	/** %HR-reserve below which a whole "run" was walked. */
	runHrrWalkMax: 0.3,
	/** %HR-reserve below which a "run" was part run, part walk. */
	runHrrMixedMax: 0.45,
	/** Slowest implied speed at which a provider's distance is believed, in m/s. */
	distanceTrustMinMps: 0.4,
	// Speeds outside this band are recording artefacts, in m/s.
	paceMinSpeedMps: 0.4,
	paceMaxSpeedMps: 12
} as const;
