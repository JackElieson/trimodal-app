// The reference oracle for trimodal-web.
//
// This file is NOT part of the web app. It is run by `oracle/run.mjs` inside
// the Flutter repo, where it drives the Flutter app's own database, providers
// and load math, and writes down what they compute:
//
//   fixture.sqlite  a real Drift-written database holding several synthetic
//                   athletes — what the importer is tested against
//   golden.json     every derived metric the app's providers produce for each
//                   athlete in that database
//   cases.json      direct calls of the pure functions over input grids
//   library.json    the built-in exercise library and its lookup tables
//
// The TypeScript port must reproduce golden.json from fixture.sqlite and
// cases.json call for call. Nothing here is hand-computed.
//
// ignore_for_file: avoid_print, lines_longer_than_80_chars

import 'dart:convert';
import 'dart:io';
import 'dart:math' as math;

import 'package:drift/drift.dart' show Value;
import 'package:drift/native.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:trimodal/core/data/database.dart';
import 'package:trimodal/core/data/exercise_library.dart';
import 'package:trimodal/core/data/hr_histogram_codec.dart';
import 'package:trimodal/core/load/interference_forecast.dart';
import 'package:trimodal/core/load/load_math.dart';
import 'package:trimodal/core/load/modality_regions.dart';
import 'package:trimodal/core/load/muscle_dose.dart';
import 'package:trimodal/core/load/pace_effort.dart';
import 'package:trimodal/core/models/enums.dart';
import 'package:trimodal/core/models/trained_modalities.dart';
import 'package:trimodal/core/providers.dart';
import 'package:trimodal/core/strength/exercise_search.dart';
import 'package:trimodal/core/strength/lift_history.dart';
import 'package:trimodal/core/strength/plate_math.dart';
import 'package:trimodal/core/strength/session_rpe.dart';
import 'package:trimodal/core/strength/session_volume.dart';
import 'package:trimodal/core/strength/weekly_volume.dart';
import 'package:trimodal/core/widgets/exercise_picker_sheet.dart' show exerciseRegionLabel;

// ---- helpers -----------------------------------------------------------------

String two(int v) => v.toString().padLeft(2, '0');
String ymd(DateTime d) =>
    '${d.year.toString().padLeft(4, '0')}-${two(d.month)}-${two(d.day)}';

/// A local wall-clock time [daysAgo] days before [now].
DateTime localAt(DateTime now, int daysAgo, int hour, int minute) =>
    DateTime(now.year, now.month, now.day - daysAgo, hour, minute);

Map<String, Object?> regionMap(Map<Region, double> m) => {
  for (final e in m.entries) e.key.name: e.value,
};

List<Object?> dailyJson(List<DailyLoadPoint> points) => [
  for (final p in points) {'day': ymd(p.date), 'load': p.load},
];

List<Object?> seriesJson(List<LoadMetricsPoint> points) => [
  for (final p in points)
    {
      'day': ymd(p.date),
      'load': p.load,
      'ctl': p.ctl,
      'atl': p.atl,
      'tsb': p.tsb,
      'acwr': p.acwr,
      'acwrReliable': p.acwrReliable,
    },
];

Map<String, Object?> forecastJson(InterferenceForecast f) => {
  'hasData': f.hasData,
  'overall': f.overall.name,
  'headline': f.headline,
  'regions': [
    for (final r in f.regions)
      {
        'region': r.region.name,
        'fatigue': r.fatigue.name,
        'guidance': r.guidance,
      },
  ],
  'tracked': [
    for (final r in Region.values)
      if (f.tracked.contains(r)) r.name,
  ],
  'flagged': [for (final r in f.flagged) r.region.name],
  'quiet': [for (final r in f.quiet) r.region.name],
};

// ---- fixture writers ---------------------------------------------------------

Future<void> cardio(
  AppDatabase db,
  String uid,
  String id,
  Sport sport,
  DateTime startLocal,
  int durationMin,
  int rpe, {
  double? meters,
  Modality? modality,
  bool deleted = false,
  WorkoutSource source = WorkoutSource.manual,
  String? externalId,
  int? avgHr,
  String? histogram,
  List<int>? zoneMinutes,
  bool rpeEstimated = false,
  RpeSource rpeSource = RpeSource.athlete,
  SessionType type = SessionType.endurance,
  SessionEnvironment? env,
  String? notes,
}) {
  final start = startLocal.toUtc();
  final stamp = start.add(Duration(minutes: durationMin));
  return db.upsertSession(
    SessionsCompanion.insert(
      id: id,
      uid: uid,
      sport: sport,
      startTime: start,
      durationMin: durationMin,
      rpe: rpe,
      srpe: durationMin * rpe,
      createdAt: stamp,
      updatedAt: stamp,
      distanceMeters: Value(meters),
      modality: Value(modality),
      deletedAt: Value(deleted ? stamp : null),
      source: Value(source),
      externalId: Value(externalId),
      avgHeartRate: Value(avgHr),
      hrHistogram: Value(histogram),
      minutesZ1: Value(zoneMinutes?[0]),
      minutesZ2: Value(zoneMinutes?[1]),
      minutesZ3: Value(zoneMinutes?[2]),
      minutesThreshold: Value(zoneMinutes?[3]),
      minutesSevere: Value(zoneMinutes?[4]),
      rpeEstimated: Value(rpeEstimated),
      rpeSource: Value(rpeSource),
      sessionType: Value(type),
      environment: Value(env),
      notes: Value(notes),
    ),
  );
}

SetsCompanion setRow(
  String id,
  String sessionId,
  String uid,
  String exerciseId,
  int order,
  int reps,
  double weight,
  DateTime stamp, {
  int? rpe,
  int? rir,
  SetType type = SetType.working,
  bool deleted = false,
  String? notes,
}) => SetsCompanion.insert(
  id: id,
  strengthSessionId: sessionId,
  uid: uid,
  exerciseId: exerciseId,
  orderInSession: order,
  reps: reps,
  weight: weight,
  createdAt: stamp,
  updatedAt: stamp,
  rpe: Value(rpe),
  rir: Value(rir),
  setType: Value(type),
  deletedAt: Value(deleted ? stamp : null),
  notes: Value(notes),
);

Future<void> strength(
  AppDatabase db,
  String uid,
  String id,
  DateTime startLocal,
  int durationMin,
  int rpe,
  List<SetsCompanion> sets, {
  StrengthFocus? focus,
  bool deleted = false,
  String? notes,
}) async {
  final start = startLocal.toUtc();
  final stamp = start.add(Duration(minutes: durationMin));
  await db.saveStrengthSession(
    StrengthSessionsCompanion.insert(
      id: id,
      uid: uid,
      startTime: start,
      durationMin: durationMin,
      rpe: rpe,
      srpe: durationMin * rpe,
      createdAt: stamp,
      updatedAt: stamp,
      focus: Value(focus),
      notes: Value(notes),
    ),
    sets,
  );
  if (deleted) await db.softDeleteStrengthSession(id, stamp);
}

final _defs = {for (final e in exerciseLibrary) e.id: e};

/// A plausible set list for one exercise, exercising every branch the effort
/// proxy and the dose model have: warm-ups, failure and drop sets, unrated and
/// rated sets, empty sets, bodyweight holds, added load and assist machines.
List<SetsCompanion> randomSets(
  math.Random rng,
  String sessionId,
  String uid,
  String exerciseId,
  int firstOrder,
  DateTime stamp,
  double baseKg,
  double progress,
) {
  final def = _defs[exerciseId];
  final isBodyweight = def?.category == ExerciseCategory.bodyweight;
  final isAssisted = exerciseAssistedFraction.containsKey(exerciseId);
  final n = 2 + rng.nextInt(4);
  final out = <SetsCompanion>[];
  for (var s = 0; s < n; s++) {
    final type = s == 0 && rng.nextDouble() < 0.4
        ? SetType.warmup
        : s == n - 1 && rng.nextDouble() < 0.25
        ? [SetType.drop, SetType.failure, SetType.amrap][rng.nextInt(3)]
        : SetType.working;
    var reps = rng.nextDouble() < 0.03 ? 0 : 1 + rng.nextInt(18);
    if (isBodyweight && rng.nextDouble() < 0.15) reps = 45 + rng.nextInt(30);
    double weight;
    if (isAssisted) {
      weight = [0, 20, 40, 120][rng.nextInt(4)].toDouble();
    } else if (isBodyweight) {
      weight = rng.nextDouble() < 0.25 ? 10 : 0;
    } else if (rng.nextDouble() < 0.03) {
      weight = 0;
    } else {
      final raw =
          baseKg * (1 + progress) * (type == SetType.warmup ? 0.5 : 1) *
          (0.85 + rng.nextDouble() * 0.3);
      weight = (raw * 2).round() / 2;
    }
    final rpe = rng.nextDouble() < 0.5 ? null : 5 + rng.nextInt(6);
    out.add(
      setRow(
        '$sessionId-${firstOrder + s}',
        sessionId,
        uid,
        exerciseId,
        firstOrder + s,
        reps,
        weight,
        stamp,
        rpe: rpe,
        rir: rpe == null && rng.nextDouble() < 0.2 ? rng.nextInt(4) : null,
        type: type,
      ),
    );
  }
  return out;
}

