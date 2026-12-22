# TrackNYC Web

A live map of NYC subway and LIRR trains that runs entirely in the browser, so it can be hosted
on GitHub Pages with no server.

- The page reads the MTA's GTFS-realtime feeds directly and works out train positions itself.
  Subway trains have no GPS underground, so their positions are estimates based on predicted
  arrival times.
- The MTA's timetable downloads cannot be fetched from a browser, so `npm run data` packages them
  into the site. The deploy workflow refreshes them daily.

## Run it

```bash
npm install
npm run data     # download the timetables (once, then whenever they change)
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
