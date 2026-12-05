# Courtside Stat Desk

High school basketball stats for live broadcasts: iPad stats entry with a running game clock, an announcer booth screen, broadcast graphics for OBS, live UNO Overlays updates and Stream Deck control. It's the basketball version of [StatWoman](https://github.com/aaronjaillet/statwoman).

## Download

- **Mac:** [CourtsideStatDesk-Mac.zip](https://github.com/aaronjaillet/courtside-stat-desk/raw/main/download/CourtsideStatDesk-Mac.zip)
- **Windows:** [CourtsideStatDesk-Windows.zip](https://github.com/aaronjaillet/courtside-stat-desk/raw/main/download/CourtsideStatDesk-Windows.zip)

Both need [Node.js](https://nodejs.org) (LTS) installed once. Each zip has a *Read me first* file with the steps.

## Updates

Courtside Stat Desk checks this repo each time it opens and installs a newer version on its own. Your games, rosters, logos, headshots and UNO settings are never touched; they live in **Desktop › Courtside Stat Desk** (versions before 1.17 used Documents; the new launcher moves that folder to the Desktop the first time it opens).

## Fan link

Share › **Turn on fan link** gives fans a public address for live scores, box scores and play-by-play on their phones, from anywhere. Fans see only that page. It uses Cloudflare's free quick tunnel (downloaded the first time, no account), and the address changes each time you turn it on.

## Access PIN

Setup › Access PIN makes iPads and other computers enter a PIN once before they can change anything. The Courtside computer itself never needs it, and the graphics pages for OBS stay view-only without it. A Stream Deck on another computer needs the key that the Stream Deck page adds to each address. Courtside also refuses commands that other websites try to send it. The PIN is stored hashed in Desktop › Courtside Stat Desk › security.json; delete that file to remove a forgotten PIN.

## What's here

- `app/`: the program (the version number is in `app/version.json`)
- `launchers/`: the Mac and Windows launchers, icons and the packaging script
- `download/`: the installer zips linked above

Full instructions are in [app/README.md](app/README.md).
