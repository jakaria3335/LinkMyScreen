# LinkMyScreen

Remote control for Mac, Windows and Chrome: see a screen, use its mouse and keyboard, and move files both ways.
Works over the internet and on the same Wi-Fi. For daily use see `../HOW TO USE.md`; for the first plan see `../PLAN.md`.

- Meeting point and Chrome page: https://linkmyscreen.linkmyscreen.workers.dev (on the owner's Cloudflare account)

## Building

Needs Node 22, and Xcode command line tools on a Mac. Build on the computer's own disk: on an exFAT drive it takes many GB and
Mac app signing can fail.

    npm ci
    npm test
    npm run dist        # Mac .dmg, in release/
    npm run dist:win    # Windows .exe, built on the Mac

Branches, commits and releases: `../CONTRIBUTING.md`.

## Commands

- `npm test`: unit and security tests
- `npm run test:session`: full session on the same network, app and Chrome
- `npm run test:relay`, `npm run test:session-relay`: the meeting point, run locally
- `npm run test:menu`: the home screen, menu and About
- `npm run test:app-connect`: app to app, with saved computers and every End button
- `node test/bandwidth.mjs`: data used per second (after `npm run build`)
- `node test/windows-real.mjs`, `node test/update-real.mjs`: real mouse and real update on Windows; run by GitHub
- `node test/smooth.mjs`: follows the picture from the screen to the viewer; `FAR=125` acts like the other side of the world
- `node test/encoders.mjs`: how fast this computer makes the picture in each video format
- `node test/crash.mjs`: crashes the sharing window and checks that it recovers
- `npm start`: run without installing

The session tests need Google Chrome in Applications. They use a test picture and make no real clicks.

## Where things are

- `src/main/main.ts`: windows, settings, saved computers, starting and stopping a session
- `src/main/server.ts`: sign-in on the shared computer, and the same-Wi-Fi server
- `src/main/relay.ts`: the connection to the meeting point
- `src/main/files.ts`: file transfer and the one-folder limit (`~/LinkMyScreen` unless changed)
- `src/main/input-worker.ts`: runs mouse and keyboard in a process of its own, so a busy window can never block them
- `src/main/menu.ts`: the menu
- `src/main/health.ts`: crash marker, safe picture mode and the problem log (`log.txt` in the app's data folder)
- `src/main/updater.ts`: finds, checks and installs new versions; `update-key.txt` is the public half of the update key
- `src/main/input.ts`, `native/mac/input.swift`: mouse and keyboard on a Mac
- `src/main/wininput.ts`, `native/win/koffi`: mouse and keyboard on Windows (`SendInput`)
- `src/app`: the app's screens; `host.ts` sends the picture and sets the data limits
- `src/web`: the page that controls another computer, used by Chrome and by the app
- `src/shared/pake.ts`: password check; `src/shared/trust.ts`: saved computers
- `relay/worker.ts`, `wrangler.jsonc`: the meeting point on Cloudflare
- `relay-url.txt`: the meeting point's address, built into the apps

## Meeting point

It introduces the two computers and passes signed messages. It never learns the password. Picture, mouse and files go
directly between the computers. When a network blocks that, both apps carry the same encrypted picture through the
meeting point (`src/main/tunnel.ts`, `/tunnel` in `relay/worker.ts`). A viewer in Chrome cannot do that and needs TURN.

- Update it after changing `src/web`, `src/shared`, `src/ui` or `relay`: `npx wrangler login` once, then `npm run relay:deploy`.
- Optional TURN, for networks that block direct links: create a TURN key in the Cloudflare dashboard (Realtime > TURN),
  then `npx wrangler secret put TURN_KEY_ID` and `npx wrangler secret put TURN_KEY_API_TOKEN`.
  Any other TURN service works too: set `TURN_URLS`, `TURN_USERNAME` and `TURN_PASSWORD` the same way. These win over the Cloudflare key.

## Security

- Over the internet a password is always needed, unless the computer was saved. 5 wrong tries lock sign-in for a minute and change the password.
- Without a saved key, every session needs Accept. The password changes after each session.
- Saved computers use a secret key on each side, exchanged inside a password session. Remove ends access at once.
- Secret keys are in the app's settings on each computer, not in this folder. Never share
  `~/Library/Application Support/LinkMyScreen`.

## Versions

See `../CHANGELOG.md`.

## Not done yet

- Tested on a real Windows desktop at GitHub, not yet on many different PCs
- The app does not start by itself when the computer starts
- The apps are not signed, so Windows and macOS warn on first run