/// A runner who lifts, four months in, with a described baseline, a custom
/// week start, and one of everything the store can hold.
Future<void> seedHybrid(AppDatabase db, String uid, DateTime now) async {
  final rng = math.Random(20261125);
  final stamp = localAt(now, 130, 9, 0).toUtc();
  await db.upsertProfile(
    AthleteProfilesCompanion.insert(
      uid: uid,
      createdAt: stamp,
      updatedAt: stamp,
      displayName: const Value('Oracle Hybrid'),
      sex: const Value(Sex.male),
      birthYear: const Value(1996),
      weightKg: const Value(82.5),
      units: const Value(UnitSystem.imperial),
      weekStart: const Value(DateTime.sunday),
      restingHr: const Value(52),
      maxHr: const Value(188),
      zoneModel: const Value(ZoneModel.maxHeartRate),
      measuredRestingHr: const Value(49),
      experienceLevel: const Value(ExperienceLevel.intermediate),
      baselineSessionsPerWeek: const Value(4),
      baselineMinutesPerSession: const Value(45),
      baselineRpe: const Value(6),
      modalities: Value(TrainedModalities.encode({Sport.run, Sport.strength})),
      barWeightKg: const Value(20.0),
      plateSetKg: const Value('25,20,15,10,5,2.5,1.25'),
    ),
  );

  // Two exercises of the athlete's own: one live, one retired after use.
  await db.upsertExercise(
    ExercisesCompanion.insert(
      id: 'custom-$uid-curl',
      name: 'Spider Curl',
      region: Region.biceps,
      category: ExerciseCategory.dumbbell,
      loadingType: LoadingType.isolation,
      createdAt: stamp,
      updatedAt: stamp,
      customByUid: Value(uid),
      primaryMuscle: const Value('Biceps'),
      syncState: const Value(SyncState.pending),
    ),
  );
  await db.upsertExercise(
    ExercisesCompanion.insert(
      id: 'custom-$uid-retired',
      name: 'Retired Landmine Press',
      region: Region.shoulders,
      category: ExerciseCategory.barbell,
      loadingType: LoadingType.compound,
      createdAt: stamp,
      updatedAt: stamp,
      customByUid: Value(uid),
      isUnilateral: const Value(true),
      deletedAt: Value(localAt(now, 4, 12, 0).toUtc()),
    ),
  );

  // A pool that is certain to reach every special-cased lookup table.
  final pool = <String>{
    ...exerciseAssistedFraction.keys,
    ...exerciseLoadEquivalence.keys.take(4),
    ...exerciseBodyweightFraction.keys.take(8),
    ...exerciseRegionOverrides.keys.take(16),
    for (var i = 0; i < exerciseLibrary.length; i += 3) exerciseLibrary[i].id,
    'custom-$uid-curl',
  }.toList();
  final base = {for (final id in pool) id: 20.0 + rng.nextInt(100)};

  var n = 0;
  for (var d = 119; d >= 0; d--) {
    final progress = 0.003 * (119 - d);
    if (rng.nextDouble() < 0.45 || d == 1) {
      final dur = 20 + rng.nextInt(70);
      final hour = [6, 7, 12, 18, 23][rng.nextInt(5)];
      await cardio(
        db,
        uid,
        'c-$uid-${n++}',
        Sport.run,
        localAt(now, d, hour, rng.nextInt(60)),
        dur,
        2 + rng.nextInt(8),
        meters: dur * 60 * (2.2 + rng.nextDouble() * 1.8),
        env: SessionEnvironment.road,
      );
    }
    if (rng.nextDouble() < 0.4 || d == 0) {
      final id = 's-$uid-${n++}';
      final start = localAt(now, d, d == 0 ? 6 : 17, rng.nextInt(60));
      final sets = <SetsCompanion>[];
      final lifts = 3 + rng.nextInt(4);
      for (var e = 0; e < lifts; e++) {
        final exerciseId = pool[rng.nextInt(pool.length)];
        sets.addAll(
          randomSets(
            rng,
            id,
            uid,
            exerciseId,
            sets.length,
            start.toUtc(),
            base[exerciseId]!,
            progress,
          ),
        );
      }
      await strength(
        db,
        uid,
        id,
        start,
        30 + rng.nextInt(60),
        4 + rng.nextInt(6),
        sets,
      );
    }
    if (rng.nextDouble() < 0.12) {
      final sport = [
        Sport.bike,
        Sport.swim,
        Sport.row,
        Sport.ruck,
        Sport.other,
      ][rng.nextInt(5)];
      final modality = sport == Sport.other
          ? [
              null,
              Modality.walk,
              Modality.mixedCardio,
              Modality.upperCardio,
              Modality.runWalk,
            ][rng.nextInt(5)]
          : null;
      await cardio(
        db,
        uid,
        'c-$uid-${n++}',
        sport,
        localAt(now, d, 13, rng.nextInt(60)),
        15 + rng.nextInt(90),
        1 + rng.nextInt(10),
        modality: modality,
        type: sport == Sport.other ? SessionType.quick : SessionType.endurance,
      );
    }
  }

  // ---- the deliberate cases ----
  // Quick-logged strength: a focus tag and no sets.
  await strength(db, uid, 's-$uid-focus-lower', localAt(now, 40, 18, 0), 50, 7, [], focus: StrengthFocus.lower);
  await strength(db, uid, 's-$uid-focus-upper', localAt(now, 33, 18, 0), 45, 6, [], focus: StrengthFocus.upper);
  await strength(db, uid, 's-$uid-focus-full', localAt(now, 3, 18, 0), 40, 8, [], focus: StrengthFocus.full);
  // Degenerate: neither sets nor focus.
  await strength(db, uid, 's-$uid-degenerate', localAt(now, 20, 18, 0), 35, 5, [], notes: 'no detail');
  // Every set empty: splits evenly.
  final emptyStart = localAt(now, 12, 19, 0);
  await strength(db, uid, 's-$uid-empty', emptyStart, 30, 6, [
    setRow('s-$uid-empty-0', 's-$uid-empty', uid, 'back-squat', 0, 0, 100, emptyStart.toUtc()),
    setRow('s-$uid-empty-1', 's-$uid-empty', uid, 'bench-press', 1, 0, 60, emptyStart.toUtc()),
    setRow('s-$uid-empty-2', 's-$uid-empty', uid, 'pull-up', 2, 0, 0, emptyStart.toUtc()),
  ]);
  // Deleted: must not reach any series.
  final deletedStart = localAt(now, 9, 18, 0);
  await strength(db, uid, 's-$uid-deleted', deletedStart, 240, 10, [
    setRow('s-$uid-deleted-0', 's-$uid-deleted', uid, 'back-squat', 0, 20, 200, deletedStart.toUtc()),
    setRow('s-$uid-deleted-1', 's-$uid-deleted', uid, 'back-squat', 1, 20, 200, deletedStart.toUtc()),
  ], deleted: true);
  // Mixed: a removed set, the athlete's own exercises, and an unknown id.
  final mixedStart = localAt(now, 5, 18, 30);
  await strength(db, uid, 's-$uid-mixed', mixedStart, 55, 8, [
    setRow('s-$uid-mixed-0', 's-$uid-mixed', uid, 'custom-$uid-curl', 0, 12, 14, mixedStart.toUtc(), rpe: 9),
    setRow('s-$uid-mixed-1', 's-$uid-mixed', uid, 'custom-$uid-retired', 1, 8, 40, mixedStart.toUtc()),
    setRow('s-$uid-mixed-2', 's-$uid-mixed', uid, 'ghost-exercise', 2, 10, 50, mixedStart.toUtc(), rpe: 7),
    setRow('s-$uid-mixed-3', 's-$uid-mixed', uid, 'back-squat', 3, 5, 500, mixedStart.toUtc(), deleted: true),
    setRow('s-$uid-mixed-4', 's-$uid-mixed', uid, 'back-squat', 4, 5, 120, mixedStart.toUtc(), type: SetType.failure),
  ]);
  // Orphans: sets whose session does not exist.
  await db.upsertSet(setRow('orphan-$uid-0', 'missing-session', uid, 'deadlift', 0, 5, 300, localAt(now, 2, 10, 0).toUtc()));
  await db.upsertSet(setRow('orphan-$uid-1', 'missing-session', uid, 'deadlift', 1, 5, 300, localAt(now, 2, 10, 0).toUtc()));

  // A deleted run, large enough to be obvious if it leaked in.
  await cardio(db, uid, 'c-$uid-deleted', Sport.run, localAt(now, 7, 8, 0), 300, 10, meters: 50000, deleted: true);
  // An import with everything an import carries.
  final histogram = encodeHrHistogram({
    for (var bpm = 118; bpm <= 171; bpm++) bpm: 20 + (bpm * 7) % 61,
  });
  await cardio(
    db, uid, 'c-$uid-import', Sport.run, localAt(now, 2, 6, 40), 38, 6,
    meters: 6400.5, source: WorkoutSource.healthkit, externalId: 'HK-0001',
    avgHr: 146, histogram: histogram, zoneMinutes: [4, 9, 14, 8, 3],
    rpeEstimated: true, rpeSource: RpeSource.heartRate, env: SessionEnvironment.treadmill,
    notes: 'Imported — "quoted", with a comma',
  );
  await cardio(
    db, uid, 'c-$uid-import-pace', Sport.run, localAt(now, 16, 7, 5), 44, 7,
    meters: 8100, source: WorkoutSource.healthkit, externalId: 'HK-0002',
    rpeEstimated: true, rpeSource: RpeSource.pace,
  );
  await cardio(
    db, uid, 'c-$uid-import-walk', Sport.other, localAt(now, 15, 12, 0), 41, 2,
    meters: 3100, modality: Modality.walk, source: WorkoutSource.healthkit,
    externalId: 'HK-0003', rpeEstimated: true, rpeSource: RpeSource.assumed,
    type: SessionType.quick,
  );
  // Either side of local midnight: the day a session lands on is the
  // athlete's, not UTC's.
  await cardio(db, uid, 'c-$uid-late', Sport.bike, localAt(now, 1, 23, 45), 30, 5);
  await cardio(db, uid, 'c-$uid-early', Sport.swim, localAt(now, 4, 0, 10), 25, 4, meters: 1000, env: SessionEnvironment.pool);

  // Good wellness today, and an older entry behind it.
  await db.upsertWellness(
    WellnessEntriesCompanion.insert(
      uid: uid, date: localAt(now, 0, 0, 0), sleep: 4, soreness: 2, mood: 4,
      energy: 4, motivation: 5, createdAt: now.toUtc(), updatedAt: now.toUtc(),
      restingHr: const Value(50), hrv: const Value(71), note: const Value('felt fine'),
    ),
  );
  await db.upsertWellness(
    WellnessEntriesCompanion.insert(
      uid: uid, date: localAt(now, 6, 0, 0), sleep: 2, soreness: 4, mood: 3,
      energy: 2, motivation: 3, createdAt: now.toUtc(), updatedAt: now.toUtc(),
    ),
  );

  // Routines and a per-exercise bar: nothing derives from them, but they have
  // to survive the import.
  await db.saveRoutine(
    RoutinesCompanion.insert(
      id: 'r-$uid-a', uid: uid, name: 'Lower A', createdAt: stamp, updatedAt: stamp,
      notes: const Value('heavy day'),
    ),
    [
      RoutineItemsCompanion.insert(id: 'ri-$uid-a0', routineId: 'r-$uid-a', uid: uid, exerciseId: 'back-squat', orderInRoutine: 0, targetSets: const Value(5), targetReps: const Value(5), targetWeight: const Value(120.0)),
      RoutineItemsCompanion.insert(id: 'ri-$uid-a1', routineId: 'r-$uid-a', uid: uid, exerciseId: 'custom-$uid-curl', orderInRoutine: 1),
    ],
  );
  await db.saveRoutine(
    RoutinesCompanion.insert(id: 'r-$uid-gone', uid: uid, name: 'Old Split', createdAt: stamp, updatedAt: stamp),
    [RoutineItemsCompanion.insert(id: 'ri-$uid-g0', routineId: 'r-$uid-gone', uid: uid, exerciseId: 'bench-press', orderInRoutine: 0)],
  );
  await db.softDeleteRoutine('r-$uid-gone', localAt(now, 30, 9, 0).toUtc());
  await db.setExerciseBar(uid, 'deadlift', 25, stamp);
}

