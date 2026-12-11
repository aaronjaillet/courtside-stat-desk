# Courtside Stat Desk — basketball stats for OBS, UNO Overlays and Stream Deck

Courtside Stat Desk is StatWoman's basketball sibling. It runs on the broadcast computer. You enter stats on an iPad (or any touchscreen or laptop) on the same Wi-Fi, the announcers follow along on their own iPads, and your graphics update after every play: Courtside's own graphics as an OBS Browser Source, and your **UNO Overlays** fields through UNO's API. Stats entry, the booth and the OBS graphics don't need internet; the UNO link does, because UNO is a cloud service. The only thing to install is Node.js.

It uses port **8788**, so it can run at the same time as StatWoman (8787) during the football/basketball overlap.

## Installing it as an app (Mac or Windows)

- **Mac:** unzip `CourtsideStatDesk-Mac.zip`, drag **Courtside Stat Desk.app** to Applications and open it. If macOS blocks it the first time, go to System Settings › Privacy & Security and click **Open Anyway**.
- **Windows:** unblock the zip (right-click › Properties › Unblock), unzip it somewhere permanent, then double-click **Courtside Stat Desk.vbs**. It adds an icon to the Desktop and Start menu.
- Both need Node.js (LTS) installed once from nodejs.org. The app tells you if it's missing.
- Your data is in **Desktop › Courtside Stat Desk**.
- **Quit** (top right on the broadcast computer) stops it. Closing the window keeps it running so the iPads stay connected.
- Updates install themselves from GitHub each time it opens, the same way StatWoman's do.

## Setup (one time per opponent)

