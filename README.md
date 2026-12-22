# TrackNYC Web

A live map of NYC subway and LIRR trains that runs entirely in the browser, so it can be hosted
on GitHub Pages with no server.

- The page reads the MTA's GTFS-realtime feeds directly and works out train positions itself.
  Subway trains have no GPS underground, so their positions are estimates based on predicted
  arrival times.
- The MTA's timetable downloads cannot be fetched from a browser, so `npm run data` packages them
  into the site. The deploy workflow refreshes them daily.

## Tracks, lanes and crossings

`npm run data` also builds the track layout (`scripts/build-tracks.mjs`):

- Route shapes that share track are merged onto one centreline, striped with each line colour.
- Trains keep to the right of their direction of travel; express trains use the inner lanes.
- Station complexes and elevated or underground sections come from the MTA's
  [Subway Stations](https://data.ny.gov/d/39hk-dx4f) list.
- No feed says how deep a tunnel is. Where tunnels cross, the order is estimated from when each
  division was built, and can be corrected in `scripts/overrides.json`, which also holds the East
  River bridges. Add `?debug=crossings` to the address to see which line is drawn on top.

Lane positions are this map's own layout, not surveyed track.

## Run it

```bash
npm install
npm run data     # download the timetables and station list (once, then whenever they change)
npm run dev      # http://localhost:5173
npm test
```

## Deploy

1. Push this folder to a public GitHub repository, on the `main` branch.
2. In the repository, open Settings → Pages and set Source to **GitHub Actions**.
3. Run the "Deploy to GitHub Pages" workflow from the Actions tab.

GitHub pauses scheduled workflows in a repository with no activity for 60 days. If the timetables
stop refreshing, re-enable the workflow from the Actions tab.

Unofficial. Not affiliated with or endorsed by the MTA.