/// Nine days in, no profile, slept badly: the thin-denominator case.
Future<void> seedNovice(AppDatabase db, String uid, DateTime now) async {
  final rng = math.Random(7);
  await cardio(db, uid, 'c-$uid-0', Sport.run, localAt(now, 8, 7, 0), 30, 5, meters: 4500);
  for (final (i, d) in [6, 1].indexed) {
    final id = 's-$uid-$i';
    final start = localAt(now, d, 18, 0);
    final sets = <SetsCompanion>[
      ...randomSets(rng, id, uid, 'back-squat', 0, start.toUtc(), 60, 0.01 * i),
    ];
    sets.addAll(randomSets(rng, id, uid, 'romanian-deadlift', sets.length, start.toUtc(), 50, 0.01 * i));
    sets.addAll(randomSets(rng, id, uid, 'pull-up', sets.length, start.toUtc(), 0, 0));
    await strength(db, uid, id, start, 50, 8, sets);
  }
  await cardio(db, uid, 'c-$uid-1', Sport.run, localAt(now, 3, 7, 0), 45, 7, meters: 7000);
  await cardio(db, uid, 'c-$uid-2', Sport.run, localAt(now, 0, 6, 0), 25, 4, meters: 3600);
  await db.upsertWellness(
    WellnessEntriesCompanion.insert(
      uid: uid, date: localAt(now, 1, 0, 0), sleep: 2, soreness: 5, mood: 2,
      energy: 2, motivation: 2, createdAt: now.toUtc(), updatedAt: now.toUtc(),
    ),
  );
}

/// A profile and nothing else: every empty state.
Future<void> seedEmpty(AppDatabase db, String uid, DateTime now) async {
  final stamp = localAt(now, 1, 9, 0).toUtc();
  await db.upsertProfile(
    AthleteProfilesCompanion.insert(
      uid: uid, createdAt: stamp, updatedAt: stamp,
      displayName: const Value('Oracle Empty'),
      baselineSessionsPerWeek: const Value(3),
      baselineMinutesPerSession: const Value(60),
      baselineRpe: const Value(5),
      modalities: Value(TrainedModalities.encode({Sport.swim})),
    ),
  );
}

/// Trained for ten weeks, then stopped five weeks ago: decay, stale wellness,
/// and a dose window with nothing in it.
Future<void> seedLapsed(AppDatabase db, String uid, DateTime now) async {
  final rng = math.Random(99);
  final stamp = localAt(now, 120, 9, 0).toUtc();
  await db.upsertProfile(
    AthleteProfilesCompanion.insert(
      uid: uid, createdAt: stamp, updatedAt: stamp,
      sex: const Value(Sex.female), birthYear: const Value(1988),
    ),
  );
  var n = 0;
  for (var d = 110; d >= 35; d--) {
    if (rng.nextDouble() < 0.5) {
      final sport = [Sport.bike, Sport.swim, Sport.row][rng.nextInt(3)];
      await cardio(db, uid, 'c-$uid-${n++}', sport, localAt(now, d, 6 + rng.nextInt(14), rng.nextInt(60)), 30 + rng.nextInt(90), 3 + rng.nextInt(6));
    }
    if (rng.nextDouble() < 0.2) {
      await strength(db, uid, 's-$uid-${n++}', localAt(now, d, 19, 0), 40 + rng.nextInt(30), 5 + rng.nextInt(4), [], focus: StrengthFocus.values[rng.nextInt(3)]);
    }
  }
  final id = 's-$uid-sets';
  final start = localAt(now, 100, 18, 0);
  await strength(db, uid, id, start, 60, 7, [
    ...randomSets(rng, id, uid, 'bench-press', 0, start.toUtc(), 45, 0),
  ]);
  await db.upsertWellness(
    WellnessEntriesCompanion.insert(
      uid: uid, date: localAt(now, 5, 0, 0), sleep: 1, soreness: 5, mood: 1,
      energy: 1, motivation: 1, createdAt: now.toUtc(), updatedAt: now.toUtc(),
    ),
  );
}

/// An hour's run every single day for two months: the saturation case the
/// usual-dose bar exists for, and a set of declared sports that reaches only
/// some regions.
Future<void> seedRunner(AppDatabase db, String uid, DateTime now) async {
  final stamp = localAt(now, 70, 9, 0).toUtc();
  await db.upsertProfile(
    AthleteProfilesCompanion.insert(
      uid: uid, createdAt: stamp, updatedAt: stamp,
      weekStart: const Value(DateTime.wednesday),
      baselineSessionsPerWeek: const Value(7),
      baselineMinutesPerSession: const Value(60),
      baselineRpe: const Value(6),
      modalities: Value(TrainedModalities.encode({Sport.run})),
    ),
  );
  for (var d = 59; d >= 0; d--) {
    await cardio(db, uid, 'c-$uid-$d', Sport.run, localAt(now, d, 6, 30), 60, 6, meters: 11000);
  }
  await db.upsertWellness(
    WellnessEntriesCompanion.insert(
      uid: uid, date: localAt(now, 2, 0, 0), sleep: 3, soreness: 3, mood: 3,
      energy: 3, motivation: 3, createdAt: now.toUtc(), updatedAt: now.toUtc(),
    ),
  );
}

