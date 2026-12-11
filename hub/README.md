# Games home page (one link for every game)

**Live at https://1rebelathleticsstats.com** (Cloudflare Worker `rebel-live`, code in `worker.js`). It serves `index.html` straight from this repository, so to change the game list, edit `SETTINGS` in `index.html` and commit; the site updates within about 5 minutes (GitHub and Cloudflare caching). Tunnels: `courtside-basketball` (basketball.1rebelathleticsstats.com → 127.0.0.1:8789) and `statwoman-football` (football.1rebelathleticsstats.com → 127.0.0.1:8797).

The steps below are for setting it up somewhere else.

`index.html` is a single page that lists every game you stream, basketball (Courtside) and football (StatWoman), with the live score, period and clock. Fans open one address, such as `yourdomain.com`, and tap the game they want. It updates by itself every 15 seconds.

Each game shows as **Live**, **Pregame** or **Final** on its own. Live games go to the top. A game whose computer is off, or whose fan link isn't on, shows **Not live right now**.

It needs Courtside 1.48 / StatWoman 1.17 or newer, plus a **permanent fan link address** for each game. Quick-tunnel (`trycloudflare.com`) addresses change every time and won't work here.

## 1. List your games
Open `index.html` in a text editor (TextEdit on a Mac: Format › Make Plain Text; Notepad on Windows) and change `SETTINGS` near the top:

```js
const SETTINGS = {
  title: 'Live Stats',
  subtitle: 'Tap a game to follow along',
  games: [
    { label: 'Varsity Girls Basketball', url: 'https://girls.yourdomain.com' },
    { label: 'Varsity Boys Basketball',  url: 'https://boys.yourdomain.com' },
    { label: 'Football',                 url: 'https://football.yourdomain.com' },
  ],
};
```

Each `url` is a fan link's permanent address. Keep the quotes and the comma after each line. Add or remove lines as needed.

## 2. Put it online (free, Cloudflare Pages)
1. In the Cloudflare dashboard, open **Workers & Pages › Create**, choose **Pages**, then **Upload assets** (drag and drop).
2. Name the project (e.g. `live-stats`), drag in the folder that holds `index.html`, and **Deploy**.
3. In the project, open **Custom domains › Set up a custom domain** and enter your main address (`yourdomain.com`, or `live.yourdomain.com`). Cloudflare adds the DNS record for you.

## Changing the list later
Edit `index.html`, then in the Pages project choose **Create deployment** (or *Upload new version*) and drag the folder in again. The address stays the same.

## Games on at the same time
Every computer running a game at the same moment needs its **own** tunnel and token (Networking › Tunnels). Two computers running the same token split fans between them. One computer running both Courtside and StatWoman can share a tunnel with two routes: `HTTP 127.0.0.1:8789` (basketball) and `HTTP 127.0.0.1:8797` (football).

## Doubleheaders

One card per stats computer. With games on Courtside's schedule (Setup › Schedule), the card shows the game coming up as an *Up next* row with its time, and games that ended tonight as *Final · Girls* rows that open their box score. The card's label adds *Girls* or *Boys* from the game on.
