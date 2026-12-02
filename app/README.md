# Courtside Stat Desk — basketball stats for Stream Deck + NewBlue Captivate

Courtside Stat Desk is StatWoman's basketball sibling. It runs on the broadcast computer. You enter stats on an iPad (or any touchscreen or laptop) on the same Wi-Fi, the announcers follow along on their own iPads, and the files NewBlue Captivate reads are rewritten after every play. It doesn't need internet in the gym, and the only thing to install is Node.js.

It uses port **8788**, so it can run at the same time as StatWoman (8787) during the football/basketball overlap.

## Installing it as an app (Mac or Windows)

- **Mac:** unzip `CourtsideStatDesk-Mac.zip`, drag **Courtside Stat Desk.app** to Applications and open it. If macOS blocks it the first time, go to System Settings › Privacy & Security and click **Open Anyway**.
- **Windows:** unblock the zip (right-click › Properties › Unblock), unzip it somewhere permanent, then double-click **Courtside Stat Desk.vbs**. It adds an icon to the Desktop and Start menu.
- Both need Node.js (LTS) installed once from nodejs.org. The app tells you if it's missing.
- Your data is in **Documents › Courtside Stat Desk**.
- **Quit** (top right on the broadcast computer) stops it. Closing the window keeps it running so the iPads stay connected.
- Updates install themselves from GitHub each time it opens, the same way StatWoman's do.

## Setup (one time per opponent)

Press **⚙ Setup** and enter both teams: name, abbreviation, scorebug name, colors and roster. You can paste rosters straight from a spreadsheet (number, name, position, year, height, booth note; one player per line).

The game settings default to NFHS high school rules: **8-minute quarters, 4-minute overtime, 5 timeouts, and team fouls that reset every quarter with the two-shot bonus on the 5th foul**. If your league still plays the older rule, switch to *Reset each half · 1-and-1 on 7th, double bonus on 10th*. You can also choose halves, a different foul-out number, and whether the clock stops by itself on whistles.

The sample game opens with the Vestavia Hills colors and logo and **made-up sample players**. Replace both rosters before your first game.

## Game night flow (stats iPad, held sideways)

The screen has three columns: the away team on the left, the home team on the right, and the action pad in the middle.

1. **Starters:** tap five bench players for each team. They go straight onto the floor.
2. **Tip:** tap *Tip won by …*. That also sets the possession arrow.
3. **Clock:** tap **▶ START** (or press the Space bar). Every play is stamped with this clock, which is what gives you **minutes played, plus/minus and time of possession**. The clock stops by itself on fouls, timeouts, violations and held balls; tap START again on the inbound. Tap the clock digits to type a correction (`512` = 5:12), or use −1/+1 to match the gym scoreboard.
4. **Stats are player first:** tap the player, then what they did: **2 ✓ / 3 ✓ / FT ✓**, **2 ✗ / 3 ✗ / FT ✗**, **REB**, **AST**, **TO**, **STL**, **BLK**, **FOUL**.
5. A **follow-up bar** suggests the next tap. You can always ignore it and keep going:
   - after a made basket: *Assisted by?* (plus *In the paint* / *Fast break*)
   - after a miss: *Rebound?* (all ten players and both team rebounds) and *Blocked by?*
   - after a turnover: *Stolen by?* and the kind of turnover
   - after a steal: *Who turned it over?*
   - after a foul: the kind of foul (personal, shooting, offensive, technical, intentional, flagrant) and *Fouled who?*. Tapping the fouled player selects them, so their free throws are one tap each.
6. **Subs:** tap a bench player, then the player coming out.
7. **Team stats:** tap the team's name bar, then REB (team rebound) or TO (team turnover). Each team also has **Timeout** and **Bench technical** buttons.
8. **Shot chart (optional):** tap the court where the shot was taken, then the shot button. The court tells you whether it was a 2 or a 3, and paint shots are marked automatically.
9. **End period** (tap twice) moves to the next quarter, resets team fouls, resets the clock and gives the ball to the arrow team. It goes to overtime when the game is tied and shows FINAL when it isn't.
10. **Mistake?** Tap any play in *Plays* to change it or delete it. Everything after it is recalculated, because the game is stored as a play log and replayed (the same as StatWoman).

Worked out automatically: score by period, team fouls and bonus, timeouts left, possession and the arrow, fouled out (5), offensive and defensive rebounds, points off turnovers, second-chance points, bench points, largest lead, longest run, lead changes and ties, possessions, and time of possession.