// ---- reading the app's own providers -----------------------------------------

Future<Map<String, Object?>> dumpUser(AppDatabase db, String uid) async {
  final c = ProviderContainer(
    overrides: [
      databaseProvider.overrideWithValue(db),
      bootstrapUidProvider.overrideWithValue(uid),
    ],
  );
  // Held open so nothing is paused or recomputed mid-read.
  final subs = [
    c.listen(sessionsProvider, (_, _) {}),
    c.listen(strengthSessionsProvider, (_, _) {}),
    c.listen(userSetsProvider, (_, _) {}),
    c.listen(exercisesProvider, (_, _) {}),
    c.listen(allExercisesProvider, (_, _) {}),
    c.listen(profileProvider, (_, _) {}),
    c.listen(latestWellnessProvider, (_, _) {}),
  ];
  final sessions = await c.read(sessionsProvider.future);
  final strengthSessions = await c.read(strengthSessionsProvider.future);
  final sets = await c.read(userSetsProvider.future);
  await c.read(exercisesProvider.future);
  await c.read(allExercisesProvider.future);
  await c.read(profileProvider.future);
  await c.read(latestWellnessProvider.future);

  final perSport = c.read(perSportSeriesProvider);
  final forecast = c.read(interferenceForecastProvider);
  final out = <String, Object?>{
    'uid': uid,
    'counts': {
      'sessions': sessions.length,
      'strengthSessions': strengthSessions.length,
      'sets': sets.length,
    },
    'loadSeries': seriesJson(c.read(loadSeriesProvider)),
    'weeklyLoads': [
      for (final w in c.read(weeklyLoadsProvider))
        {
          'weekStart': ymd(w.weekStart),
          'totalLoad': w.totalLoad,
          'totalDurationMin': w.totalDurationMin,
          'activeDays': w.activeDays,
        },
    ],
    'perSportSeries': {
      for (final e in perSport.entries) e.key.name: seriesJson(e.value),
    },
    'disciplineStatus': {
      for (final e in c.read(disciplineStatusProvider).entries)
        e.key.name: e.value.name,
    },
    'wellnessScore': c.read(wellnessScoreProvider),
    'systemicReadiness': c.read(systemicReadinessProvider).name,
    'trainedSports': [for (final s in c.read(trainedSportsProvider)) s.name],
    'depositCount': c.read(regionDepositsProvider).length,
    'regionDailyLoad': {
      for (final e in c.read(regionDailyLoadProvider).entries)
        e.key.name: dailyJson(e.value),
    },
    'baselineRegionLoad': regionMap(c.read(baselineRegionLoadProvider)),
    'regionalLoadSeries': {
      for (final e in c.read(regionalLoadSeriesProvider).entries)
        e.key.name: seriesJson(e.value),
    },
    'regionVolume': {
      for (final e in c.read(regionVolumeProvider).entries)
        e.key.name: e.value.name,
    },
    'doseSetCount': c.read(doseSetsProvider).length,
    'regionDailyDose': {
      for (final e in c.read(regionDailyDoseProvider).entries)
        e.key.name: dailyJson(e.value),
    },
    'regionDose': regionMap(c.read(regionDoseProvider)),
    'regionUsualDose': regionMap(c.read(regionUsualDoseProvider)),
    'regionFatigue': {
      for (final e in c.read(regionFatigueProvider).entries)
        e.key.name: e.value.name,
    },
    'weeklySetsByRegion': regionMap(c.read(weeklySetsByRegionProvider)),
    'trackedRegions': [
      for (final r in Region.values)
        if (c.read(trackedRegionsProvider).contains(r)) r.name,
    ],
    'forecast': forecastJson(forecast),
  };
  for (final s in subs) {
    s.close();
  }
  c.dispose();
  return out;
}

// ---- direct calls of the pure functions --------------------------------------

