-- A GitHub pull request routine's filters (repositories, authors, paths, forks, runs per pull request a day); empty: the
-- defaults. The fork already has this column (0257, a card's move narrowed by board and column, never null): kept as it is.
ALTER TABLE "routines" ADD COLUMN IF NOT EXISTS "event_filter" jsonb DEFAULT '{}'::jsonb NOT NULL;
