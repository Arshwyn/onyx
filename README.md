# Onyx

Onyx is a self-hosted workout tracker: log lifts and cardio against routines, track body weight and measurements over time, and see trends — all in a single-page React app backed directly by Supabase (Postgres + Auth), no custom API server required.

## Features

- **Routines** — define per-day-of-week routines (exercises + cardio), with the option to override or mark any specific date as a rest day (marking a rest day replaces a routine override on that date; un-resting returns to the scheduled routine, and the earlier override is not restored)
- **Workout logging** — log sets/reps/weight against exercises (a merged list of global defaults and your own custom exercises), with a built-in plate calculator and rest timer
- **Cardio logging** — track type, duration, and distance
- **Body tracking** — body weight and circumference measurements (including navel) over time
- **History & trends** — browse past logs and visualize progress
- **Per-user settings** — weight/measurement/distance units, timer increments, and toggles for the rest timer, confetti celebration, and body-weight/measurement visibility, synced via Supabase and cached locally
- **Auth** — email-based sign-in via Supabase Auth; all data is scoped per-user via Row Level Security policies on the Supabase project
- **3D form** — a "Show form" button on the Log screen and on each exercise card of the Today screen (shown for every exercise with clips: the five baked-in lifts (bench press, squat, deadlift, overhead press, lat pulldown) always, and the full 680-exercise set once the data volume is filled, see "Exercise 3D data hosting") opens a 3D demo with a male/female model (choice kept on the device), 0.25x/0.5x/1x speed, frame stepping and scrubbing, and a correct-form versus common-mistake comparison. Viewed clips work offline after the first view
- **Installable** — Add to Home Screen (iOS/Android) or desktop install gives Onyx its own icon and a standalone window with no browser chrome; the app shell loads even with no connection, and writes made while offline (e.g. logging a set with no signal) are queued in IndexedDB and synced automatically once you're back online. The Today and Log screens also work offline off a local cache (exercises, routines, today's logs/PRs/last sets) — everywhere else still needs a live connection for reads

## Tech stack

- React 19 + Vite 8, written in TypeScript
- `react-router-dom` for client-side routing
- Tailwind CSS 3
- Supabase (`@supabase/supabase-js`) for auth, database, and realtime
- canvas-confetti for the completion celebration
- `vite-plugin-pwa` for the installable app shell (manifest + service worker)
- `three` (lazy-loaded, only when the 3D form sheet is first opened) with a vendored copy of the MIT-licensed `talktofit-3d-exercises` player in `src/lib/exercise3d/player/`; credits in [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md)

The visual design (palette, type, components) is documented in [docs/DESIGN.md](docs/DESIGN.md).

## Getting started

### Prerequisites