List<Map<String, Object?>> buildCases() {
  final cases = <Map<String, Object?>>[];
  void c(String fn, Map<String, Object?> input, Object? out) =>
      cases.add({'fn': fn, 'in': input, 'out': out});
  final rng = math.Random(4242);

  const rests = <int?>[null, 45, 60, 72];
  const maxes = <int?>[null, 150, 185, 201, 50];

  for (final hr in <int?>[null, 0, -5, for (var h = 40; h <= 205; h += 5) h]) {
    for (final rest in rests) {
      for (final max in maxes) {
        c('estimatedRpe', {'avgHeartRate': hr, 'restingHr': rest, 'maxHr': max},
            LoadMath.estimatedRpe(avgHeartRate: hr, restingHr: rest, maxHr: max));
      }
    }
  }
  for (final model in ZoneModel.values) {
    for (final rest in rests) {
      for (final max in maxes) {
        for (var bpm = 38; bpm <= 212; bpm += 3) {
          c('zoneForHeartRate', {'bpm': bpm, 'restingHr': rest, 'maxHr': max, 'model': model.name},
              LoadMath.zoneForHeartRate(bpm, restingHr: rest, maxHr: max, model: model).name);
        }
        for (final zone in IntensityZone.values) {
          final band = LoadMath.zoneBandBpm(zone, restingHr: rest, maxHr: max, model: model);
          c('zoneBandBpm', {'zone': zone.name, 'restingHr': rest, 'maxHr': max, 'model': model.name},
              [band.$1, band.$2]);
        }
      }
    }
  }
  for (var rpe = -1.0; rpe <= 11; rpe += 0.5) {
    c('defaultZone', {'rpe': rpe}, LoadMath.defaultZone(rpe).name);
  }
  for (final ctl in [0.0, -3.0, 0.5, 40.0, 300.0]) {
    for (var ratio = -0.6; ratio <= 0.6; ratio += 0.05) {
      final tsb = ctl <= 0 ? ratio * 100 : ratio * ctl;
      c('formZone', {'tsb': tsb, 'ctl': ctl}, LoadMath.formZone(tsb, ctl).name);
    }
  }
  for (final v in <double?>[null, 0, 0.5, 0.79, 0.8, 1, 1.3, 1.31, 1.5, 1.51, 3]) {
    c('acwrZone', {'acwr': v}, LoadMath.acwrZone(v).name);
  }
  for (final w in [0.0, 20.0, 62.5, 140.0]) {
    for (var reps = -1; reps <= 40; reps++) {
      c('brzycki1rm', {'weight': w, 'reps': reps}, LoadMath.brzycki1rm(w, reps));
    }
  }
  for (final by in <int?>[null, 1900, 1950, 1996, 2026, 2030]) {
    c('maxHrForAge', {'birthYear': by, 'currentYear': 2026},
        LoadMath.maxHrForAge(by, now: DateTime(2026, 6)));
  }
  for (final rest in <int?>[null, 1, 60, 100, 190]) {
    for (final max in <int?>[null, 1, 19, 100, 190]) {
      c('usableHrAnchors', {'restingHr': rest, 'maxHr': max},
          LoadMath.usableHrAnchors(restingHr: rest, maxHr: max));
    }
  }
  for (final s in <int?>[null, -1, 0, 3, 7]) {
    for (final m in <int?>[null, 0, 45]) {
      for (final r in <int?>[null, 0, 6]) {
        c('baselineDailyLoad', {'sessionsPerWeek': s, 'minutesPerSession': m, 'typicalRpe': r},
            LoadMath.baselineDailyLoad(sessionsPerWeek: s, minutesPerSession: m, typicalRpe: r));
      }
    }
  }
  const sportSets = <List<Sport>>[
    [], [Sport.run], [Sport.swim], [Sport.bike, Sport.row], [Sport.strength],
    [Sport.run, Sport.strength], [Sport.strength, Sport.run, Sport.swim],
    [Sport.ruck, Sport.other], Sport.values,
  ];
  for (final sports in sportSets) {
    c('regionsReachableBy', {'sports': [for (final s in sports) s.name]},
        [for (final r in Region.values) if (ModalityRegions.regionsReachableBy(sports.toSet()).contains(r)) r.name]);
    for (final baseline in <double?>[null, 0, -4, 154.28571428571428, 37.5]) {
      c('baselineRegionLoad', {'dailyBaseline': baseline, 'sports': [for (final s in sports) s.name]},
          regionMap(LoadMath.baselineRegionLoad(dailyBaseline: baseline, sports: sports.toSet())));
    }
  }
  for (final m in Modality.values) {
    c('decompose', {'modality': m.name, 'srpe': 371}, regionMap(ModalityRegions.decompose(m, 371).byRegion));
  }
  for (final sport in Sport.values) {
    for (final m in <Modality?>[null, Modality.walk, Modality.upperCardio]) {
      c('forSession', {'sport': sport.name, 'modality': m?.name}, ModalityRegions.forSession(sport, m).name);
    }
    c('paceIsMeaningfulFor', {'sport': sport.name}, paceIsMeaningfulFor(sport));
  }
  for (final r in Region.values) {
    c('atlAlphaFor', {'region': r.name}, ModalityRegions.atlAlphaFor(r));
    for (final lt in LoadingType.values) {
      c('strengthProfileFor', {'region': r.name, 'loadingType': lt.name},
          regionMap(ModalityRegions.strengthProfileFor(r, loadingType: lt).multipliers));
    }
    if (r != Region.systemic) {
      c('steadyStateFactor', {'region': r.name}, MuscleDose.steadyStateFactor(r));
      for (var d = -1; d <= 12; d++) {
        c('decay', {'region': r.name, 'daysAgo': d}, MuscleDose.decay(r, d));
      }
      c('usualResidual', {'region': r.name, 'usualDaily': 1.375}, MuscleDose.usualResidual(r, 1.375));
    }
  }
  for (final f in StrengthFocus.values) {
    c('profileForFocus', {'focus': f.name}, regionMap(ModalityRegions.profileForFocus(f).multipliers));
  }
  for (final t in SetType.values) {
    c('effortWeightFor', {'setType': t.name}, ModalityRegions.effortWeightFor(t));
    for (final rpe in <int?>[null, 0, 1, 4, 5, 6, 7, 8, 9, 10, 12]) {
      c('effortFactor', {'rpe': rpe, 'setType': t.name}, MuscleDose.effortFactor(rpe, t));
    }
  }
  for (final best in <double?>[null, 0, -10, 100, 142.5]) {
    for (final w in [0.0, 40.0, 60.0, 75.0, 90.0, 100.0, 130.0]) {
      for (final reps in [0, 1, 3, 5, 8, 12, 13, 20]) {
        c('intensityFactor', {'weight': w, 'reps': reps, 'bestE1rm': best},
            MuscleDose.intensityFactor(weight: w, reps: reps, bestE1rm: best));
      }
    }
  }
  for (final recent in [true, false]) {
    for (final usual in [0.0, 2.0, 4.0, 9.5, 20.0]) {
      for (final wellness in <double?>[null, 0.2, 0.4, 0.41, 0.9]) {
        for (final res in [0.0, 1.0, 1.99, 2.0, 4.99, 5.0, 9.99, 10.0, 12.0, 23.75, 47.5, 60.0]) {
          c('bandFor', {'residualHse': res, 'trainedRecently': recent, 'usualHse': usual, 'wellnessScore': wellness},
              MuscleDose.bandFor(residualHse: res, trainedRecently: recent, usualHse: usual, wellnessScore: wellness).name);
        }
      }
    }
  }
  for (final recent in [true, false]) {
    for (final established in [true, false]) {
      for (final wellness in <double?>[null, 0.3, 0.8]) {
        for (final ctl in [0.0, 50.0]) {
          for (var ratio = -0.5; ratio <= 0.4; ratio += 0.05) {
            final tsb = ratio * 50;
            c('regionFatigue', {'tsb': tsb, 'ctl': ctl, 'trainedRecently': recent, 'historyEstablished': established, 'wellnessScore': wellness},
                LoadMath.regionFatigue(tsb: tsb, ctl: ctl, trainedRecently: recent, historyEstablished: established, wellnessScore: wellness).name);
          }
        }
      }
    }
  }
  for (final enough in [true, false]) {
    for (final acwr in <double?>[null, 0.6, 1.1, 1.6]) {
      for (final wellness in <double?>[null, 0.4, 0.7]) {
        for (final mono in <double?>[null, 1.2, 2.0]) {
          for (final ratio in [-0.4, -0.2, 0.0, 0.1, 0.3]) {
            c('systemicReadiness', {'tsb': ratio * 80, 'ctl': 80.0, 'hasEnoughData': enough, 'acwr': acwr, 'wellnessScore': wellness, 'monotony': mono},
                LoadMath.systemicReadiness(tsb: ratio * 80, ctl: 80, hasEnoughData: enough, acwr: acwr, wellnessScore: wellness, monotony: mono).name);
          }
        }
      }
    }
  }
  for (final touched in [true, false]) {
    for (var days = -1; days <= 5; days++) {
      c('regionVolume', {'everTouched': touched, 'sessionDaysInWindow': days},
          LoadMath.regionVolume(everTouched: touched, sessionDaysInWindow: days).name);
    }
  }
  for (var i = 0; i < 40; i++) {
    final sleep = 1 + rng.nextInt(5), soreness = 1 + rng.nextInt(5), mood = 1 + rng.nextInt(5);
    final energy = 1 + rng.nextInt(5), motivation = 1 + rng.nextInt(5);
    c('wellnessScore', {'sleep': sleep, 'soreness': soreness, 'mood': mood, 'energy': energy, 'motivation': motivation},
        LoadMath.wellnessScore(sleep: sleep, soreness: soreness, mood: mood, energy: energy, motivation: motivation));
  }
  for (var i = 0; i < 30; i++) {
    final loads = [for (var k = 0; k < 1 + rng.nextInt(9); k++) rng.nextDouble() < 0.3 ? 0.0 : rng.nextInt(600).toDouble()];
    c('monotony', {'loads': loads}, LoadMath.monotony(loads));
    c('strain', {'loads': loads}, LoadMath.strain(loads));
  }
  c('monotony', {'loads': <double>[]}, LoadMath.monotony([]));
  c('monotony', {'loads': [5.0, 5.0, 5.0]}, LoadMath.monotony([5, 5, 5]));
  for (final pair in [[0.0, 100.0], [200.0, 260.0], [300.0, 0.0]]) {
    c('rampRatePercent', {'previous': pair[0], 'current': pair[1]}, LoadMath.rampRatePercent(pair[0], pair[1]));
  }

  // Weeks, for every choice of first day, across a year boundary.
  for (var first = DateTime.monday; first <= DateTime.sunday; first++) {
    for (var d = 0; d < 21; d++) {
      final day = DateTime(2026, 12, 20 + d);
      c('startOfWeek', {'day': ymd(day), 'firstDayOfWeek': first},
          ymd(LoadMath.startOfWeek(day, firstDayOfWeek: first)));
    }
  }

  // Heart-rate series, with distinct timestamps so sort order is unambiguous.
  for (var i = 0; i < 40; i++) {
    final from = DateTime.utc(2026, 9, 1, 6).add(Duration(minutes: rng.nextInt(600)));
    final minutes = 5 + rng.nextInt(90);
    final to = from.add(Duration(minutes: minutes, seconds: rng.nextInt(60)));
    final count = i == 0 ? 0 : 1 + rng.nextInt(60);
    final offsets = <int>{};
    while (offsets.length < count) {
      offsets.add(rng.nextInt(minutes * 60 * 1000 + 60000) - 30000);
    }
    final samples = [
      for (final o in offsets) (at: from.add(Duration(milliseconds: o)), bpm: 70 + rng.nextInt(120)),
    ];
    final rest = rests[rng.nextInt(rests.length)];
    final max = maxes[rng.nextInt(maxes.length)];
    final model = ZoneModel.values[rng.nextInt(2)];
    final histogram = LoadMath.hrHistogram(samples, from: from, to: to);
    final zones = LoadMath.zonesFromHistogram(histogram, totalMinutes: minutes, restingHr: rest, maxHr: max, model: model);
    final tiz = LoadMath.timeInZone(samples, from: from, to: to, restingHr: rest, maxHr: max, model: model);
    final encoded = encodeHrHistogram(histogram);
    c('heartRateSeries', {
      'samples': [for (final s in samples) {'at': s.at.millisecondsSinceEpoch, 'bpm': s.bpm}],
      'from': from.millisecondsSinceEpoch, 'to': to.millisecondsSinceEpoch,
      'totalMinutes': minutes, 'restingHr': rest, 'maxHr': max, 'model': model.name,
    }, {
      'histogram': {for (final k in histogram.keys.toList()..sort()) '$k': histogram[k]},
      'average': LoadMath.averageFromHistogram(histogram),
      'zones': {for (final z in IntensityZone.values) if (zones.containsKey(z)) z.name: zones[z]},
      'timeInZone': {for (final z in IntensityZone.values) if (tiz.containsKey(z)) z.name: tiz[z]},
      'encoded': encoded,
      'decoded': {for (final e in decodeHrHistogram(encoded).entries) '${e.key}': e.value},
    });
  }
  for (final raw in <String?>[null, '', '132:180,133:240', '133:240,132:180,132:20', 'x:1,5:y,:3,7:,0:9,9:0,-4:8,150:60', '150:60,,151:30']) {
    c('decodeHrHistogram', {'encoded': raw},
        [for (final e in decodeHrHistogram(raw).entries) [e.key, e.value]]);
  }
  for (final raw in <String?>[null, '', '  ', 'run', 'strength,run', 'run, swim ,nonsense', 'nonsense', 'other,ruck,row,bike']) {
    final decoded = TrainedModalities.decode(raw);
    c('decodeTrainedSports', {'raw': raw}, decoded == null ? null : [for (final s in decoded) s.name]);
    c('decodeTrainedSportsOrAll', {'raw': raw}, [for (final s in TrainedModalities.decodeOrAll(raw)) s.name]);
    if (decoded != null) c('encodeTrainedSports', {'sports': [for (final s in decoded) s.name]}, TrainedModalities.encode(decoded));
  }

  // Pace.
  for (final dur in [0, 1, 27, 45, 200]) {
    for (final m in <double?>[null, 0, 183, 3100, 8000, 42195, 900000]) {
      c('speedMps', {'durationMin': dur, 'meters': m}, speedMps(durationMin: dur, meters: m));
    }
  }
  for (var i = 0; i < 40; i++) {
    final speeds = [for (var k = 0; k < rng.nextInt(24); k++) 1.5 + rng.nextDouble() * 3.5];
    c('paceReferenceSpeed', {'speeds': speeds}, paceReferenceSpeed(speeds));
  }
  for (final ref in [0.0, -1.0, 3.2, 4.4]) {
    for (var s = 0.4; s <= 6.0; s += 0.137) {
      c('estimatedRpeFromPace', {'speedMps': s, 'referenceSpeedMps': ref},
          estimatedRpeFromPace(speedMps: s, referenceSpeedMps: ref));
    }
  }
  for (final hr in <int?>[null, 0, 80, 95, 100, 117, 118, 140]) {
    for (final speed in <double?>[null, 0.11, 0.4, 0.89, 1.89, 1.9, 2.79, 2.8, 4.0]) {
      for (final rest in <int?>[null, 50]) {
        for (final max in <int?>[null, 190, 40]) {
          c('costModalityForRun', {'speedMps': speed, 'avgHeartRate': hr, 'restingHr': rest, 'maxHr': max},
              costModalityForRun(speedMps: speed, avgHeartRate: hr, restingHr: rest, maxHr: max)?.name);
        }
      }
    }
  }

  // Strength sessions decomposed through the library's own lookup tables.
  final bodyweightIds = {for (final e in exerciseLibrary) if (e.category == ExerciseCategory.bodyweight) e.id};
  final ids = [
    ...exerciseAssistedFraction.keys, ...exerciseLoadEquivalence.keys, ...exerciseBodyweightFraction.keys,
    ...exerciseRegionOverrides.keys, for (final e in exerciseLibrary) e.id, 'unknown-lift',
  ];
  SetLoad randomSet() {
    final id = ids[rng.nextInt(ids.length)];
    final def = _defs[id];
    return (
      exerciseId: id,
      region: def?.region ?? Region.values[rng.nextInt(Region.values.length)],
      loadingType: def?.loadingType ?? LoadingType.values[rng.nextInt(2)],
      setType: SetType.values[rng.nextInt(SetType.values.length)],
      reps: rng.nextDouble() < 0.1 ? 0 : rng.nextInt(70),
      weight: rng.nextDouble() < 0.3 ? 0.0 : (rng.nextInt(400) / 2),
      rpe: rng.nextDouble() < 0.4 ? null : 1 + rng.nextInt(10),
    );
  }
  Map<String, Object?> setJson(SetLoad s) => {
    'exerciseId': s.exerciseId, 'region': s.region.name, 'loadingType': s.loadingType.name,
    'setType': s.setType.name, 'reps': s.reps, 'weight': s.weight, 'rpe': s.rpe,
  };
  for (var i = 0; i < 120; i++) {
    final sets = [for (var k = 0; k < (i == 0 ? 0 : 1 + rng.nextInt(14)); k++) randomSet()];
    final allEmpty = i == 1;
    final list = allEmpty ? [for (final s in sets) (exerciseId: s.exerciseId, region: s.region, loadingType: s.loadingType, setType: s.setType, reps: 0, weight: s.weight, rpe: s.rpe)] : sets;
    final bodyweight = [75.0, 82.5, 0.0, -10.0, 58.0][rng.nextInt(5)];
    final srpe = 60 + rng.nextInt(700);
    final focus = <StrengthFocus?>[null, ...StrengthFocus.values][rng.nextInt(4)];
    final withLookups = i % 5 != 4;
    final load = withLookups
        ? ModalityRegions.breakdownForStrengthSession(
            srpe: srpe, focus: focus, sets: list,
            profileOverride: (id) => exerciseRegionOverrides[id],
            bodyweightFractionFor: (id) => exerciseBodyweightFraction[id],
            loadEquivalenceFor: (id) => exerciseLoadEquivalence[id],
            assistedFractionFor: (id) => exerciseAssistedFraction[id],
            isBodyweightFor: bodyweightIds.contains,
            bodyweightKg: bodyweight,
          )
        : ModalityRegions.breakdownForStrengthSession(srpe: srpe, focus: focus, sets: list);
    c('breakdownForStrengthSession', {
      'srpe': srpe, 'focus': focus?.name, 'sets': [for (final s in list) setJson(s)],
      'bodyweightKg': withLookups ? bodyweight : null, 'withLookups': withLookups,
    }, regionMap(load.byRegion));
  }

  // The dose one set deposits, and the prior-best stamping that feeds it.
  for (var i = 0; i < 150; i++) {
    final s = randomSet();
    final best = rng.nextDouble() < 0.3 ? null : 20 + rng.nextDouble() * 180;
    final dose = MuscleDose.setDose(
      (date: DateTime(2026, 9, 1), exerciseId: s.exerciseId, region: s.region, loadingType: s.loadingType, setType: s.setType, reps: s.reps, weight: s.weight, rpe: s.rpe, priorBestE1rm: best),
      profileOverride: i.isEven ? (id) => exerciseRegionOverrides[id] : null,
    );
    c('setDose', {...setJson(s), 'priorBestE1rm': best, 'withOverride': i.isEven}, regionMap(dose));
  }
  for (var i = 0; i < 20; i++) {
    final few = ['back-squat', 'bench-press', 'pull-up', 'assisted-pull-up', 'deadlift'];
    final sets = <DoseSet>[];
    for (var k = 0; k < 40; k++) {
      final id = few[rng.nextInt(few.length)];
      sets.add((
        date: DateTime(2026, 8, 1 + rng.nextInt(20), 6 + rng.nextInt(14), k),
        exerciseId: id, region: _defs[id]!.region, loadingType: _defs[id]!.loadingType,
        setType: SetType.values[rng.nextInt(SetType.values.length)],
        reps: rng.nextInt(16), weight: rng.nextDouble() < 0.1 ? 0.0 : 40.0 + rng.nextInt(120),
        rpe: null, priorBestE1rm: null,
      ));
    }
    final excluded = {'pull-up', 'assisted-pull-up'};
    final stamped = MuscleDose.withPriorBests(sets, excludeIds: excluded);
    c('withPriorBests', {
      'sets': [for (final s in sets) {...setJson((exerciseId: s.exerciseId, region: s.region, loadingType: s.loadingType, setType: s.setType, reps: s.reps, weight: s.weight, rpe: s.rpe)), 'day': ymd(s.date)}],
      'excludeIds': excluded.toList(),
    }, {
      for (final s in stamped) '${s.exerciseId}|${ymd(s.date)}': s.priorBestE1rm,
    });
  }
  for (var i = 0; i < 30; i++) {
    final load = RegionLoad({
      for (final r in Region.values) if (rng.nextDouble() < 0.6) r: rng.nextDouble() < 0.15 ? 0.0 : rng.nextDouble() * 400,
    });
    c('loadDose', {'load': regionMap(load.byRegion)}, regionMap(MuscleDose.loadDose(load)));
  }
  for (final profile in [
    ...ModalityRegions.strengthCostByRegion.values, ...ModalityRegions.isolationCostByRegion.values,
    ...exerciseRegionOverrides.values, const RegionProfile({Region.systemic: 0.9}), const RegionProfile({}),
  ]) {
    c('creditFor', {'profile': regionMap(profile.multipliers)}, regionMap(WeeklyVolume.creditFor(profile)));
  }

  // The forecast's sentences, for many band maps.
  final bands = RegionFatigue.values;
  final maps = <Map<Region, RegionFatigue>>[
    {},
    for (final b in bands) {for (final r in Region.values) r: b},
    for (final r in Region.values) for (final b in [RegionFatigue.medium, RegionFatigue.high]) {r: b},
    for (final r in Region.values) {for (final o in Region.values) o: o == r ? RegionFatigue.light : RegionFatigue.medium},
    for (var i = 0; i < 150; i++) {for (final r in Region.values) if (rng.nextDouble() < 0.85) r: bands[rng.nextInt(bands.length)]},
  ];
  for (final (i, m) in maps.indexed) {
    final tracked = i % 3 == 0 ? null : {for (final r in Region.values) if (rng.nextDouble() < 0.5) r};
    final hasTraining = i % 7 != 0;
    c('buildForecast', {
      'fatigue': {for (final e in m.entries) e.key.name: e.value.name},
      'hasTraining': hasTraining,
      'tracked': tracked == null ? null : [for (final r in tracked) r.name],
    }, forecastJson(InterferenceForecast.from(m, hasTraining: hasTraining, tracked: tracked)));
  }
  c('disclaimer', {}, InterferenceForecast.disclaimer);

  // ---- the strength logger's helpers ----------------------------------------

  // Plate math.
  const plateSets = <List<double>>[
    PlateMath.metricPlatesKg, PlateMath.imperialPlatesLb, PlateMath.imperialLadderLb,
    [25, 20], [20], [1.25], [2.5, 1.25, 0.5], [], [10, 10, -5, 0, 2.5],
    [20.4116565, 11.33980925, 4.5359237, 2.26796185],
  ];
  for (final plates in plateSets) {
    for (final bar in [0.0, 7.0, 15.0, 20.0, 20.4116565, 45.0, -1.0]) {
      for (final target in [bar - 5, bar - 0.0005, bar - 0.002, bar, bar + 0.004, bar + 0.4, bar + 2.5, 60.0, 61.0, 100.0, 102.5, 142.5, 225.0, 317.3, 500.0]) {
        final s = PlateMath.solve(target: target, bar: bar, plates: plates);
        c('solvePlates', {'target': target, 'bar': bar, 'plates': plates},
            s == null ? null : {'perSide': s.perSide, 'achieved': s.achieved, 'target': s.target, 'exact': s.exact});
      }
    }
    c('sanitizePlates', {'plates': plates}, PlateMath.sanitize(plates));
    c('encodePlates', {'plates': plates}, PlateMath.encode(plates));
  }
  c('encodePlates', {'plates': null}, PlateMath.encode(null));
  for (final encoded in <String?>[
    null, '', '25,20,15', ' 20 , 2.5,abc,,1.25', '0x10,1e1,.5,5.', '-5,0', '20,20.0,20.00',
    'NaN,Infinity,10', '20.4116565,11.33980925', '+5,1E1,2e-1,1.5e', '5 5,٣',
  ]) {
    c('decodePlates', {'encoded': encoded}, PlateMath.decode(encoded));
  }

  // Exercise search.
  const queries = [
    '', 'bench', 'row', 'rdl', 'ohp', 'sit up', 'farmers', 'captains chair', 'bicep', 'back',
    'arm', 'leg', 'squat', 'pull', 't bar', 'dead', 'curl', 'press', 'xyz', 'BENCH PRESS',
    "farmer's", 'ch', 'full', 'lower', 'fly', 'db',
  ];
  for (final q in [...queries, 'Sit-Up', 'Captain\u2019s  Chair!!', '  ', 'T-Bar Row']) {
    c('normaliseForSearch', {'s': q}, normaliseForSearch(q));
  }
  for (final e in exerciseLibrary) {
    c('normaliseForSearch', {'s': e.name}, normaliseForSearch(e.name));
    final aliases = exerciseAliases[e.id] ?? const <String>[];
    for (final q in queries) {
      c('matchScore', {'name': e.name, 'query': q, 'aliases': aliases, 'group': exerciseRegionLabel(e.region)},
          matchScore(e.name, q, aliases: aliases, group: exerciseRegionLabel(e.region)));
      if (q.length == 3) {
        c('matchScore', {'name': e.name, 'query': q, 'aliases': const <String>[], 'group': null}, matchScore(e.name, q));
      }
    }
  }
  for (final region in Region.values) {
    c('exerciseRegionLabel', {'region': region.name}, exerciseRegionLabel(region));
  }
  for (var round = 0; round < 3; round++) {
    final lastUsed = <String, int>{
      for (final e in exerciseLibrary)
        if (rng.nextDouble() < 0.3) e.id: 1760000000000 + rng.nextInt(6) * 86400000,
    };
    for (final q in queries) {
      final ranked = rankExercises(
        exerciseLibrary, q,
        nameOf: (e) => e.name,
        lastUsedOf: (e) => lastUsed[e.id] == null ? null : DateTime.fromMillisecondsSinceEpoch(lastUsed[e.id]!),
        aliasesOf: (e) => exerciseAliases[e.id] ?? const <String>[],
        groupOf: (e) => exerciseRegionLabel(e.region),
      );
      c('rankExercises', {'query': q, 'lastUsed': lastUsed, 'full': true}, [for (final e in ranked) e.id]);
    }
  }
  for (final q in queries) {
    final ranked = rankExercises(exerciseLibrary, q, nameOf: (e) => e.name);
    c('rankExercises', {'query': q, 'lastUsed': const <String, int>{}, 'full': false}, [for (final e in ranked) e.id]);
  }

  // Lift history.
  Map<String, Object?>? recordJson(LiftRecord? r) =>
      r == null ? null : {'valueKg': r.valueKg, 'dateMs': r.date.millisecondsSinceEpoch, 'reps': r.reps};
  Map<String, Object?> entryJson(LiftEntry e) => {
    'sessionId': e.sessionId,
    'startMs': e.start.millisecondsSinceEpoch,
    'sets': [for (final s in e.sets) {'reps': s.reps, 'weightKg': s.weightKg, 'rpe': s.rpe, 'type': s.type.name}],
  };
  Map<String, Object?> recordsJson(LiftRecords r) => {
    'heaviest': recordJson(r.heaviest),
    'bestE1rm': recordJson(r.bestE1rm),
    'bestSetVolume': recordJson(r.bestSetVolume),
    'bestSessionVolume': recordJson(r.bestSessionVolume),
    'sessions': r.sessions,
    'workingSets': r.workingSets,
    'totalVolumeKg': r.totalVolumeKg,
  };
  const lifts = ['back-squat', 'bench-press', 'pull-up', 'plank'];
  final historyBase = DateTime.utc(2026).millisecondsSinceEpoch;
  for (var round = 0; round < 60; round++) {
    final sessionCount = round == 0 ? 0 : 1 + rng.nextInt(14);
    final starts = <String, DateTime>{
      for (var s = 0; s < sessionCount; s++)
        // Some sessions share a start instant on purpose.
        's$s': DateTime.fromMillisecondsSinceEpoch(
          historyBase + rng.nextInt(40) * 86400000 + (rng.nextDouble() < 0.3 ? 0 : rng.nextInt(86400) * 1000),
        ),
    };
    final heavy = round % 4 == 3;
    final sets = <HistorySet>[
      for (var i = 0; i < (round == 1 ? 0 : rng.nextInt(120)); i++)
        (
          sessionId: rng.nextDouble() < 0.05 ? 'orphan' : 's${rng.nextInt(math.max(sessionCount, 1))}',
          exerciseId: lifts[rng.nextInt(lifts.length)],
          order: i,
          reps: rng.nextInt(heavy ? 8 : 22),
          weightKg: rng.nextDouble() < 0.15 ? 0.0 : rng.nextInt(80) * 2.5,
          rpe: rng.nextDouble() < 0.4 ? 5 + rng.nextInt(6) : null,
          type: rng.nextDouble() < 0.6 ? SetType.working : SetType.values[rng.nextInt(SetType.values.length)],
        ),
    ]..shuffle(rng);
    final input = {
      'sets': [
        for (final s in sets)
          {'sessionId': s.sessionId, 'exerciseId': s.exerciseId, 'order': s.order, 'reps': s.reps, 'weightKg': s.weightKg, 'rpe': s.rpe, 'type': s.type.name},
      ],
      'sessionStarts': {for (final e in starts.entries) e.key: e.value.millisecondsSinceEpoch},
    };
    c('lastPerformedByExercise', input, {
      for (final e in LiftHistory.lastPerformedByExercise(sets: sets, sessionStarts: starts).entries) e.key: entryJson(e.value),
    });
    for (final lift in lifts) {
      final history = LiftHistory.forExercise(sets: sets, sessionStarts: starts, exerciseId: lift);
      final last = LiftHistory.lastPerformance(history);
      c('liftHistory', {...input, 'exerciseId': lift}, {
        'history': [for (final e in history) entryJson(e)],
        'last': last == null ? null : entryJson(last),
        for (final bw in [false, true]) ...{
          'records.$bw': recordsJson(LiftHistory.records(history, isBodyweight: bw)),
          'repMaxes.$bw': [
            for (final e in LiftHistory.repMaxes(history, isBodyweight: bw).entries) {'key': e.key, ...recordJson(e.value)!},
          ],
          'e1rmSeries.$bw': [
            for (final p in LiftHistory.e1rmSeries(history, isBodyweight: bw))
              {'dateMs': p.date.millisecondsSinceEpoch, 'e1rmKg': p.e1rmKg},
          ],
        },
      });
    }
  }
  for (final type in SetType.values) {
    c('isWorkingSet', {'type': type.name}, LiftHistory.isWorkingSet(type));
  }

  // Session RPE.
  for (var round = 0; round < 400; round++) {
    final tagShare = const [0.0, 0.3, 1.0][round % 3];
    final sets = <RpeSet>[
      for (var i = 0; i < rng.nextInt(9); i++)
        (
          exerciseId: lifts[rng.nextInt(lifts.length)],
          reps: rng.nextInt(18),
          weightKg: rng.nextDouble() < 0.1 ? 0.0 : 20 + rng.nextInt(60) * 2.5,
          rpe: rng.nextDouble() < tagShare ? 1 + rng.nextInt(10) : null,
          type: rng.nextDouble() < 0.7 ? SetType.working : SetType.values[rng.nextInt(SetType.values.length)],
        ),
    ];
    final bests = <String, double>{
      for (final l in lifts)
        if (rng.nextDouble() < 0.7) l: rng.nextDouble() < 0.1 ? 0.0 : 60 + rng.nextDouble() * 140,
    };
    final e = SessionRpeEstimator.estimate(sets, bestE1rmKg: bests);
    c('estimateSessionRpe', {
      'sets': [for (final s in sets) {'exerciseId': s.exerciseId, 'reps': s.reps, 'weightKg': s.weightKg, 'rpe': s.rpe, 'type': s.type.name}],
      'bestE1rmKg': bests,
    }, {'rpe': e.rpe, 'source': e.source.name});
  }

  // The intensity path on its own: one single at a known share of the best.
  for (var share = 0.70; share <= 1.05; share += 0.0025) {
    for (final reps in [1, 5]) {
      final sets = <RpeSet>[(exerciseId: 'back-squat', reps: reps, weightKg: share * 100, rpe: null, type: SetType.working)];
      final best = LoadMath.brzycki1rm(100, reps);
      final e = SessionRpeEstimator.estimate(sets, bestE1rmKg: {'back-squat': best});
      c('estimateSessionRpe', {
        'sets': [{'exerciseId': 'back-squat', 'reps': reps, 'weightKg': share * 100, 'rpe': null, 'type': 'working'}],
        'bestE1rmKg': {'back-squat': best},
      }, {'rpe': e.rpe, 'source': e.source.name});
    }
  }

  // Session volume and the duration floors.
  VolumeSetInput volumeSet() => (
    reps: rng.nextInt(70) - 2,
    weightKg: rng.nextDouble() < 0.25 ? 0.0 : rng.nextInt(90) * 2.5,
    type: SetType.values[rng.nextInt(SetType.values.length)],
    isBodyweight: rng.nextBool(),
    bodyweightFraction: const [1.0, 0.65, 0.3][rng.nextInt(3)],
    assistedFraction: rng.nextDouble() < 0.2 ? const [1.0, 0.95][rng.nextInt(2)] : null,
  );
  Map<String, Object?> volumeJson(VolumeSetInput s) => {
    'reps': s.reps, 'weightKg': s.weightKg, 'type': s.type.name, 'isBodyweight': s.isBodyweight,
    'bodyweightFraction': s.bodyweightFraction, 'assistedFraction': s.assistedFraction,
  };
  const bodyweights = <double?>[null, 0, -3, 62.5, 90];
  for (var round = 0; round < 500; round++) {
    final set = volumeSet();
    final bw = bodyweights[rng.nextInt(bodyweights.length)];
    c('kgMoved', {'set': volumeJson(set), 'bodyweightKg': bw}, SessionVolume.kgMoved(set, bodyweightKg: bw));
  }
  for (var round = 0; round < 80; round++) {
    final sets = [for (var i = 0; i < rng.nextInt(14); i++) volumeSet()];
    final bw = bodyweights[rng.nextInt(bodyweights.length)];
    c('totalKgMoved', {'sets': [for (final s in sets) volumeJson(s)], 'bodyweightKg': bw}, SessionVolume.total(sets, bodyweightKg: bw));
    c('impossibleBelowMinutes', {'sets': [for (final s in sets) volumeJson(s)]}, SessionVolume.impossibleBelowMinutes(sets));
  }
  for (var n = -1; n <= 40; n++) {
    c('suggestedMinutes', {'workingSets': n}, SessionVolume.suggestedMinutes(n));
    c('doubtfulBelowMinutes', {'workingSets': n}, SessionVolume.doubtfulBelowMinutes(n));
  }
  for (final kg in [0.0, 0.4, 0.5, -0.4, 999.5, 1680.0, 12345.6, 45359.2, 45359.3, 99999.4, 99999.5, 100000.0, 250000.0, 1234567.8, 907184.0, -1500.0]) {
    for (final metric in [true, false]) {
      c('formatVolume', {'kg': kg, 'metric': metric}, SessionVolume.format(kg, metric: metric));
    }
  }
  return cases;
}

