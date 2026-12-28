# Onyx

Onyx is a self-hosted workout tracker: log lifts and cardio against routines, track body weight and measurements over time, and see trends — all in a single-page React app backed directly by Supabase (Postgres + Auth), no custom API server required.

## Features

- **Routines** — define per-day-of-week routines (exercises + cardio), with the option to override or mark any specific date as a rest day (marking a rest day replaces a routine override on that date; un-resting returns to the scheduled routine, and the earlier override is not restored)
- **Workout logging** — log sets/reps/weight against exercises (the 680-exercise master list plus your own custom exercises), with a built-in plate calculator and rest timer
- **Master exercise list** — every exercise of the 3D library is in the shared list by default (search matches names and aliases). Custom exercises that match a library exercise by name can be merged into it from Settings, Review Matches: a one-tap-per-account review with a JSON backup first, history moved with them, and an Undo for every merge
- **Exercise picker** — one shared full-screen sheet (a centred 640 px modal on wide screens) for choosing an exercise on the Log screen, in the routine editor and in Trends. A sticky search box matches names and aliases, ranked exact name, name prefix, word prefix, substring, all words, then alias. Below it, muscle-group chips (one at a time), equipment chips (any number) and a "My exercises" switch narrow the list. With an empty search and no filter it shows the last four exercises you logged, then everything A to Z (still four when some of your latest are already in the routine being edited); results show 60 rows at a time with "Show more". Rows tag custom exercises, mark a library exercise a custom one was merged into, and carry an Exercise Guide button when a clip exists. The match in each name is highlighted using the same normalised text the search uses ("t bar" marks "T-Bar" in "T-Bar Row"). "Create custom exercise" (Log screen and routine editor) is offered for a typed name unless it already exists as an exercise name, an alias or the name of a merged custom, ignoring case, punctuation and accents ("Développé" and "developpe" are the same name, and the search and highlight treat them so). After a pick on the Log screen, focus moves to the "Change" button. Before the master-list migrations are applied it still works: chips with no data are hidden
- **Cardio logging** — track type, duration, and distance
- **Body tracking** — body weight and circumference measurements (including navel) over time
- **History & trends** — browse past logs and visualize progress
- **Per-user settings** — weight/measurement/distance units, timer increments, and toggles for the rest timer, confetti celebration, and body-weight/measurement visibility, synced via Supabase and cached locally
- **Auth** — email-based sign-in via Supabase Auth; all data is scoped per-user via Row Level Security policies on the Supabase project
- **Exercise guide** — an "Exercise Guide" button on the Log screen and on each open exercise card of the Today screen (hidden once the exercise is completed or skipped, shown again on reopen; shown for every exercise with clips: the five baked-in lifts (bench press, squat, deadlift, overhead press, lat pulldown) always, and the full 680-exercise set once the data volume is filled, see "Exercise 3D data hosting") opens a 3D demo with a male/female model (choice kept on the device), 0.25x/0.5x/1x speed, frame stepping and scrubbing, and a correct-form versus common-mistake comparison. Viewed clips work offline after the first view
- **Installable** — Add to Home Screen (iOS/Android) or desktop install gives Onyx its own icon and a standalone window with no browser chrome; the app shell loads even with no connection, and writes made while offline (e.g. logging a set with no signal) are queued in IndexedDB and synced automatically once you're back online. The Today and Log screens also work offline off a local cache (exercises, routines, today's logs/PRs/last sets) — everywhere else still needs a live connection for reads

## Tech stack

- React 19 + Vite 8, written in TypeScript
- `react-router-dom` for client-side routing
- Tailwind CSS 4 (needs Chrome 111, Safari or iOS 16.4, or Firefox 128, or newer)
- Supabase (`@supabase/supabase-js`) for auth, database, and realtime
- canvas-confetti for the completion celebration
- `vite-plugin-pwa` for the installable app shell (manifest + service worker)
- `three` (lazy-loaded, only when the Exercise Guide is first opened) with a vendored copy of the MIT-licensed `talktofit-3d-exercises` player in `src/lib/exercise3d/player/`; credits in [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md)

The visual design (palette, type, components) is documented in [docs/DESIGN.md](docs/DESIGN.md).

## Getting started

### Prerequisites