Keyboard (laptop): `Space` start/stop clock · `Ctrl+Z` undo · `Esc` clear.

If the Wi-Fi drops, the stats iPad shows a red bar and keeps every play you enter. They send automatically, in order, when it reconnects.

## iPads: stats entry and announcer booth

1. On the broadcast computer, press **📲 Share**. It shows two QR codes: **Stats entry** and **Announcer booth**.
2. Scan them with each iPad's camera. In Safari, tap Share › **Add to Home Screen** to get **Courtside** and **Booth** icons that open full screen.

The **booth screen** is read-only and updates live:
- the scoreboard with the clock, fouls, bonus, timeouts, the arrow, and who has the ball
- each team's five on the floor with tonight's line, minutes and foul count (orange at 4, red at 5)
- **Talking points**, written automatically: runs ("VHHS is on an 8-0 run"), field-goal droughts, foul trouble, hot shooters, double-double watch, the bonus, rebounding edge, points off turnovers, second-chance and bench points
- box scores, team stats, score by period, play-by-play and shared notes
- tap a player for their full line, a **prep note** that's saved for the crew, and **Request graphic**. The request pops up on the stats screen under *Booth requests*.

## Broadcast graphics

Your Captivate templates read the CSV files in the **output** folder. `/deck` lists every file and column. The main ones are `scorebug.csv` (with a live clock), `featured.csv`, `team_stats.csv`, `home_players.csv` / `away_players.csv`, `oncourt.csv`, `leaders.csv` and `linescore.csv`. While the clock runs, `scorebug.csv` and `clock.txt` are rewritten four times a second.

Courtside also has its own animated graphics at **http://<computer>:8788/gfx**, in the same Vestavia style as StatWoman's:
- a **scorebug** with logos, a running clock (tenths under a minute), timeout pips, team fouls, a BONUS tag, the possession arrow, a ball indicator and an info tab (TIMEOUT VHHS, HALFTIME, FINAL, "VHHS 8-0 RUN", or your own text)
- a **player lower third** (headshot or big number, bio, four stat boxes: PTS/REB/AST/FG, or shooting, or defense)
- **full-screen boards:** team stats, game leaders, score by period, on the floor (both fives), each team's box score, and a shot chart

Split it into sources with `?only=scorebug`, `?only=lower` or `?only=board`. Other options: `?pos=top`, `?runs=0`, `?autohide=8`, `?bg=00ff00`.

**Logos and headshots:** `assets/logos/VHHS.png` (file name = team abbreviation) and `assets/headshots/VHHS/23.png` (folder = abbreviation, file = jersey number or last name).

## Stream Deck

Open **http://localhost:8788/deck** for every button address, each with a Copy button. Use the built-in **Website** action with *Access in background* ticked, or API Ninja. The most useful buttons:

- `/sd/clock/toggle` start/stop the clock, `/sd/clock/set?value=800`
- `/sd/feature/scorer?team=home`, `/sd/feature/rebounder`, `/sd/feature/assists`, `/sd/feature/shooter`, `/sd/feature/last`, `/sd/feature/next`, `/sd/feature/player?team=home&num=23`
- `/sd/board/team`, `/sd/board/leaders`, `/sd/board/linescore`, `/sd/board/lineups`, `/sd/board/shotchart`, `/sd/board/off`
- `/sd/timeout?team=home`, `/sd/endp`, `/sd/undo`, `/sd/request`, `/sd/info?text=SENIOR%20NIGHT`

The **graphic + animate in one press** Multi Action works the same as in StatWoman: the Courtside address, a 0.3 s delay, then your Captivate take button.

## After the game

**Setup › Box score** (text) or **Box score CSV** (both teams, every player, and team totals) for MaxPreps or the coach. **Save game file** keeps the whole play log, and **Start new game** archives the current game in `games/`.

## Files

```
server.js            local server, clock, Stream Deck endpoints, NewBlue output writer
engine.js            basketball rules + stats (replays the play log)
update.js            self-updater (GitHub: aaronjaillet/courtside-stat-desk)
public/index.html    stats entry          public/announcer.html  booth screen
public/gfx.html      broadcast graphics   public/deck.html       Stream Deck & NewBlue reference
assets/              logos/ and headshots/
output/              files for Captivate (created on first run)
games/               current.json + archived games
```