// ---- the library -------------------------------------------------------------

Map<String, Object?> libraryJson() => {
  'library': [
    for (final e in exerciseLibrary)
      {
        'id': e.id,
        'name': e.name,
        'region': e.region.name,
        'category': e.category.name,
        'loadingType': e.loadingType.name,
        'primaryMuscle': e.primaryMuscle,
        'isUnilateral': e.isUnilateral,
      },
  ],
  'aliases': exerciseAliases,
  'loadEquivalence': exerciseLoadEquivalence,
  'bodyweightFraction': exerciseBodyweightFraction,
  'assistedFraction': exerciseAssistedFraction,
  'regionOverrides': {
    for (final e in exerciseRegionOverrides.entries)
      e.key: regionMap(e.value.multipliers),
  },
};

// ---- entry point -------------------------------------------------------------

void main() {
  final env = Platform.environment;
  final outDir = env['ORACLE_OUT'];
  final timeZone = env['ORACLE_TZ'];

  test('write the oracle outputs', () async {
    if (outDir == null || timeZone == null) {
      fail('Run this through oracle/run.mjs (ORACLE_OUT and ORACLE_TZ unset).');
    }
    const pretty = JsonEncoder.withIndent(' ');
    Map<String, Object?> meta(DateTime now, AppDatabase db) => {
      'nowMs': now.millisecondsSinceEpoch,
      'today': ymd(now),
      'timeZone': timeZone,
      'utcOffsetMinutes': now.timeZoneOffset.inMinutes,
      'schemaVersion': db.schemaVersion,
      'flutterRepoCommit': env['ORACLE_COMMIT'],
    };

    final backup = env['ORACLE_BACKUP'];
    if (backup != null && backup.isNotEmpty) {
      // A real backup: work on a copy, since opening it may migrate it.
      final copy = File('$outDir/real.sqlite');
      await File(backup).copy(copy.path);
      final db = AppDatabase(NativeDatabase(copy));
      await db.ensureOpened();
      final now = DateTime.now();
      final uids = <String>{};
      for (final table in ['sessions', 'strength_sessions', 'athlete_profiles']) {
        final rows = await db.customSelect('SELECT DISTINCT uid FROM $table').get();
        uids.addAll([for (final r in rows) r.read<String>('uid')]);
      }
      final users = [for (final uid in uids.toList()..sort()) await dumpUser(db, uid)];
      expect(ymd(DateTime.now()), ymd(now), reason: 'crossed midnight mid-run');
      File('$outDir/golden.real.json').writeAsStringSync(pretty.convert({'meta': meta(now, db), 'users': users}));
      await db.close();
      print('ORACLE real backup: ${users.length} athlete(s)');
      return;
    }

    final file = File('$outDir/fixture.sqlite');
    if (file.existsSync()) file.deleteSync();
    final db = AppDatabase(NativeDatabase(file));
    await db.ensureOpened();
    await db.seedExercises(exerciseLibraryRows());

    final now = DateTime.now();
    await seedHybrid(db, 'oracle-hybrid', now);
    await seedNovice(db, 'oracle-novice', now);
    await seedEmpty(db, 'oracle-empty', now);
    await seedLapsed(db, 'oracle-lapsed', now);
    await seedRunner(db, 'oracle-runner', now);

    final users = [
      for (final uid in ['oracle-hybrid', 'oracle-novice', 'oracle-empty', 'oracle-lapsed', 'oracle-runner'])
        await dumpUser(db, uid),
    ];
    expect(ymd(DateTime.now()), ymd(now), reason: 'crossed midnight mid-run');

    final tableCounts = <String, int>{};
    for (final table in [
      'sessions', 'athlete_profiles', 'sport_thresholds', 'wellness_entries', 'exercises',
      'strength_sessions', 'sets', 'routines', 'routine_items', 'exercise_bars',
    ]) {
      final row = await db.customSelect('SELECT COUNT(*) AS n FROM $table').getSingle();
      tableCounts[table] = row.read<int>('n');
    }
    final version = await db.customSelect('PRAGMA user_version').getSingle();
    await db.close();

    File('$outDir/golden.json').writeAsStringSync(
      pretty.convert({
        'meta': {...meta(now, db), 'userVersion': version.data.values.first, 'tableCounts': tableCounts},
        'users': users,
      }),
    );
    final cases = buildCases();
    File('$outDir/cases.json').writeAsStringSync(pretty.convert(cases));
    File('$outDir/library.json').writeAsStringSync(pretty.convert(libraryJson()));
    print('ORACLE fixture: ${users.length} athletes, ${cases.length} cases, $tableCounts');
  }, timeout: const Timeout(Duration(minutes: 5)));
}
