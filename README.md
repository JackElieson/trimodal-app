# Trimodal

Trimodal is a self-hosted training app for people who lift and do cardio. Most apps track one or the other. This one models how they affect each other, so it can tell you that yesterday's squats will make today's run feel harder.

It runs as one Node server with one SQLite file, and it is used from a phone's home screen. This README covers what it does, the parts that were hard to build, how to run it, and how it is tested.

<p>
  <img src="docs/images/today.png" width="32%" alt="Today screen: a body map with the quads marked medium and a sentence saying a hard run will feel worse than the pace says">
  <img src="docs/images/logger.png" width="32%" alt="Strength logger: a back squat with five sets, last time's numbers beside each one">
  <img src="docs/images/food-trends.png" width="32%" alt="Food trends: the week against the targets">
</p>

All of the data in these screenshots is made up. The browser tests create it.

## What it does

- **Today.** A body map shows which muscles are still carrying work, with a sentence on what that means for your next session.
- **Strength logger.** You log set by set, with last time's numbers already filled in. It works with no signal.
- **Garmin sync.** Runs, rides and daily readings come from the watch.
- **Food.** You can search, scan a barcode, or have a vision model read a photo of the meal.

## The hard parts

**Proving the rewrite matches the original.** This is a rebuild of my Flutter app, and a small mistake in the training model would shift every number without any error. So a script runs the original Dart code on made-up athletes and saves the results. The TypeScript version has to reproduce them.

**Logging a workout in a gym with no signal.** Every change is saved on the phone as it happens. A finished workout goes into a queue and is sent when the server can be reached. The phone creates the workout's ID when it starts, so sending it twice still stores it once.

**Never counting a workout twice.** The same session can arrive from the watch and from the logger. One set of overlap rules decides what is new, and deleted workouts are remembered so a later sync does not bring them back.

**Not trusting what a model says about a meal.** The model's totals are ignored and added up again from its ingredients. Each figure has a limit, and nothing is saved until you review it. An answer that cannot be read shows an error. It never becomes a 0 calorie meal.

There is more on each of these in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md). The model itself is explained in [docs/TRAINING_MODEL.md](docs/TRAINING_MODEL.md) and [docs/INTERFERENCE_MODEL.md](docs/INTERFERENCE_MODEL.md).

## Run it

You need Node 24.

```bash
npm install
npm run dev                      # http://localhost:5173
npm run build && npm start       # production server on port 3000
```

A new database is created at `data/trimodal.sqlite`. Garmin, food search and photo reading are optional, and each one is set up under Settings. To put it on a home server, see [docs/DEPLOY.md](docs/DEPLOY.md).

**There is no sign-in.** The app is made for a private network, so do not put it on the open internet.

## Test it

```bash
npm test         # more than 1,200 unit, server and golden tests
npm run check    # types
npm run e2e      # seven browser tests against the production build (needs Chrome)
```

The browser tests use throwaway databases and local stand-ins for Garmin, the food server and the model. They do not need any accounts or keys.

## Built with

TypeScript, Svelte 5 and SvelteKit, SQLite with Drizzle, Vitest and Puppeteer.

I built this with [Claude Code](https://claude.com/claude-code). This repository starts from a clean copy because the original history has notes about my own health data.

## License

The code is under the [MIT License](LICENSE). The body map artwork is adapted from an anatomical muscle atlas by Ryan Graves under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). The muscles were regrouped and recolored, and the lower back was added.
