# How we work on LinkMyScreen

Thank you for helping. LinkMyScreen does screen control and file transfer, and stays small on purpose. For anything bigger than
a fix, open an issue first, so nobody builds something that does not fit.

## Start

You need Node 22. The Mac app also needs a Mac with Xcode command line tools.

1. Fork the project on GitHub and clone your fork.
2. Then:

       cd linkmyscreen
       npm ci
       npm start

3. Make a branch, change something, and run `npm run check` and `npm test`.
4. Open a pull request. GitHub tests it on Mac and Windows, and the owner looks at it before it goes in.

By sending a change you say that it is your own work, and agree to share it under the project's [licence and terms](NOTICE.md).
Start new source files with the same two copyright lines as the others.

Changes to sign-in, passwords, saved computers, encryption or updates need extra care: explain how you know they are still safe.

**Please use your own server for heavy testing.** Your build talks to the project's free server, which everyone shares.
`npm run relay:dev` runs one on your computer. `npm run test:relay` and `npm run test:session-relay` do that by themselves.

## Making your own version

You may, if it stays open source and keeps the author's name. These must be your own, or your users end up on our server and get our updates:

- the name and logo (required, see [NOTICE.md](NOTICE.md)), and `appId` in `package.json`
- `relay-url.txt`: your own meeting point (free Cloudflare account, `npm run relay:deploy`, name in `wrangler.jsonc`)
- the update address in `build.mjs`, the project links in `src/main/main.ts`, and `update-key.txt` (`node tools/update-key.mjs`)

## Branches

- `main` always works and is what releases are made from.
- Every change gets its own branch: `feature/auto-start`, `fix/end-button`, `docs/client-guide`.
- Merge into `main` when the tests pass, then delete the branch.

## Commits

One change per commit, with a short message that starts with its kind:

- `feat:` something new
- `fix:` a bug fixed
- `docs:`, `test:`, `refactor:`, `build:` for the rest

Add a line under **Unreleased** in `CHANGELOG.md` for anything a user would notice.
Never commit passwords, keys or tokens.

## Building and testing

    cd linkmyscreen
    npm run check
    npm test
    npm run test:menu

Before a release also run `npm run test:session`, `npm run test:session-relay` and `npm run test:app-connect`.

## Version numbers

`MAJOR.MINOR.PATCH`, for example 0.4.0:

- **PATCH** (0.4.1): only fixes
- **MINOR** (0.5.0): something new
- **MAJOR** (1.0.0): the first version ready for everyone, later a change that breaks older versions

## Making a release (owner only)

1. On `main`, with everything committed and tested: `node tools/release.mjs patch` (or `minor`, `major`).
   It updates the version and changelog, commits, and adds a tag such as `v0.4.1`.
2. Push it: `git push --follow-tags`. Wait until the tests on GitHub pass, including the ones on Windows.
3. In a fresh copy of that tag, run `npm ci`, `npm run dist` and `npm run dist:win`.
4. If the web page or meeting point changed: `npm run relay:deploy`.
5. `node tools/make-update.mjs` signs the release, then `sh tools/publish.sh` puts it on the download page.
   **Every installed app offers it within an hour**, so test it first.

### The update key

Installed apps only accept updates signed with the owner's secret key, which is kept outside this project. Keep a backup of it in a
password manager, never put it in this folder or send it to anyone. Whoever has it could send software to every computer with
LinkMyScreen. If it is lost, everyone has to install the next version by hand.

Never change a released version. Fix it in a new one.

To see an old version: `git log --oneline`, `git tag`, `git show v0.4.0`.
