CREATE TABLE watched_games (
  owner_id TEXT NOT NULL,
  id TEXT NOT NULL,
  sport TEXT NOT NULL,
  league TEXT NOT NULL,
  team1 TEXT NOT NULL,
  team2 TEXT NOT NULL,
  game_date TEXT NOT NULL,
  notes TEXT NOT NULL,
  match_key TEXT NOT NULL,
  revision INTEGER NOT NULL DEFAULT 1,
  deleted INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (owner_id, id)
);
--> statement-breakpoint
CREATE UNIQUE INDEX watched_games_live_match ON watched_games (owner_id, match_key) WHERE deleted = 0;
--> statement-breakpoint
CREATE INDEX watched_games_import_match ON watched_games (owner_id, match_key);