- Node.js 22 or newer (declared in `engines`; npm is bundled with it); the Docker build image uses a Node 26.x tag, see the `Dockerfile` for the exact version
- A [Supabase](https://supabase.com) project (see "Supabase setup" below)
- Docker with Compose (only for the self-hosted deployment)

### Supabase setup

This repo does not ship the base schema; you create it in your own Supabase project. Schema changes made after that initial setup ship as timestamped SQL files in `supabase/migrations/`, and each one must be applied to your Supabase project (SQL editor or `supabase db push`) before you deploy the app version that needs it. The app expects:

1. **Tables**: `global_exercises`, `custom_exercises`, `routines`, `workout_logs`, `cardio_logs`, `body_weights`, `circumferences`, `user_settings`, `daily_overrides`. Column names and types are defined by how `src/dataManager.ts` reads and writes them. `daily_overrides` holds per-date overrides: either a routine override (`is_rest = false`, `routine_id` set) or a rest-day marker (`is_rest = true`, `routine_id` null), enforced by a check constraint. `is_rest` and the nullable `routine_id` come from `supabase/migrations/202610300000_daily_overrides_is_rest.sql`. It is a pre-deploy requirement: apply it before deploying this version of the app.
2. **Row Level Security (RLS)** enabled on all 9 tables. The anon key is shipped in the frontend bundle, so it is safe to expose only because RLS is enabled on every table.
   - User-owned tables use owner-scoped policies for the `authenticated` role: `auth.uid() = user_id`, set as both `USING` and `WITH CHECK`.
   - `global_exercises` is shared, read-only reference data: give it a `SELECT` policy only.
   - Grant each table only the privileges the app needs (to `authenticated`):

     | Table | Privileges |
     | --- | --- |
     | `body_weights`, `cardio_logs`, `routines`, `workout_logs` | SELECT, INSERT, UPDATE, DELETE |
     | `custom_exercises`, `circumferences` | SELECT, INSERT, DELETE |
     | `user_settings` | SELECT, INSERT, UPDATE (upsert) |
     | `daily_overrides` | SELECT, INSERT, UPDATE (upsert), DELETE |
     | `global_exercises` | SELECT (policy only, read-only) |

   - The `anon` role has no grants on user tables. Revoke the default anon grants, and set default privileges so tables created later do not grant `anon`.
3. **Unique constraints** the upserts rely on: `user_settings` on `user_id`, and `daily_overrides` on `(user_id, date)`.
4. **RPC function** `get_exercise_stats(p_exercise_ids text[], p_before_date date)`, called from `src/dataManager.ts`. It must be `SECURITY INVOKER` (so RLS applies to the caller), with a fixed `search_path`, and `EXECUTE` granted to `authenticated` only (revoked from `PUBLIC` and `anon`).
5. **Email auth** enabled (Authentication -> Providers -> Email), with sign-up disabled or invite-only (Authentication settings), so arbitrary users cannot create accounts.

Then copy the project URL and anon key from Project Settings -> API.

**Service-role key.** The service-role key bypasses RLS. It is server-side only: never put it in a `VITE_*` variable, the frontend bundle, or any committed file. Only the anon key goes in `VITE_SUPABASE_ANON_KEY`.

#### Example SQL

Generic, placeholder-only example for one table (`example_table`, with a `user_id uuid` column). Repeat the pattern for each user-owned table, adjusting the privileges per the table above.

```sql
-- Enable RLS and add owner-scoped policies
alter table public.example_table enable row level security;

create policy "example_table_select_own" on public.example_table
  for select to authenticated
  using (auth.uid() = user_id);

create policy "example_table_insert_own" on public.example_table
  for insert to authenticated
  with check (auth.uid() = user_id);

create policy "example_table_update_own" on public.example_table
  for update to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

create policy "example_table_delete_own" on public.example_table
  for delete to authenticated
  using (auth.uid() = user_id);

grant select, insert, update, delete on public.example_table to authenticated;

-- Harden the RPC (keep your function body; add these attributes)
alter function public.get_exercise_stats(p_exercise_ids text[], p_before_date date)
  security invoker
  set search_path = public;

revoke execute on function public.get_exercise_stats(text[], date) from public, anon;
grant execute on function public.get_exercise_stats(text[], date) to authenticated;

-- Keep anon away from tables, now and in the future
revoke all on all tables in schema public from anon;
alter default privileges in schema public revoke all on tables from anon;
-- Default privileges apply only to tables created by the role that runs the
-- statement. Run it once for each role that creates tables (for example
-- `postgres` and `supabase_admin`), using `for role <role>` or by connecting as it.
```

#### How to verify

```sql
-- RLS is enabled on the 9 tables (expect relrowsecurity = true for each)
select relname, relrowsecurity
from pg_class
where relnamespace = 'public'::regnamespace
  and relname in ('body_weights', 'cardio_logs', 'circumferences', 'custom_exercises',
                  'daily_overrides', 'global_exercises', 'routines', 'user_settings',
                  'workout_logs');

-- The function is SECURITY INVOKER (prosecdef = false) with the expected search_path
select proname, prosecdef, proconfig
from pg_proc
where proname = 'get_exercise_stats'
  and pronamespace = 'public'::regnamespace;

-- anon has no table privileges (expect zero rows)
-- (has_table_privilege sees all grants regardless of the current role,
-- unlike information_schema.role_table_grants)
select t.relname, p.privilege
from pg_class t
cross join unnest(array['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER']) as p(privilege)
where t.relnamespace = 'public'::regnamespace
  and t.relname in ('body_weights', 'cardio_logs', 'circumferences', 'custom_exercises',
                    'daily_overrides', 'global_exercises', 'routines', 'user_settings',
                    'workout_logs')
  and has_table_privilege('anon', t.oid, p.privilege);
```

### Environment

```bash
cp .env.example .env
```

Fill in `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` in `.env`. `.env` is gitignored. The other variables in `.env.example` are optional and explained there.

### Local development

```bash
npm install
npm run dev        # start the dev server
npm run lint       # run ESLint
npm run typecheck  # run the TypeScript compiler (no emit)
npm run build      # typecheck, then production build to dist/
npm run preview    # serve the production build locally
npm run test       # run the test suite once
npm run test:watch # run the test suite in watch mode
```

Tests mock the Supabase client and do not need real credentials.

## Self-hosted deployment (Docker)

The included `Dockerfile` builds the app and serves it via nginx. Vite inlines environment variables at build time, so the Supabase credentials are passed as build args (not runtime env vars). `docker compose` reads them from your `.env` (or the shell):

```bash
docker compose up -d
```

The app is served on port `3010` by default; override with `PORT` (in `.env` or inline):

```bash
PORT=8080 docker compose up -d
```

By default the port is published on all host interfaces, exactly as before. To publish it on one interface only, set the optional `BIND_ADDR` (in `.env` or inline). Use a LAN address (for example `BIND_ADDR=192.0.2.10`) for LAN-only access from other machines on that network, or `127.0.0.1` when a TLS reverse proxy or tunnel runs on the same host and connects to the published port on loopback; the port is then not reachable from the network. A loopback bind breaks a proxy or tunnel that reaches the container over the host's LAN address, so the published port must be reachable on the address your proxy uses. Use an IPv4 address; IPv6 literals are not supported or tested (they would need brackets in the compose ports string). When `BIND_ADDR` is unset or empty, the mapping is left unqualified and behaves as it did before. Changing `BIND_ADDR` applies when the container is recreated: run `docker compose up -d` after the change.

After changing a `VITE_*` value, rebuild with `docker compose up -d --build`. `nginx.conf` handles SPA routing so client-side navigation works behind nginx.

The container listens on port `8080` internally; the host port (`PORT`, default `3010`) is mapped to it, so the host-facing port is unchanged. Rebuild the image after pulling these changes (`docker compose up -d --build`).

The runtime is hardened:

- nginx runs as the unprivileged `nginx` user (uid/gid 101), not root.
- The root filesystem is read-only (`read_only: true`); `/tmp` is a tmpfs and holds the pid file and nginx temp paths.
- All Linux capabilities are dropped (`cap_drop: [ALL]`) and `no-new-privileges` is set.
- `GET /healthz` returns `200` and backs the image `HEALTHCHECK`.
- The listener is IPv4 only: the official nginx entrypoint's IPv6 auto-listen step cannot edit config on a read-only filesystem.
- Every response carries security headers (see [Response headers](#response-headers)).

The built image is tagged `onyx:latest` by default. Set the optional `IMAGE_TAG` (in `.env` or inline) to tag it differently, for example with the short commit SHA:

```bash
IMAGE_TAG=$(git rev-parse --short HEAD) docker compose up -d --build
```

### Response headers

`nginx-security-headers.conf` is included by every location in `nginx.conf` and every header uses `always`, so 404s and the health probe carry them too:

- `Strict-Transport-Security: max-age=15552000` (180 days). There is deliberately no `includeSubDomains` (this origin does not control sibling hostnames) and no `preload` (hard to undo); raise the max-age only after a clean period.
- `Content-Security-Policy` (enforcing): `default-src 'self'`, `script-src 'self'` (no inline script, no `eval`), Google Fonts allowed for styles and fonts, `worker-src 'self' blob:` (the confetti worker), `object-src 'none'`, `frame-ancestors 'none'`.
- `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`.
- `Permissions-Policy` denying accelerometer, camera, geolocation, gyroscope, magnetometer, microphone, payment and USB.

The Supabase origin in `connect-src` (and its `wss://` form) is not stored in the repo: the Dockerfile renders it into the snippet at build time from the `VITE_SUPABASE_URL` build arg, keeping only scheme, host and port. The build fails if the value is unset or is not a plain `http(s)://host[:port]` URL.

When the app needs a new external origin, add it to `nginx-security-headers.conf`. Any new `location` in `nginx.conf` must include `/etc/nginx/security-headers.conf` itself, because `add_header` in a location replaces the headers inherited from the server level. Cache headers are not part of the snippet.

### Exercise 3D data hosting

Two sources serve the 3D clips; the app picks per exercise:

- **Baked fallback** (`public/exercise-3d/v1/`, about 10 MB, in git and the image): five lifts (clips, shared rigs, skins, equipment). Always available, served from `/exercise-3d/v1/` with a 30-day `Cache-Control`.
- **Hosted full set** (not in git, not in the image): about 300 MB, 680 exercises for both sexes, in a read-only named volume mounted at `/exercise-3d/v2/`. A one-off script fills it from the pinned library commit.

On the Log and Today screens the app probes `/exercise-3d/v2/index.json`. If it exists, "Show form" appears for every exercise in it (names are resolved through the generated catalog, loaded only in that case) and the player reads from the folder the index names. If it is missing (volume not filled yet, or the request fails) the app behaves exactly as before: only the five baked lifts show the button, from `v1`. A lift missing from the hosted index also falls back to `v1`. The decision lives in one module, `src/lib/exercise3d/dataSource.ts`. Why client-side and not an nginx fallback: nginx cannot tell "volume empty" from "one clip missing" without a second probe per file, while one index probe decides for the whole session and is easy to test; a missing hosted file is a plain 404.

Why a volume and not the image: the data changes only when the pinned library commit changes, a 300 MB layer would be rebuilt and re-pushed with every code change, and the build host would need the data and network access. The compose file mounts the volume `:ro` beside the baked set (mounting over `v1` would hide the fallback).

#### First populate (before the image that serves it goes live)

1. Check free disk on the app host: about 300 MB for the data, and roughly 600 MB to 1 GB at peak while a new version is staged next to the old one. The script refuses to start without enough space for the new version.
2. The volume is named after the compose project plus `_exercise-data` (see `docker volume ls` once the stack has been created). Creating it ahead of time is fine: compose adopts an existing volume of that name and may warn that it was not created by Compose, which is harmless.
3. Fill it with a throwaway container from any image with Node 22 or newer that is already on the host (the build stage's Node image works). The container needs outbound HTTPS to `codeload.github.com` and nothing else; no credentials are involved:

   ```sh
   docker run --rm \
     -v <project>_exercise-data:/data \
     -v /path/to/onyx/tools:/tools:ro \
     <node-image>:<tag> \
     node /tools/fetch-exercise-data.mjs --out /data
   ```

   The same script runs directly with `node tools/fetch-exercise-data.mjs --out /path/to/data-dir` on any machine with Node 22 or newer.
4. Verify it (reads every file, so it takes a minute; add `--quick` to compare sizes only):

   ```sh
   docker run --rm -v <project>_exercise-data:/data:ro -v /path/to/onyx/tools:/tools:ro <node-image>:<tag> \
     node /tools/fetch-exercise-data.mjs --out /data --check
   ```

5. Deploy the image, then confirm `/exercise-3d/v2/index.json` and one clip it names return 200 from the running container (for example with `curl -I` against the container's port).

If the volume is empty when the new image goes live nothing breaks: the probe gets a 404 and the app uses the baked set.

#### How the script keeps the volume safe

- The pin is `tools/exercise-library.json` (repository and full commit sha). The script downloads that commit's archive over HTTPS and streams it: nothing is held whole in memory, and only `data/clips`, `equipment`, `rigs`, `skins` and the licence are extracted (about 2,980 files).
- Every file is hashed (SHA-256) and compared to the committed `tools/exercise-data.manifest.json` (size and hash per file) as it streams past. A mismatch, a file not in the manifest, or a manifest file missing from the archive aborts the run.
- Files go to a `.staging-<version>` folder inside the volume, are renamed to `<volume>/<first 12 characters of the commit>/` only after everything verified, and `index.json` is written last (through a temp file and rename). So a half-filled run never serves, and an earlier version stays active until the new one is complete. A failed run leaves no staged files behind; just re-run it. nginx never serves dot folders.
- It is idempotent: if the folder for the pinned commit already verifies, it only rewrites `index.json`.
- `--prune` deletes other version folders after a successful install. Without it old folders stay (for rollback); remove them when no longer needed.

#### Update to a new library commit

1. Change the pin in `tools/exercise-library.json`, rerun `node tools/generate-exercise-catalog.mjs /path/to/library-checkout` (see "Exercise catalog and name mapping") and update the commit in [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).
2. Rebuild the manifest: `node tools/fetch-exercise-data.mjs --write-manifest` (streams the pinned archive and hashes it, writes nothing but the manifest) and commit it. Review the diff: clip files that changed are expected, unrelated churn is not.
3. Merge and build the new image, but run the fetch script with the new tools folder before deploying it. The new version lands in a new folder and `index.json` switches to it at the end; clients with the old index still find the old folder as long as it is kept, so prune only after a while.

#### Rollback

Folders are immutable, so rollback is switching the index back: check out the old pin and manifest (or the old release of `tools/`) and run the script again. It finds the old folder complete, verifies it and rewrites `index.json` to point at it. To stop using the hosted set entirely, delete `index.json` from the volume; the app then uses the baked five lifts.

#### Serving and cache

- nginx serves `/exercise-3d/v2/` with the security headers and `Cache-Control: public, max-age=31536000, immutable` (the folders are versioned by commit); `index.json` is `no-cache`; a missing file is a 404.
- Loaded lazily: nothing is fetched until the form sheet opens, and the player code (three.js) is a separate chunk. The Log and Today screens share one `ShowFormButton`; the Today screen keeps one sheet for all its cards.
- Cached only when viewed: the service worker never precaches clips or the player chunk. Viewed files go into a `CacheFirst` runtime cache (`exercise-3d-data`) capped at 400 entries (a viewed exercise is roughly 6 to 10 files) and 60 days, and dropped first if the browser runs short of storage (`purgeOnQuotaError`). The hosted `index.json` is served stale-while-revalidate (`exercise-3d-index`), so a new pin reaches a client on its second load. `/exercise-3d/` is excluded from the navigation fallback so a missing file is a real 404.
- **Settings, Clear Cached Forms** deletes those caches (and the older `exercise-3d-v1` cache); forms viewed later are fetched again. The caps are a starting point: check them on a phone.
- The male/female choice stays on the device (`onyx_form_sex`).
- Regenerate or widen the baked subset from a local checkout of the library: `node tools/copy-exercise-subset.mjs /path/to/talktofit-3d-exercises v1 [library-id ...]` (default: the five baked lifts). Then update `BUNDLED_IDS`, the fallback name table in `src/lib/exercise3d/catalogMap.ts` and `catalogSubset.ts` to match.
- Licences: `public/exercise-3d/v1/` for the baked set; the hosted folder carries `LICENSE-talktofit-3d-exercises.txt` and `equipment/gym3d-LICENSE.txt` (MIT, covering the library data and the gym3d machine and bench meshes). See also [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).

#### Exercise catalog and name mapping

The library's `catalog.json` (680 exercises) is turned into a committed lookup table so exercise names can be mapped to library ids without bundling any clip data.

- **Generator**: `node tools/generate-exercise-catalog.mjs /path/to/talktofit-3d-exercises` writes `src/lib/exercise3d/catalog.generated.json` (id, name, derived muscle group and equipment, spelling aliases, muscles, mistakes; about 265 kB, 23 kB gzipped). Output is deterministic: sorted by id, no timestamps. `--sql <file>` also writes the seed `insert` statements for the master exercise list (not applied by anything yet). Local files only; Node 22 or newer.
- **Pinned commit**: the checkout must be at the commit in `tools/exercise-library.json`, which is also recorded inside the generated file and must match the commit in [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md). To move to a newer library commit, change the pin, rerun the generator, commit the result and update the notices. `--check` regenerates in memory and fails if the committed file is stale; run it after any pin change (the unit tests cannot, because they never use the real library).
- **Overrides**: `src/lib/exercise3d/exercise-overrides.json` holds hand-written `synonyms` (normalised name to library id, e.g. "lat pull down") and `redirects` (a renamed or removed library id to its current id, so stored ids keep resolving). The generator refuses overrides that point at unknown ids.
- **Lookup**: `getLibraryExerciseId(name)` resolves the five bundled lifts immediately. After `loadExerciseCatalog()` (a dynamic import, so the catalog is its own lazy chunk and not part of the main bundle) it resolves any library exercise by name, alias or synonym. `canShowForm` is true for the five baked lifts, and for every id in the hosted index once that is known (components call `useExerciseData()` so they update when the index and catalog arrive).
- Why derived equipment and groups: the upstream catalog has neither; they are a name-based heuristic meant for filtering, not library data.

### Pinned base images

The `Dockerfile` pins both base images to exact version tags (Node and nginx, each on a specific Alpine release) for reproducible builds. To bump a pin, choose a new exact tag that exists on the registry, update the matching `FROM` line, rebuild with `docker compose build`, and re-verify that the container serves `index.html` and the `/assets/` files before deploying.

The runtime stage also runs `apk upgrade` for `brotli-libs`, `curl` and `libcurl` at build time, so the image picks up Alpine package fixes while the base tags stay pinned. To verify, run `apk info -v brotli-libs curl libcurl` inside the built image (for example `docker run --rm --entrypoint apk onyx:latest info -v brotli-libs curl libcurl`).

## Claude Code / MCP tooling (optional)

You do not need this to run or develop the app. The repo includes a read-only Supabase MCP server config (`.mcp.json`) for use with Claude Code, so the assistant can inspect your project's schema and data. To use it:

1. Generate a personal access token in the Supabase dashboard (Account Settings -> Access Tokens).
2. Provide `SUPABASE_ACCESS_TOKEN` (the token, a secret) and `SUPABASE_PROJECT_REF` (your project's reference ID) to Claude Code through its environment: export them in your shell, or put them in an `env` block in the gitignored `.claude/settings.local.json`. Claude Code reads them from its own environment, not from `.env`.

If `SUPABASE_PROJECT_REF` is unset, only the Supabase MCP server fails to start; the app is unaffected. Never commit the token.
