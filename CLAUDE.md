# Releasing a Courtside Stat Desk update

1. Change files in `app/` (the program the launchers run).
2. Bump `app/version.json` (e.g. 1.0 -> 1.1). Launchers only update when this number goes up.
3. Rebuild the installer zips in `download/` with `python3 launchers/package.py` (run from the repo root), so new installs start current.
4. Commit and push to `main`. Every Mac/Windows install picks it up the next time Courtside Stat Desk opens.

User data (games, rosters, logos, headshots, Captivate output) lives in Documents/Courtside Stat Desk and is never in this repo.
The app runs on port 8788 so it can run next to StatWoman (8787).
