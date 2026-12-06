# Contributing

Thanks for wanting to help. Pantry is a small, opinionated home app: it tracks food at
home (pantry, fridge, freezer) and tries to need as little typing as possible. Changes that
keep it that way are the most welcome.

## Before you start

- For anything bigger than a fix, open an issue first, so we can agree on the idea before
  you spend time on it.
- Food only: tools, lending and general home inventory are deliberately out of scope.
- Keep it one container with no external services: SQLite, no extra database or queue.

## Running it

```bash
npm install
npm run dev                      # http://localhost:5190, data in ./data
DATA_DIR=/tmp/pantry npm run dev # or a throwaway database
```

The first start prints a setup code in the terminal; open `/setup` with it.

The wall scanner's screens run on your PC without the hardware (Docker and an X11 desktop):

```bash
esphome/sim/run.sh     # opens the screen in a window
esphome/sim/scan 4006381333931
```

Firmware for the real board: copy `esphome/secrets.example.yaml` to `esphome/secrets.yaml`,
then `esphome/tools/build-firmware.sh`.

## Style

- Words on screen are plain and short ("Take out", "Use soon"), the same on the phone and
  the wall.
- Comments say why, not what.
- Server code lives in `src/lib/server/`; `inventory.js` is the stock logic, `db.js` the
  schema and its changes. Database changes must upgrade an existing database in place.
- Check `npm run build` passes, and try your change on a phone-sized screen.

## Pull requests

One change per pull request, with a short description of what it does and how you tried it.
Screenshots help for anything on screen.

## Releases

Bump `version` in `package.json`, commit, then tag and push: `git tag v0.2.0 && git push origin v0.2.0`.
GitHub Actions builds the image as `:0.2.0` and `:0.2`; write the release notes on GitHub from the tag.
