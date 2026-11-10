# Seen It

Seen It is a personal watch log for hockey and soccer. Search past games by team, league, or date, and get a warning if a matchup is already in your log. Use Calendar to plan games and mark them as watched live or on a later date.

Use Teams & Leagues to save competitions, club countries, and domestic league memberships. The game form lets you pick those entries or type a matchup manually. For international competitions, choose from all saved teams in the sport and filter each side by country.

## Run it locally

With Node.js 24 or newer, run `node dev.mjs` and open `http://127.0.0.1:4173/`. The preview uses a separate SQLite database and a test account. Run `node build.mjs` to generate the Worker without starting a server.

## Hosting and data

The hosted app runs on ChatGPT Sites. It uses the signed-in account ID supplied by Sites to look up games in D1. The deployment configuration is in `.openai/hosting.json`, and the database schema is in `drizzle/`.

If you used an earlier browser-only version, open the hosted app in each browser that has existing games. It will merge those entries into your account the next time you open it. The Backup menu exports and imports JSON files.
