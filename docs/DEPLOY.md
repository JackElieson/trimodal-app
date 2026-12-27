# Running it on a home server

It is one container and one SQLite file. The `Dockerfile` has not been tested on a real server yet, so expect to adjust a step.

## What it needs

- **A folder for `/data`.** It holds the database, the meal photos and any saved keys. The container's user must be able to write to it. Back up the whole folder.
- **HTTPS on a private network.** Browsers only allow offline use and the camera over HTTPS. Tailscale can give a real certificate on a `*.ts.net` name.
- **No open port.** There is no sign-in, so anyone who can reach the app can read and change the log. Never forward it to the internet.

## Steps

1. Edit `compose.yaml`: the data folder, `user`, `ORIGIN` and `TRIMODAL_TZ`. `ORIGIN` is the exact address the phone uses, with no trailing slash.
2. Build and start it with `docker compose up -d --build`.
3. Check it with `curl -s http://127.0.0.1:3000/api/health`.
4. Serve it over HTTPS. With Tailscale this is `tailscale serve --bg 3000`.
5. On the phone, open the address in the browser and add it to the home screen.

## Optional services

- **Garmin.** Paste a Personal API key under Settings, Garmin. The server needs outbound HTTPS to `personal.connectapi.garmin.com`.
- **Food search and barcodes.** These need a FatSecret proxy called `vitto-lookup`, which is not in this repository. Without it you can still type food in.
- **Reading a meal from a photo.** Use any server that speaks OpenAI's chat API and a model that accepts images, such as Ollama. The container must be able to reach it.

## Settings

| Variable | Default | What it is |
| --- | --- | --- |
| `TRIMODAL_DB` | `/data/trimodal.sqlite` in the image | Where the database is. |
| `TRIMODAL_TZ` | the container's zone (UTC) | The zone a NEW athlete's days are counted in. An imported athlete keeps theirs. |
| `TRIMODAL_USER_ID` | the only athlete | Which athlete this server is for, once the database holds more than one. |
| `TRIMODAL_MIGRATIONS` | `./drizzle` | Where the migrations are, if not next to where the server starts. |
| `TRIMODAL_GARMIN_KEY_FILE` | `garmin.key` beside the database | Where the Garmin key is kept. The app writes it when you paste the key in. |
| `GARMIN_PERSONAL_API_KEY` | – | The key itself, instead of the file. A key set here cannot be changed from the app. |
| `TRIMODAL_LOOKUP_FILE` | `lookup.json` beside the database | Where the food lookup server's address and token are kept. The app writes it when you save them. |
| `TRIMODAL_LOOKUP_URL`, `TRIMODAL_LOOKUP_TOKEN` | – | The lookup server's address and token, instead of the file. Set here, they cannot be changed from the app. |
| `TRIMODAL_AI_FILE` | `ai.json` beside the database | Where the model server's address, model and key are kept. The app writes it when you save them. |
| `TRIMODAL_AI_URL`, `TRIMODAL_AI_MODEL`, `TRIMODAL_AI_KEY`, `TRIMODAL_AI_KEEP_LOADED` | – | The same, instead of the file. Both the address and the model are needed. Set here, they cannot be changed from the app. |
| `TRIMODAL_PHOTOS_DIR` | `meal-photos` beside the database | Where meal photos are kept. Leave it unset so they stay in the dataset that is snapshotted. |
| `ORIGIN`, `PORT`, `HOST` | –, 3000, 0.0.0.0 | The Node adapter's own. |
| `BODY_SIZE_LIMIT` | `32M` in the image (the adapter's own default is 512K) | The largest request the server accepts. A Vitto backup with a few years of meals is over 512K, so without this the import is refused. |

## Updating

Back up `/data`, pull the new code, then run `docker compose up -d --build`. Migrations run when the server starts. To copy a database that is in use, run `sqlite3 trimodal.sqlite ".backup copy.sqlite"` instead of `cp`.