Press **⚙ Setup** and enter both teams: name, abbreviation, scorebug name, colors and roster. Paste a roster straight from MaxPreps, a school site or a spreadsheet: Courtside reads the columns in any order (it uses the header row when there is one, and otherwise recognizes grades like *Sr.* or *12th*, positions like *G/F* or *Guard*, and heights like *6'2"*), skips weight, and shows the roster as it read it (number, name, position, year, height) so you can check it before **Save setup**. Clear the box first to replace the old roster. You can also type one player per line: number, name, position, year, height, booth note.

**Rules menu:** pick *High school (NFHS)*, *College men (NCAA)* or *College women (NCAA)* and every setting below fills in. College men: two 20-minute halves, 5-minute overtime, team fouls reset each half with the 1-and-1 on the 7th and double bonus on the 10th. College women: 10-minute quarters, 5-minute overtime, 2-shot bonus on the 5th foul each quarter. Both use the college 3-point line (22' 1¾") for the shot-location court and the shot chart. Timeouts are set to 4; check that against your conference. Change anything afterwards and the menu shows *Custom*.

The game settings default to NFHS high school rules: **8-minute quarters, 4-minute overtime, 5 timeouts, and team fouls that reset every quarter with the two-shot bonus on the 5th foul**. If your league still plays the older rule, switch to *Reset each half · 1-and-1 on 7th, double bonus on 10th*. You can also choose halves, a different foul-out number, and whether the clock stops by itself on whistles.

The sample game opens with the Vestavia Hills colors and logo and **made-up sample players**. Replace both rosters before your first game.

### Team library and logos

Save a team once and load it from a list next time: in Setup, type a library name (e.g. *VHHS Girls*) and press **Save to library**. Next time pick it from **Load a saved team…** and press **Save setup**. **Import teams file** adds a whole set of teams at once, and **Export team library** saves them to a file to share or back up. The library is kept in `teams.json` in your data folder.

**Logo web address:** paste the address of a team's logo image and press **Get logo** (or just Save setup). Courtside downloads it into `assets/logos` under the team's abbreviation.

For a doubleheader, load the girls teams for the first game. After it, press **Start new game**, load the boys teams and save.

## Game night flow (stats iPad, held sideways)

The screen has three columns: the away team on the left, the home team on the right, and the action pad in the middle.

1. **Starters:** tap five bench players for each team. They go straight onto the floor.
2. **Tip:** tap *Tip won by …* when the ball is tipped. That starts the clock and sets the possession arrow.
3. **Clock:** after the tip, tap **▶ START** (or press the Space bar) whenever play resumes. Every play is stamped with this clock, which is what gives you **minutes played, plus/minus and time of possession**. The clock stops by itself on fouls, timeouts, violations and held balls; tap START again on the inbound. It starts by itself when the last free throw is missed (the ball is live), including the front end of a 1-and-1, but not after technical, intentional or flagrant free throws (that team keeps the ball). Tap the clock digits to type a correction (`512` = 5:12), or use −1/+1 to match the gym scoreboard.
4. **Stats are player first:** tap the player, then what they did: **2 ✓ / 3 ✓ / FT ✓**, **2 ✗ / 3 ✗ / FT ✗**, **REB**, **AST**, **TO**, **STL**, **BLK**, **FOUL**.
5. A **follow-up bar** suggests the next tap. You can always ignore it and keep going:
   - after a made basket: *Assisted by?* (plus *In the paint* / *Fast break*)
   - after a miss: *Rebound?* (all ten players and both team rebounds) and *Blocked by?*
   - after a turnover: *Stolen by?* and the kind of turnover
   - after a steal: *Who turned it over?*
   - after a foul: the kind of foul (personal, shooting, offensive, technical, intentional, flagrant) and *Fouled who?*. Tapping the fouled player selects them, so their free throws are one tap each.
6. **Subs:** tap a bench player, then the player coming out. Subs between free throws work too: the free-throw window sits over the middle column only, so both teams' players stay tappable and the window stays open for the next shot.
7. **Team stats:** tap the team's name bar, then REB (team rebound) or TO (team turnover). Each team also has **Timeout** and **Bench technical** buttons.
8. **Quick shot entry (fastest):** tap the court (top of the middle column) where the shot was taken. A window opens with three columns of the five players on the floor: **✓ Made**, **✗ Missed** and **Fouled** (no shot, free throws). One tap picks the result and the shooter. The court decides 2 or 3 and marks paint shots. It opens on the team with the ball; tap the other team's name to switch.
   - After a make the window closes and the follow-up bar shows *Assisted by?*, *In the paint* / *Fast break* and **And-1? Fouled by:**. Tap the defender and a big ✓ / ✗ for the free throw follows. The bar sits over the action buttons so the court never moves; tapping a player or **Done** brings the buttons back. Or ignore it and tap the court for the next shot.
   - After a miss: *Rebound?* (both teams and team rebounds) and *Blocked by?*.
   - *Fouled*: tap the defender, then one ✓ / ✗ per free throw (2, or 3 behind the arc). No shot attempt is charged. A missed last free throw asks for the rebound.
   - A made basket is 2 taps (spot, shooter); with its and-1 free throw, 4 (spot, shooter, fouler, FT ✓).
   - The player-first buttons still work, and their *Assisted by?* bar has the same **And-1** row.
9. **Media timeout** stops the clock and shows MEDIA TIMEOUT on the scorebug info tab without charging either team.
10. **End period** (tap twice) moves to the next quarter, resets team fouls, resets the clock and gives the ball to the arrow team. It goes to overtime when the game is tied and shows FINAL when it isn't.
11. **Match the gym scoreboard:** **± Adjust** (top bar) has − / + for each team's score, team fouls (this quarter or half) and timeouts left, plus who has the ball and the possession arrow. **Wrong team has the ball?** Tap **○ Ball** under the other team's name (one tap). To flip just the arrow, tap *Arrow → …* under the period twice. Each correction is saved as a play, so it shows in *Plays* and Undo works on it. The fan page shows score corrections but not the others.
12. **Mistake?** Tap any play in *Plays* to change it or delete it. For a missed shot or free throw, the *Rebound* box adds, changes or removes the rebound that follows it (pick a player, a team rebound, or None). **Entered something late (a missed sub)?** Enter it now, then tap it in *Plays*, type the real time in *Clock* and save: it moves to its place in the play-by-play, and minutes and +/- count from that time. Everything after it is recalculated, because the game is stored as a play log and replayed (the same as StatWoman).

Worked out automatically: score by period, team fouls and bonus, timeouts left, possession and the arrow, fouled out (5), offensive and defensive rebounds, points off turnovers, second-chance points, bench points, largest lead, longest run, lead changes and ties, possessions, points per possession, and time of possession.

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
- tap a player for their full line, a **prep note** that's saved for the crew, and **Request graphic**
- **📺 Request** asks the stats desk for any graphic: a player lower third (tonight, shooting or defense), a leader (top scorer, rebounder, assists, threes, steals + blocks) for either team, the team comparison or a team line, any full-screen board, or your own text. Requests show on the stats screen (a badge in the top bar and the *Booth requests* card) until someone presses **Load** or the `/sd/request` Stream Deck button; the booth sees what's still waiting and can withdraw its own.

## Shared games folder (every computer sees every game)

Each computer keeps its finished games in **Desktop › Courtside Stat Desk › games**. To share them, open **Setup › Shared games folder** on each Courtside computer and point it at the same synced folder: Google Drive, OneDrive, iCloud Drive or Dropbox, with that app installed and signed in to the same account. Courtside lists the ones it finds on the computer; tap one (it adds a *Courtside Stat Desk games* folder inside) and press **Use this folder**, or type a full folder path.

- **Start new game** then saves the finished game to the shared folder, and every computer sees it in **Past games**, season stats and last-game graphics.
- The game in progress always stays on the computer running it, so two computers open at once never overwrite each other.
- **Copy them to the shared folder** moves a computer's earlier games over (once per computer). Season ticks (Past games checkboxes) are shared too.
- If the cloud folder isn't there (its app closed, no sign-in), Courtside says so and saves to the computer until it's back. Copy those games over later with the same button.
- Use a folder just for Courtside. StatWoman games in the same folder are ignored, but keep them apart anyway.

## Team stats by quarter

The **Team** stats tab has **Game** (totals), one button per quarter (and overtime; the quarter being played is marked *now*) for both teams side by side, and **By quarter**: one team's stats with a column for each quarter plus the game total. Largest lead and longest run are counted inside each quarter.

The same by-quarter stats are on the **printable box score** (a *Team stats by quarter* section with a column per quarter plus the game, one table per team), the **booth** (the Team comparison card on the main screen has *Game · 1st · 2nd …* buttons, and the Team stats tab has the same buttons as the stats app), and the **fan page** (Team stats tab, *Game* or one quarter).

## Season and last-game graphics

Every game archived with **Start new game** feeds season stats. A season is a school year (August through July), and only games played **before tonight** count, so the numbers don't move while you enter stats. In **Setup › Past games**, untick a game (a scrimmage, say) to leave it out. Players are matched by jersey number and name (or number alone when a name is missing); teams by abbreviation, so keep each team's abbreviation the same all season.

**Girls and boys:** set **Teams are: Girls / Boys** in the game settings (Setup). Saved teams remember it, so loading *VHHS Girls* sets it for you. When it's set, season and last-game numbers only use past games tagged the same, so both teams can keep the same abbreviation (VHHS) on the scorebug. In **Setup › Past games**, the **Team** column shows each game's tag; games from before this setting are guessed from the team names (Girls, Lady…, Boys) or show **?**. Pick Girls or Boys for any **?** game so it counts. With *Teams are* left on *Not set*, every game with that abbreviation counts, as before.

- **Player graphics: Tonight / Season / Last game** in the on-air panel sets what a tap on a box score row (or *Last play's player*) shows. *Season*: PPG, RPG, APG and FG% with games played. *Last game*: their line from the team's previous game, the opponent and the result.
- **Team season** lower third: record, points for and against per game, shooting.
- **Season: away / home** boards: the team's season leaders (points, rebounds, assists, 3-pointers per game) next to the record and team averages.
- The booth's player card shows the season and last-game lines, and the booth can request all of these. Stream Deck: `feature/player?…&cat=season` or `&cat=last`, `feature/teamseason?team=home`, `board/season-home`.
- Season numbers only cover games you tracked, so an opponent's numbers only include games against teams you've broadcast.

## Fan link (live stats for fans, from anywhere)

**📲 Share › Turn on fan link** gives you a public web address (https://….trycloudflare.com) with a QR code. Fans and parents open it on their phones, in the stands or at home, with no Wi-Fi password: the scoreboard and running clock, each team's box score, team stats, score by period and play-by-play, updating every few seconds.

- Fans see only that page. No booth notes, player notes, booth requests, Setup, Stream Deck or UNO, and nothing can be changed from it.
- The Courtside computer needs internet. The first time, Courtside downloads Cloudflare's free `cloudflared` program (no account needed).
- **The address changes each time you turn the fan link on**, so share the new QR code or link each game. It stays on (and comes back when Courtside reopens) until you press **Turn off**.
- On the same Wi-Fi, the same page is also at `http://<this-computer>:8788/fans`.
- **Permanent address (one link all season):** with your own domain in a free Cloudflare account, create a tunnel (Networking › Tunnels › Create Tunnel), add a route › *Published application* with your address (e.g. `live.yourschool.com`) and Service **HTTP** `127.0.0.1:8789`, then paste the tunnel's token and the address into **Share › Fan link › Permanent address**. Every Courtside computer can use the same token; run one at a time.
- **Game date & time (Setup):** the fan link shows the game's pregame (with the tip-off time) starting 4 hours before. Until then it keeps the last final box score (for up to 24 hours after that final), or shows *No game right now · Next game …*. The games home page shows the next game as *Up next* with its day and time. Without a date & time, the last final stays until the first play. Start new game clears the date & time for the next game.
- **Doubleheaders (Setup › Schedule):** add the games coming up ahead of time (saved teams, Girls/Boys, date & time). The first one shows on the fan link and the games home page as *Up next* with its time. When a game ends, press **Start** on the next one: the finished game is archived (like Start new game) and the new teams, Girls/Boys and time load. Games that ended in the last 24 hours stay on the fan page and home page as *Final · Girls* rows; tapping one opens its box score (`?g=`) while the next game is on.
- **Season team stats board:** Graphics › Boards › **Season: team stats** (also on the Stream Deck and the booth request list) puts both teams' season numbers side by side, per game and from the games archived before tonight: record, PPG, opponent PPG, FG%, 3-pointers, 3PT%, FT%, rebounds, assists and turnovers. A team with no earlier games shows dashes.
- **After the game:** the fan link keeps the final box score up for 24 hours after the final, then shows *No game right now* until the next game starts. With the permanent address on 1rebelathleticsstats.com, the website keeps a saved copy for those 24 hours even if this computer is shut off.
- **One link for every game:** the `hub` folder in this repository is a games home page that lists every game you stream (basketball and football) with live scores; fans tap the one they want. See `hub/README.md`. Games on at the same time each need their own tunnel.
- Fans' phones load the page through this computer's internet connection. The page is small and only re-sends when something changes, so it's light, but on a weak connection that also carries the stream, keep an eye on it.

## OBS

Courtside's graphics are a transparent 1920×1080 web page at **http://localhost:8788/gfx**, in the same Vestavia style as StatWoman's. In OBS: **Sources › + › Browser**, paste the address, set Width **1920** and Height **1080**. It has:
- a **scorebug** with logos, a running clock (tenths under a minute), timeout pips, team fouls, a BONUS tag, the possession arrow, a ball indicator, and an info tab (TIMEOUT VHHS, HALFTIME, FINAL, "VHHS 8-0 RUN", or your own text)
- a **player lower third** (headshot or big number, bio, four stat boxes: PTS/REB/AST/FG, or shooting, or defense)
- **full-screen boards:** team stats, game leaders, score by period, on the floor (both fives), each team's box score, and a shot chart

**Scorebug during graphics** (Setup): by default the scorebug steps aside while a lower third or full-screen board is on and comes back half a second after it clears. Choose *Hide for full-screen boards only* or *Always show* instead. A UNO scoreboard can follow the same rule: on the UNO page, set it to *always, except while a graphic is on*.

Use only the parts you want with separate sources: `?only=scorebug`, `?only=lower` or `?only=board`. If your scorebug lives in UNO, you could add just the Courtside boards, for example. Other options: `?pos=top`, `?runs=0`, `?autohide=8`.

**Logos and headshots:** `assets/logos/VHHS.png` (file name = team abbreviation) and `assets/headshots/VHHS/23.png` (folder = abbreviation, file = jersey number or last name).

## UNO Overlays

Courtside can fill in your existing UNO overlays (scoreboard, lower thirds, anything with fields) as the game happens.

1. In UNO, open the overlay, press **Share** and copy the **API URL**.
2. In Courtside, open **🟧 UNO** (or http://localhost:8788/uno), paste it, choose whether UNO's *Team 1* is home or away, and press **Connect & read fields**.
3. Courtside lists every overlay and field and makes a first guess at what goes in each one (score, period, fouls, bonus, timeouts, possession, team names, colors, the featured player's name, number and stat line…). The *Will send* column shows the value right now. Change any guess, tick **Send live stats to UNO**, then **Save**.
4. **Clock:** map *Clock minutes*, *Clock seconds* and *Clock start/pause* to the matching fields of a UNO scoreboard, and UNO runs its own smooth clock. Courtside sets the time and starts or pauses it each time you start, stop or correct the clock on the iPad. For a plain text clock field use *Clock text*, which updates once a second.
5. **Show/hide:** each overlay can show itself *when the lower third is on* (good for a UNO player lower third: press a Courtside lower-third button and the UNO graphic fills in and animates in) or *when a full-screen board is on*, or you can keep controlling it in UNO or from the Stream Deck (`/sd/uno/show?overlay=NAME`).

**Logos and headshots** go to UNO as web addresses on the Courtside computer. By default that's its network address, so they show up whether OBS runs on the same computer or another one on the network; the *Logos and photos are sent from* menu on the UNO page lets you pick a different address (for example when the computer has a VPN).

Only fields that changed are sent, one at a time. If UNO can't be reached, the UNO page shows the error and stats entry carries on as normal.

**Other tools:** Courtside also writes the stats as CSV/JSON files in the **output** folder (scorebug, featured player, team stats, box scores, on the floor, leaders, score by period, plus `clock.txt` for an OBS text source). You don't need them for OBS or UNO, but they're there if you ever use vMix, H2R or NewBlue.

## Stream Deck

Open **http://localhost:8788/deck** for every button address, each with a Copy button. Use the built-in **Website** action with *Access in background* ticked, or API Ninja. The most useful buttons:

- `/sd/clock/toggle` start/stop the clock, `/sd/clock/set?value=800`
- `/sd/feature/scorer?team=home`, `/sd/feature/rebounder`, `/sd/feature/assists`, `/sd/feature/shooter`, `/sd/feature/last`, `/sd/feature/next`, `/sd/feature/player?team=home&num=23`
- `/sd/board/team`, `/sd/board/leaders`, `/sd/board/linescore`, `/sd/board/lineups`, `/sd/board/shotchart`, `/sd/board/off`
- `/sd/timeout?team=home`, `/sd/media`, `/sd/endp`, `/sd/undo`, `/sd/request`, `/sd/info?text=SENIOR%20NIGHT`

- `/sd/uno/show?overlay=NAME`, `/sd/uno/hide?overlay=NAME`, `/sd/uno/sync`

Courtside's OBS lower third animates in by itself when you press a lower-third button. A UNO lower third set to *show when the lower third is on* does too.

## After the game

**Setup › 🖨 Print box score** opens a one-page box score for coaches (logos, score by period, both teams' player lines with totals and shooting percentages, team stats). Print it, or choose *Save as PDF* as the printer to email or text it. It works mid-game too, for a halftime sheet. **Setup › Box score** (text) or **Box score CSV** (both teams, every player, and team totals) for MaxPreps or the coach. **Save game file** keeps the whole play log, and **Start new game** archives the current game in `games/`.

**Setup › Past games** lists every archived game, newest first, with the final score. **🖨 View / print** opens that game's printable box score, **CSV** downloads its box score, and **⬇** downloads the game file. None of these change the game you're on.

## Files

```
server.js            local server, clock, Stream Deck endpoints, data files
uno.js               UNO Overlays sync (settings in uno.json in your data folder)
engine.js            basketball rules + stats (replays the play log)
update.js            self-updater (GitHub: aaronjaillet/courtside-stat-desk)
public/index.html    stats entry          public/announcer.html  booth screen
public/gfx.html      OBS graphics         public/deck.html       Stream Deck, OBS & UNO reference
public/uno.html      UNO field mapping    public/fans.html       fan page (fan link)
fanlink.js           fan link: fan-only server + Cloudflare quick tunnel
assets/              logos/ and headshots/
output/              CSV/JSON data files (created on first run)
games/               current.json + archived games
```
