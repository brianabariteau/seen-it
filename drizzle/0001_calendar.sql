ALTER TABLE watched_games ADD COLUMN status TEXT NOT NULL DEFAULT 'watched' CHECK (status IN ('planned', 'watched', 'live', 'replay'));
--> statement-breakpoint
ALTER TABLE watched_games ADD COLUMN watched_on TEXT;
--> statement-breakpoint
ALTER TABLE watched_games ADD COLUMN planned_on TEXT;
