# Architecture

This covers how the code is laid out, how a workout gets saved, how a Garmin sync works, and the rules that are easy to break.

## Layout

Dependencies point inward, toward `core`.

| Folder | What it holds |
|---|---|
| `src/lib/core/` | Pure TypeScript with no Node, database, Svelte or clock. It runs on the server and in the browser. |
| `src/lib/core/load/` | The training model: load, fatigue, recovery and the sentences on Today. |
| `src/lib/core/pipeline.ts` | `derive(log, nowMs)` turns one athlete's rows into everything the app shows about them. |
| `src/lib/logger/` | The strength logger: the draft, the outbox and the screens. |
| `src/lib/server/` | The database, the Garmin sync, and the clients for food lookup and the AI model. |
| `src/routes/api/` | The JSON API. |
| `src/service-worker/` | Keeps the app's shell on the phone. It never stores anything about the athlete. |
| `oracle/` | Runs the original Flutter app's code to produce the golden files in `tests/golden/`. |

The Flutter app is private, so the oracle cannot be rerun from this repository alone. Its output is checked in, and that is all the tests need.

## How a workout gets saved

1. Every change to the session is written to the phone's storage as it happens.
2. Finish moves the session to an outbox. Its ID was created when it started.
3. The outbox is sent in order. The server treats a second arrival of the same ID as a repeat, so a retry is safe.
4. An entry leaves the outbox only when the server's own JSON says `ok`. A timeout or a proxy's error page means "try again later". A refusal is kept and shown.
5. Until then, queued work is laid over the last snapshot. An unsent workout still counts as "last time".

## How a Garmin sync works

1. The saved key is exchanged for a token that lasts a day.
2. Every activity is stored as Garmin sent it, whether or not it becomes a session.
3. An activity that was already imported is skipped. One that overlaps a logged session is linked to it.
4. An effort rating given on the watch replaces an estimate. It never replaces a rating typed in the app.
5. Later syncs read the last week again, at one request a second.

## Rules that are easy to break

- **Derived numbers are never stored.** They are worked out from the log each time.
- **Nothing in `core` reads a clock or a time zone.** Both are passed in, which is what makes the model testable.
- **A golden file is never edited by hand.** If a golden test fails, either the port is wrong or the model was changed on purpose.
- **Dart and JavaScript round halves differently.** Ported code uses `roundHalfAwayFromZero`, not `Math.round`.
- **Anything queued must be safe to deliver twice.**
- **Keys never reach the phone.** They are kept in files beside the database that only the server's user can read. They are never put in the database, a response or a log.
- **A model's answer is outside data.** It is parsed defensively, capped, and reviewed by a person before it is saved.
