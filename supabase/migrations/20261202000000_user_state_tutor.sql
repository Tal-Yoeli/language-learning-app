-- Cross-device sync for guided-lesson data (Phase 2 of the tutor upgrade).
--
-- Why: lessons, in-progress state and lesson history (the evidence the learner
-- model is built from) were stored only on the device that ran them. This
-- adds a third document next to `library` and `activity` in the existing
-- per-user row, so they follow the account.
--
-- Kept separate from `library` on purpose: the library syncs as a whole
-- (last write wins), while the tutor document is merged lesson by lesson on
-- the client, so the two must not share a column or a timestamp.
--
-- Additive only: two nullable columns on an existing table. Nothing is read,
-- altered or dropped; existing rows keep working, and the existing RLS
-- policies on user_state (owner-only select/insert/update) already cover the
-- new columns. Apps that predate this migration simply never touch them.
--
-- Backup: no existing data is modified, so no backup is required. To keep a
-- copy anyway before applying:
--   create table public.user_state_backup_20261202 as select * from public.user_state;
--
-- Rollback (loses only the synced lesson copies; every device keeps its own
-- local copy and re-uploads it if the columns come back):
--   alter table public.user_state drop column if exists tutor_updated_at;
--   alter table public.user_state drop column if exists tutor;

alter table public.user_state
  add column if not exists tutor jsonb,
  add column if not exists tutor_updated_at timestamptz;