- Node.js 22 or newer (declared in `engines`; npm is bundled with it); the Docker build image uses a Node 26.x tag, see the `Dockerfile` for the exact version
- A [Supabase](https://supabase.com) project (see "Supabase setup" below)
- Docker with Compose (only for the self-hosted deployment)

### Supabase setup

This repo does not ship the base schema; you create it in your own Supabase project. Schema changes made after that initial setup ship as timestamped SQL files in `supabase/migrations/`, and each one must be applied to your Supabase project (SQL editor or `supabase db push`) before you deploy the app version that needs it. The app expects:

1. **Tables**: `global_exercises`, `custom_exercises`, `routines`, `workout_logs`, `cardio_logs`, `body_weights`, `circumferences`, `user_settings`, `daily_overrides`, and (from the merge migration below) `exercise_merges`. Column names and types are defined by how `src/dataManager.ts` reads and writes them. `daily_overrides` holds per-date overrides: either a routine override (`is_rest = false`, `routine_id` set) or a rest-day marker (`is_rest = true`, `routine_id` null), enforced by a check constraint. `is_rest` and the nullable `routine_id` come from `supabase/migrations/202610300000_daily_overrides_is_rest.sql`. It is a pre-deploy requirement: apply it before deploying this version of the app. The two exercise migrations (`202612280000_master_exercise_list.sql` and `202612280001_exercise_merges.sql`) are described under "Master exercise list migrations"; they are a pre-deploy requirement for the master list and the merge screen, but the app also runs without them (see there).
2. **Row Level Security (RLS)** enabled on all 9 tables (and on `exercise_merges`, 10 once migration B is applied). The anon key is shipped in the frontend bundle, so it is safe to expose only because RLS is enabled on every table.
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
     | `exercise_merges` (migration B) | SELECT, UPDATE of `undone_at` only (INSERT too until `202612310001`) |

     Migration B also grants UPDATE on the single column `custom_exercises.library_id` (with an owner-scoped UPDATE policy), the only widening of the privileges above. It first revokes any table-wide UPDATE on `custom_exercises` from `authenticated` and `anon` (the app and onyx-mcp never update custom exercises, and the revoke keeps the owner policy from making every column editable), records whether one existed in `onyx_backup.custom_exercises_grants_pre_merge`, and asserts afterwards that `library_id` is the only updatable column. The rollback restores a recorded table-wide grant.

   - The `anon` role has no grants on user tables. Revoke the default anon grants, and set default privileges so tables created later do not grant `anon`.
3. **Unique constraints** the upserts rely on: `user_settings` on `user_id`, and `daily_overrides` on `(user_id, date)`.
4. **RPC function** `get_exercise_stats(p_exercise_ids text[], p_before_date date)`, called from `src/dataManager.ts`. It must be `SECURITY INVOKER` (so RLS applies to the caller), with a fixed `search_path`, and `EXECUTE` granted to `authenticated` only (revoked from `PUBLIC` and `anon`).
5. **Email auth** enabled (Authentication -> Providers -> Email), with sign-up disabled or invite-only (Authentication settings), so arbitrary users cannot create accounts.

Then copy the project URL and anon key from Project Settings -> API.

**Service-role key.** The service-role key bypasses RLS. It is server-side only: never put it in a `VITE_*` variable, the frontend bundle, or any committed file. Only the anon key goes in `VITE_SUPABASE_ANON_KEY`.

#### Master exercise list migrations

Three migrations make the full library the master list, add the merge machinery and retire the built-in defaults. They change the shared `global_exercises` table, so they affect every account on the Supabase project at once. A and B are additive; C (below) retires the original `ex_*` defaults, which are replaced by library (`lib_*`) rows and re-pointed everywhere. No custom exercise is deleted, and the RLS policies and grants of `global_exercises` stay as they are (users still cannot write it). All three are pre-deploy requirements for the new features and are applied by the project owner, never by the app.

Do them in this order:

1. **Back up the database** (the Supabase dashboard backup, or `pg_dump`). Each migration also copies the table it alters into the `onyx_backup` schema (not exposed by the API), keeping the first copy if you run it again.
2. **Optional dry run of A**: change the last `commit;` of `supabase/migrations/202612280000_master_exercise_list.sql` to `rollback;`, run it, read the notices (which `ex_*` rows matched which library exercise, and which stayed as they are) and restore `commit;`.
3. **Apply A**, `202612280000_master_exercise_list.sql`: adds `library_id` (unique), `equipment`, `muscle_group` and `aliases` to `global_exercises`; sets `library_id` on `ex_*` rows whose normalised name equals the name or an alias of exactly one library exercise (the row keeps its id and name; the library name and aliases are stored as its aliases); inserts the other library exercises as `lib_<library-id>` rows. The file ends with assertions (every old row unchanged, exactly 680 rows with a `library_id`, no duplicates) that abort the transaction if they fail, and checks to run afterwards. The seed rows are generated (`node tools/generate-exercise-catalog.mjs --migration` rewrites the file from the committed catalog; a test keeps them equal), about 105 kB in one file. The aliases on the seeded rows are the generated spelling variants plus the synonyms in `src/lib/exercise3d/exercise-overrides.json`, so Review matches also proposes common near-miss names (for example a plural, or a missing "Dumbbell" prefix) for the exercise they point at. To propose more matches, add synonyms there and regenerate both files while migration A is still unapplied; once it has been applied, ship a follow-up migration that updates `aliases` instead (editing an applied migration changes nothing). A synonym that is the name of, or an alias of, a different library exercise makes the generator fail, and the claim rule above is unchanged: adding a synonym must not make a second `ex_*` row compete for the same library exercise.
4. **Apply B**, `202612280001_exercise_merges.sql`: adds `custom_exercises.library_id`, the `exercise_merges` ledger (owner-only RLS) and the `merge_custom_exercise` / `unmerge_custom_exercise` functions (`SECURITY INVOKER` here, hardened later by `202612310001`; fixed `search_path`, `EXECUTE` for `authenticated` only). It checks the column types it relies on first (`workout_logs.exercise_id` text, `routines.exercises` jsonb) and stops if they differ.
5. **Apply C**, `202612290000_retire_default_exercises.sql` (after A and B; see "Retiring the built-in defaults (C)" below).
6. **Deploy the app image.** Before the first merge, run `supabase/ops/backup_before_merge.sql` (copies logs, routines and custom exercises to `onyx_backup`); the app also makes you download a JSON backup of the affected rows before it applies anything.

What the app does at each point: before A and B it behaves as before (exercise list unchanged, "Review Matches" hidden); after A it lists all library exercises (existing logs, routines and stats are untouched because the `ex_*` ids did not change); after A and B, "Review Matches" appears in Settings; after C the defaults are ordinary library exercises. The image can be deployed before or after the SQL: it detects what exists and never needs the new columns to run. If you apply the SQL while an older build is still deployed, nothing breaks either: it reads `select('*')` and ignores the new fields (it would just show the library exercises without de-duplication).

How a merge works: `merge_custom_exercise(custom id, library exercise id)` runs as the signed-in user in one transaction. Logs: `workout_logs.exercise_id` holding the custom id is set to the library exercise id, whatever dates the library exercise is already logged on (several rows per exercise and date are allowed, and several custom exercises can be merged into the same library exercise). Routines: in `routines.exercises` (objects with an `id`, or bare strings or numbers) the id is replaced in place, except in routines that already contain the library exercise. `daily_overrides` only references routines, so it needs no change. A routine left alone is reported and the custom exercise then stays visible; otherwise it is hidden (its row is kept). Dropping the duplicate routine entry instead is not done, so undo never has to recreate an entry. The ledger row records the re-pointed log ids and, per routine, the original id values (with each entry's position and other fields, see "Unmerge by position" below), so `unmerge_custom_exercise(merge id)` restores exactly those (only its own rows, even when other merges share the target) and shows the exercise again. Only an exact normalised-name or alias match to a single library exercise is ever proposed; anything with zero or several candidates stays separate, and you can pick a target by hand. If you later change which exercise a merge went to, undo it first (one active merge per custom exercise).

Rollback of A and B: `supabase/rollbacks/202612280001_exercise_merges.down.sql` first, then `supabase/rollbacks/202612280000_master_exercise_list.down.sql` (after rolling back C, if it was applied). B refuses while merges are active (undo them in the app first); A refuses once any log or routine uses a `lib_*` id, because deleting those rows would orphan history. Both verify against the backup copies. Ledger history is kept in `onyx_backup`.

##### Unmerge by position

`supabase/migrations/202612300000_unmerge_by_position.sql` (run after B, by the project owner, in the Supabase SQL editor like the others) replaces the two merge functions so undo restores the routine entry the merge changed, even if the same library exercise was added to that routine afterwards. Merge records each entry's position and other fields (sets, reps) in `exercise_merges.routine_changes`; undo picks the entry with the same other fields, then the closest position. `202612310001_harden_exercise_merges.sql` (below) adds a per-entry mark that is tried first.

It changes only the two functions (no tables, policies, grants or data), ends with assertions that abort the transaction on failure, and is safe to run again. Deploy order with the app image does not matter. Merges recorded before it has run carry no positions and are undone as before (the first matching entries). Running B again would bring the old functions back, so run this file again afterwards. Rollback: `supabase/rollbacks/202612300000_unmerge_by_position.down.sql`.

##### Merge hardening and entry marks

`supabase/migrations/202612310001_harden_exercise_merges.sql` (run after `202612300000`, by the project owner):

- `merge_custom_exercise` becomes `SECURITY DEFINER` with an empty `search_path`, and `authenticated` loses INSERT on `exercise_merges` (grant and policy), so only a merge writes the ledger. The function takes the user from `auth.uid()` and filters every statement to that user's rows. `unmerge_custom_exercise` stays `SECURITY INVOKER`.
- A merge puts a `mergeMark` on each routine entry it re-points and undo restores the marked entry, so entries added beside it and edits to its sets or reps no longer matter. The app keeps the mark when it saves a routine.

Known limits, where undo falls back to matching by fields and position and can pick another entry holding the same library exercise: entries stored as a bare id (no mark); a routine since rewritten without the mark (an older app build, or another client such as an assistant tool); merges recorded before this file.

It changes no rows and is safe to run again. Running B or `202612300000` again brings back earlier functions, so run this file after either. Back up the database first; deploy order with the app image does not matter. Rollback: `supabase/rollbacks/202612310001_harden_exercise_merges.down.sql`.

```sql
select proname, prosecdef, proconfig from pg_proc
 where proname in ('merge_custom_exercise', 'unmerge_custom_exercise') and pronamespace = 'public'::regnamespace;  -- merge true, unmerge false
select has_table_privilege('authenticated', 'public.exercise_merges', 'INSERT');  -- false
```

##### Retiring the built-in defaults (C)

Migration A kept the 15 original defaults (`ex_1` .. `ex_15`) beside the library, so a few exercises existed twice ("Pull Up" and "Pull Ups") and the history of the defaults sat under different ids than the library's. Decision: the defaults are retired and everything lives under the library ids, `lib_<library-id>`. `supabase/migrations/202612290000_retire_default_exercises.sql` does that in one transaction:

- **Mapping.** Seven defaults were matched by A (they carry a `library_id` and have no `lib_` twin): Squat, Bench Press, Deadlift, Overhead Press, Dips, Lateral Raise, Leg Press. Their row is renamed to `lib_<library-id>`. Eight were not matched (no `library_id`; their `lib_` row exists): Pull Up to `pull-ups`, Leg Curl to `seated-leg-curl`, Face Pull to `cable-rope-face-pulls`, Calf Raise to `machine-seated-calf-raise`, Bicep Curl to `dumbbell-curl`, Dumbbell Row to `dumbbell-row-unilateral`, Lunges to `dumbbell-alternating-forward-lunge`, Tricep Extension to `cable-rope-pushdown`. The `ex_*` row is deleted. The file lists all 15 ids with the expected name and target and stops, changing nothing, on anything else: an unknown `ex_*` row, a name that does not match, a `library_id` that differs from the expected one, two defaults with one target. In both cases the `lib_` row ends with the name, category, mechanic, equipment, muscle group and aliases of the current catalog, so the old short names (for example "pull up") stay as aliases and Review matches still proposes them. The ids of Dips and Lateral Raise (`ex_8`, `ex_9`) are not recorded anywhere else in this repository: if they are the other way round in your database the file stops with a message saying so, nothing changed.
- **References, for every account.** `workout_logs.exercise_id`, the entries of `routines.exercises` (objects with an `id`, or bare strings; replaced in place, shape and order kept) and `exercise_merges.library_exercise_id` (so Undo of an earlier merge still finds its rows). `custom_exercises.library_id` holds library ids, never `ex_*` ids, and `daily_overrides` only references routines. A preflight scans every text, json and array column of the `public` schema and stops if an `ex_<n>` value is found anywhere else (it reports table, column and a count, never the values).
- **Routine conflict.** A routine that already holds both a default and its library twin would end up with the exercise twice, so the migration stops and lists those routine ids. Remove one of the two entries in the app, then run the file again. Nothing is dropped silently.
- **Safety.** One transaction; writers to the five affected tables wait for its few seconds; assertions at the end abort everything (no `ex_*` row left, every target exists once, no `ex_*` value left in any scanned column, row counts unchanged). Full copies of `global_exercises`, `workout_logs`, `routines`, `exercise_merges` and `custom_exercises` (`*_pre_retire`), the mapping (`retired_exercise_ids`) and one journal per table (`retire_log_changes`, `retire_routine_changes`, `retire_merge_changes`: row id, old id, new id) are written to `onyx_backup` first (not exposed by the API; the first copy is kept on a re-run).

Apply order and the image:

1. A and B are applied; take a database backup.
2. Optional dry run: change the last `commit;` to `rollback;`, run the file, read the notices (one `mapping:` line per default with its mode, and the counts of re-pointed logs, routines and merges) and restore `commit;`.
3. Run the file. Then run the checks below.
4. Deploy the app image. Order does not matter for correctness: the new image changes nothing while `ex_*` rows exist, and the previous image keeps working after C because it reads its ids from the database.
5. Optional, a day or so later (every device has reloaded by then): run the file again. With no `ex_*` rows left it only re-points ids written meanwhile by a client that still held the old list, and asserts again. It is safe to run any number of times.

What the app does about ids it still holds: once an exercise fetch shows lib rows and no `ex_*` row, `src/lib/legacyExerciseIds.ts` (the only place that still knows the old ids) is used to rewrite the cached routines, recent exercises and daily views, to drop the cached stats keyed by an old id, and to translate old ids in every write, including entries replayed from the offline queue (the queue probes the database first). Nothing is translated while the database still has the `ex_*` rows. Delete that module and its callers once every device has synced.

Verification (read-only, after the commit):

```sql
select count(*) from public.global_exercises where id like 'ex\_%';                 -- 0
select count(*) as total, count(library_id) as with_library_id from public.global_exercises;  -- equal
select * from onyx_backup.retired_exercise_ids order by ex_id;                      -- 15 rows: old id, new id, mode
select count(*) from public.workout_logs where exercise_id like 'ex\_%';            -- 0
select count(*) from public.routines r, jsonb_array_elements(r.exercises) e
 where jsonb_typeof(r.exercises) = 'array'
   and (case when jsonb_typeof(e) = 'object' then e -> 'id' else e end) #>> '{}' like 'ex\_%';  -- 0
select count(*) from public.exercise_merges where library_exercise_id like 'ex\_%'; -- 0
select (select count(*) from onyx_backup.retire_log_changes) as logs,
       (select count(*) from onyx_backup.retire_routine_changes) as routine_entries,
       (select count(*) from onyx_backup.retire_merge_changes) as merges;           -- what was re-pointed
```

Rollback: `supabase/rollbacks/202612290000_retire_default_exercises.down.sql`, before the rollbacks of B and A. It restores the 15 `ex_*` rows and the earlier values of the refreshed `lib_` rows from `onyx_backup`, and puts back exactly the journalled ids (inside a routine, entry by entry, so later edits are kept). References made since to a `lib_` row that C created by renaming (it disappears again) are pointed back at the `ex_*` row, because they would otherwise be orphaned. It then renames the backup and journal tables with a `_rolled_back_<time>` suffix (kept) so C can be applied again from a clean state. Risks: C touches every account's history at once and is the only step that rewrites existing ids, so keep the database backup until you have used the app on the result; a rollback after new routines were edited can leave a routine with a doubled entry (not de-duplicated); a device that stays offline with old data is handled by the app (see above), a client running a very old cache is handled by the optional second run.

Offline writes and merges: a log or routine queued offline under a custom id that has been merged by the time it is replayed is sent under the library exercise's id (`src/lib/mergedExerciseIds.ts`; where a routine already holds that exercise, the hidden custom entry is left out of the replayed save). Known limits: a log re-pointed this way is not in the merge ledger, so undoing the merge leaves it on the library exercise. `onyx-mcp` keeps working after C (its preference for `ex_*` rows simply never applies any more); an assistant that still holds an old `ex_*` id from earlier in a conversation would log under it, which the optional second run of C re-points. Optional follow-ups there, in its own repo and not required: query, `muscle_group`, `equipment` and `limit` parameters on `get_exercises` (the full list is large for one tool call), and `log_lift` resolving a merged custom id through `custom_exercises.library_id` so an assistant working from stale context does not split history.

##### Library id and master list restrictions

`supabase/migrations/202612310000_restrict_library_writes.sql` (run after A and B, by the project owner) makes `custom_exercises.library_id` accept only NULL or a `library_id` of the master list (a trigger), and revokes INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES and TRIGGER on `global_exercises` from `authenticated` and `anon` (SELECT stays). It changes no rows, stops without changing anything if an existing `library_id` is unknown, and is safe to run again. Back up the database first; deploy order with the app image does not matter. Rollback: `supabase/rollbacks/202612310000_restrict_library_writes.down.sql` (roll this one back before A or B; the removed grants were recorded in `onyx_backup` and are restored).

```sql
select has_table_privilege('authenticated', 'public.global_exercises', 'INSERT, UPDATE, DELETE');  -- false
select has_table_privilege('authenticated', 'public.global_exercises', 'SELECT');                  -- true
select tgname from pg_trigger where tgrelid = 'public.custom_exercises'::regclass and not tgisinternal;  -- custom_exercises_library_id_check
```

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

After the master-list migrations (read-only checks; the migration files end with the same ones):

```sql
-- 680 library exercises, one row each; after migration C no ex_* row is left (ex_rows = 0)
select count(*) as total, count(library_id) as with_library_id,
       count(*) filter (where id like 'ex\_%') as ex_rows
from public.global_exercises;

-- global_exercises is still read-only for users (expect false) and the new column is readable (expect true)
select has_table_privilege('authenticated', 'public.global_exercises', 'INSERT') as can_write,
       has_column_privilege('authenticated', 'public.global_exercises', 'library_id', 'SELECT') as can_read_library_id;

-- UPDATE on custom_exercises is the library_id column only (expect one row, library_id; and false)
select a.attname from pg_attribute a
where a.attrelid = 'public.custom_exercises'::regclass and a.attnum > 0 and not a.attisdropped
  and has_column_privilege('authenticated', a.attrelid, a.attnum, 'UPDATE');
select has_table_privilege('authenticated', 'public.custom_exercises', 'UPDATE');

-- the ledger has RLS and no anon access; before 202612310001 both merge functions are SECURITY INVOKER (prosecdef = false)
select relname, relrowsecurity from pg_class where relname = 'exercise_merges';
select proname, prosecdef, proconfig from pg_proc
where proname in ('merge_custom_exercise', 'unmerge_custom_exercise') and pronamespace = 'public'::regnamespace;
select has_function_privilege('anon', 'public.merge_custom_exercise(text, text)', 'EXECUTE') as anon_can_merge;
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

Tests mock the Supabase client and do not need real credentials. The migration tests (`supabase/tests/`) run the SQL files against a throwaway in-process Postgres, never a real project.

## Self-hosted deployment (Docker)

The included `Dockerfile` builds the app and serves it via nginx. Vite inlines environment variables at build time, so the Supabase credentials are passed as build args (not runtime env vars). `docker compose` reads them from your `.env` (or the shell):

```bash
docker compose up -d
```

The app is served on port `3010` by default; override with `PORT` (in `.env` or inline):

```bash
PORT=8080 docker compose up -d
```

`PORT` is the host port that compose publishes; it is mapped to container port `8080` and does not change the port the container listens on.

By default the port is published on all host interfaces, exactly as before. To publish it on one interface only, set the optional `BIND_ADDR` (in `.env` or inline). Use a LAN address (for example `BIND_ADDR=192.0.2.10`) for LAN-only access from other machines on that network, or `127.0.0.1` when a TLS reverse proxy or tunnel runs on the same host and connects to the published port on loopback; the port is then not reachable from the network. A loopback bind breaks a proxy or tunnel that reaches the container over the host's LAN address, so the published port must be reachable on the address your proxy uses. Use an IPv4 address; IPv6 literals are not supported or tested (they would need brackets in the compose ports string). When `BIND_ADDR` is unset or empty, the mapping is left unqualified and behaves as it did before. Changing `BIND_ADDR` applies when the container is recreated: run `docker compose up -d` after the change.

After changing a `VITE_*` value, rebuild with `docker compose up -d --build`. `nginx.conf` handles SPA routing so client-side navigation works behind nginx.

The container listens on port `8080` internally; the host port (`PORT`, default `3010`) is mapped to it, so the host-facing port is unchanged. Rebuild the image after pulling these changes (`docker compose up -d --build`).

The runtime is hardened:

- nginx runs as the unprivileged `nginx` user (uid/gid 101), not root.
- The root filesystem is read-only (`read_only: true`); `/tmp` is a tmpfs capped at 64m and holds the pid file and nginx temp paths.
- All Linux capabilities are dropped (`cap_drop: [ALL]`) and `no-new-privileges` is set.
- The container is capped at 100 processes (`pids_limit: 100`) and 128 MB of memory (`mem_limit: 128m`). nginx runs a fixed two worker processes (`worker_processes 2`) so the process count stays well under that cap.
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
- `Content-Security-Policy` (enforcing): `default-src 'self'`, `script-src 'self'` (no inline script, no `eval`), styles and fonts from this origin only, `worker-src 'self' blob:` (the confetti worker), `object-src 'none'`, `frame-ancestors 'none'`.
- `img-src` is `'self'` only, so `data:` images are blocked on purpose. Supabase MFA enrolment draws its QR code as a `data:` SVG: add `data:` to `img-src` if MFA is ever added.
- `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`.
- `Permissions-Policy` denying accelerometer, camera, geolocation, gyroscope, magnetometer, microphone, payment and USB.

The Supabase origin in `connect-src` (and its `wss://` form) is not stored in the repo: the Dockerfile renders it into the snippet at build time from the `VITE_SUPABASE_URL` build arg, keeping only scheme, host and port. The build fails if the value is unset or is not a plain `http(s)://host[:port]` URL.

When the app needs a new external origin, add it to `nginx-security-headers.conf`. Any new `location` in `nginx.conf` must include `/etc/nginx/security-headers.conf` itself, because `add_header` in a location replaces the headers inherited from the server level. Cache headers are not part of the snippet.

### Exercise 3D data hosting

Two sources serve the 3D clips; the app picks per exercise:

- **Baked fallback** (`public/exercise-3d/v1/`, about 10 MB, in git and the image): five lifts (clips, shared rigs, skins, equipment). Always available, served from `/exercise-3d/v1/` with a 30-day `Cache-Control`.
- **Hosted full set** (not in git, not in the image): about 300 MB, 680 exercises for both sexes, in a read-only named volume mounted at `/exercise-3d/v2/`. A one-off script fills it from the pinned library commit.

On the Log and Today screens the app probes `/exercise-3d/v2/index.json`. If it exists, "Exercise Guide" appears for every exercise in it (names are resolved through the generated catalog, loaded only in that case) and the player reads from the folder the index names. If it is missing (volume not filled yet, or the request fails) the app behaves exactly as before: only the five baked lifts show the button, from `v1`. A lift missing from the hosted index also falls back to `v1`. The decision lives in one module, `src/lib/exercise3d/dataSource.ts`. Why client-side and not an nginx fallback: nginx cannot tell "volume empty" from "one clip missing" without a second probe per file, while one index probe decides for the whole session and is easy to test; a missing hosted file is a plain 404.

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
- Every file is hashed (SHA-256) and compared to the committed `tools/exercise-data.manifest.json` (size and hash per file) as it streams past. A mismatch, a file not in the manifest, or a manifest file missing from the archive aborts the run. Sizes are compared before a file is written, tar header checksums are verified, and a global pax header that would change entries is refused.
- Files go to a `.staging-<version>` folder inside the volume, are renamed to `<volume>/<first 12 characters of the commit>/` only after everything verified, and `index.json` is written last (through a temp file and rename). Reinstalling a version already there swaps the folders with two renames. So a half-filled run never serves, and an earlier version stays active until the new one is complete. A failed run leaves no staged files behind; just re-run it. nginx never serves dot folders.
- It is idempotent: if the folder for the pinned commit already verifies, it only rewrites `index.json`.
- `--prune` deletes old version folders after a successful install. A client may still hold the old `index.json` (it is served stale-while-revalidate, and viewed files are cached for up to 60 days), so prune keeps the version that was active just before the current one, and any version that stopped being active less than 30 days ago (recorded in the never-served `.retired.json`; a folder with no record starts its 30 days at the first prune). Without `--prune` all old folders stay.

#### Update to a new library commit

1. Change the pin in `tools/exercise-library.json`, rerun `node tools/generate-exercise-catalog.mjs /path/to/library-checkout` (see "Exercise catalog and name mapping") and update the commit in [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).
2. Rebuild the manifest: `node tools/fetch-exercise-data.mjs --write-manifest` (streams the pinned archive and hashes it, writes nothing but the manifest) and commit it. Review the diff: clip files that changed are expected, unrelated churn is not.
3. Merge and build the new image, but run the fetch script with the new tools folder before deploying it. The new version lands in a new folder and `index.json` switches to it at the end; clients with the old index still find the old folder as long as it is kept, and `--prune` leaves it alone for 30 days (see above).

#### Rollback

Folders are immutable, so rollback is switching the index back: check out the old pin and manifest (or the old release of `tools/`) and run the script again. It finds the old folder complete, verifies it and rewrites `index.json` to point at it. To stop using the hosted set entirely, delete `index.json` from the volume; the app then uses the baked five lifts.

#### Serving and cache

- nginx serves `/exercise-3d/v2/` with the security headers and `Cache-Control: public, max-age=31536000, immutable` (the folders are versioned by commit); `index.json` is `no-cache`; a missing file is a 404.
- Loaded lazily: nothing is fetched until the Exercise Guide opens, and the player code (three.js) is a separate chunk. The Log and Today screens share one `ShowFormButton`; the Today screen keeps one sheet for all its cards.
- Cached only when viewed: the service worker never precaches clips, the player chunk, the three.js chunks (`three-*`) or the generated catalog chunk (cached in `exercise-catalog` the first time it loads). Viewed files go into a `CacheFirst` runtime cache (`exercise-3d-data`) capped at 400 entries (a viewed exercise is roughly 6 to 10 files) and 60 days, and dropped first if the browser runs short of storage (`purgeOnQuotaError`). The hosted `index.json` is served stale-while-revalidate (`exercise-3d-index`), so a new pin reaches a client on its second load. `/exercise-3d/` is excluded from the navigation fallback so a missing file is a real 404.
- **Settings, Clear Cached Guides** deletes those caches (and the older `exercise-3d-v1` cache); guides viewed later are fetched again. The caps are a starting point: check them on a phone.
- The male/female choice stays on the device (`onyx_form_sex`).
- Regenerate or widen the baked subset from a local checkout of the library: `node tools/copy-exercise-subset.mjs /path/to/talktofit-3d-exercises v1 [library-id ...]` (default: the five baked lifts). Then update `BUNDLED_IDS`, the fallback name table in `src/lib/exercise3d/catalogMap.ts` and `catalogSubset.ts` to match.
- Licences: `public/exercise-3d/v1/` for the baked set; the hosted folder carries `LICENSE-talktofit-3d-exercises.txt` and `equipment/gym3d-LICENSE.txt` (MIT, covering the library data and the gym3d machine and bench meshes). See also [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).

#### Exercise catalog and name mapping

The library's `catalog.json` (680 exercises) is turned into a committed lookup table so exercise names can be mapped to library ids without bundling any clip data.

- **Generator**: `node tools/generate-exercise-catalog.mjs /path/to/talktofit-3d-exercises` writes `src/lib/exercise3d/catalog.generated.json` (id, name, derived muscle group and equipment, spelling aliases, muscles, mistakes; about 265 kB, 23 kB gzipped). Output is deterministic: sorted by id, no timestamps. `--sql <file>` also writes the seed `insert` statements for the master exercise list (not applied by anything yet). The synonyms of `exercise-overrides.json` are merged into each entry's `aliases` (normalised, deduplicated, never the entry's own name), in the catalog and in the seed rows, which feeds picker search and Review matches; the 3D name lookup itself is unchanged, because synonyms already took precedence there. Local files only; Node 22 or newer.
- **Pinned commit**: the checkout must be at the commit in `tools/exercise-library.json`, which is also recorded inside the generated file and must match the commit in [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md). To move to a newer library commit, change the pin, rerun the generator, commit the result and update the notices. `--check` regenerates in memory and fails if the committed file is stale; run it after any pin change (the unit tests cannot, because they never use the real library).
- **Overrides**: `src/lib/exercise3d/exercise-overrides.json` holds hand-written `synonyms` (normalised name to library id, e.g. "lat pull down") and `redirects` (a renamed or removed library id to its current id, so stored ids keep resolving). The generator refuses overrides that point at unknown ids. The short names of the former built-in defaults ("pull up", "leg curl", "face pull", "calf raise", "bicep curl", "dumbbell row", "lunges", "tricep extension") are synonyms too, so a custom exercise with that name still resolves its Exercise Guide clip by name; the guide lookup never reads `library_id` or the id. Migration C (see "Retiring the built-in defaults (C)") supplies the matching `aliases` on the library rows, which supersedes the earlier note that a database with A already applied would need a follow-up migration for them.
- **Master list**: `node tools/generate-exercise-catalog.mjs --migration` rewrites the master-list migration from the committed catalog (no library checkout needed), see "Master exercise list migrations".
- **Lookup**: `getLibraryExerciseId(name)` resolves the five bundled lifts immediately. After `loadExerciseCatalog()` (a dynamic import, so the catalog is its own lazy chunk and not part of the main bundle) it resolves any library exercise by name, alias or synonym. `canShowForm` is true for the five baked lifts, and for every id in the hosted index once that is known (components call `useExerciseData()` so they update when the index and catalog arrive).
- Why derived equipment and groups: the upstream catalog has neither; they are a name-based heuristic meant for filtering, not library data.

### Pinned base images

The `Dockerfile` pins both base images (Node and nginx, each on a specific Alpine release) to an exact version tag and the digest of that tag's multi-platform image index (`image:tag@sha256:...`), so a re-pushed tag cannot change the build input. The digest is what gets pulled; the tag is there for readers. To bump a pin, choose a new exact tag, read its index digest from the registry (`docker buildx imagetools inspect <image>:<tag>`, the top-level `Digest` line), update both in the matching `FROM` line, rebuild with `docker compose build`, and re-verify that the container serves `index.html` and the `/assets/` files before deploying.

Review both pins on a regular cadence (monthly is a sensible default) and whenever a security advisory affects Node or nginx, because the locally built image is not covered by the registry-stack update job. Each review: check for newer exact tags (and whether a current tag was re-pushed under a new digest), bump the `FROM` lines, rebuild, and run the verification above.

The build installs no OS packages: package fixes arrive with a base tag or digest bump, so a given pin always builds from the same packages.

## Claude Code / MCP tooling (optional)

You do not need this to run or develop the app. The repo includes a read-only Supabase MCP server config (`.mcp.json`) for use with Claude Code, so the assistant can inspect your project's schema and data. To use it:

1. Generate a personal access token in the Supabase dashboard (Account Settings -> Access Tokens).
2. Provide `SUPABASE_ACCESS_TOKEN` (the token, a secret) and `SUPABASE_PROJECT_REF` (your project's reference ID) to Claude Code through its environment: export them in your shell, or put them in an `env` block in the gitignored `.claude/settings.local.json`. Claude Code reads them from its own environment, not from `.env`.

If `SUPABASE_PROJECT_REF` is unset, only the Supabase MCP server fails to start; the app is unaffected. Never commit the token.
