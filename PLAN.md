# LinkMyScreen: build plan

The app is called LinkMyScreen. This is the first plan, kept for history. The code has moved on since: see `linkmyscreen/README.md`.

## 1. What we are building

| Version | Control another computer | Be controlled | Send files |
|---|---|---|---|
| Mac app | Yes | Yes | Yes |
| Windows app | Yes | Yes | Yes |
| Chrome (a web page) | Yes | No, view only | Yes |

Chrome does not let a website move your mouse or type in other apps. To be
controlled, a computer needs the Mac or Windows app.

**In version 1:** screen view, mouse and keyboard, file transfer, multiple
screens, ID and password, accept/decline, saved computers.

**Left out:** chat, calls, recording, remote printing, address-book accounts,
phone apps.

## 2. How AnyDesk and TeamViewer do it

This comes from their public documents. We do not open up or copy their code:
their licences and copyright are a risk, and we don't need it.

| Part | What they do | What we use, free |
|---|---|---|
| Finding a computer | Each computer has an ID on a central server | Small Cloudflare Worker |
| Connecting | Direct if possible, relay if not. TeamViewer says about 70% go direct | WebRTC, with Cloudflare TURN as the relay |
| Screen video | AnyDesk has its own codec, DeskRT | WebRTC video codecs built into Chromium |
| Security | TLS and AES-256 | WebRTC encryption plus our password check |
| Permission | Accept window, or a password for unattended access | The same two choices |
| Files | File manager inside the session | WebRTC data channel |

DeskRT is tuned for screens, so AnyDesk may stay smoother on very slow internet.

## 3. How it fits together

    Your computer  <---- screen, mouse, files (encrypted) ---->  Other computer
          \                                                        /
           \------- "where is ID 482 913 067?" (Cloudflare) ------/

The server only introduces the two computers. If a direct connection fails,
encrypted data passes through the relay.

## 4. Tools

- **Electron + TypeScript**: one codebase for Mac and Windows. The Chrome page
  uses the same screens and connection code.
- **Our own small native helper**: moves the mouse and types. We chose this over
  the nut.js fork, whose last release was March 2025. Windows needs its own.
- **Cloudflare free plan**: ID server, web page and relay.
- **electron-builder**: makes the installers.

## 5. Security rules

A remote control app is dangerous if this part is weak, so it is in version 1.

1. No one gets in without the password or a click on Accept.
2. The one-time password changes after every session.
3. The password is never sent to our server. Both computers use it to prove who
   they are, which also stops the server from secretly joining a session.
4. Wrong passwords are slowed down, then blocked.
5. A bar with an End button always shows on the controlled computer.
6. Unattended access is off until you turn it on with a long password.

## 6. Build order

| Step | Result | Done when |
|---|---|---|
| 1. Risk test | Mouse, keyboard and screen capture on Mac and Windows | Both systems can be controlled |
| 2. Core | ID server, connection, screen and control | Mac controls Windows, and the reverse, on different networks |
| 3. Security | Password, accept window, blocking | Wrong passwords and a fake server are refused |
| 4. Files | Send both ways, progress, cancel | A 2 GB file arrives identical |
| 5. Chrome | Web page: control, or show screen | Chrome controls both systems |
| 6. Installers | `.dmg` and `.exe` | Both install on a clean computer |

## 7. Installable files

- **Mac:** `LinkMyScreen.dmg`, for Apple chips and Intel.
- **Windows:** `LinkMyScreen-Setup.exe`.
- **Chrome:** a link. Chrome can also install it as an app from the menu.

### Cost

| Item | Price | Needed? |
|---|---|---|
| All code and tools | Free | Yes |
| Cloudflare ID server | Free up to 100,000 requests a day | Yes |
| Cloudflare relay | Free up to 1,000 GB a month, then $0.05 per GB | Yes |
| Apple Developer Program | $99 a year | Only to remove the Mac warning |
| Windows signing certificate | About $200 to $700 a year; Microsoft's cloud signing may be cheaper | Only to remove the Windows warning |

At about 2 Mbps, 1,000 GB is roughly 1,100 hours of relayed sessions a month.
Direct sessions don't use it.

**Without paid signing**, the apps work but show a warning on first open:

- Mac: System Settings > Privacy & Security > Open Anyway.
- Windows: More info > Run anyway.

That is fine for your own computers. For clients, pay for signing. Unsigned Mac
apps also can't update themselves, and may ask for screen permission again after
each new version.

## 8. Limits of version 1

- Windows administrator prompts and the login screen can't be controlled. That
  needs a Windows system service, which can come later.
- A Mac owner must allow Screen Recording and Accessibility once, by hand.
- Copy-protected video may show as black.

## 9. The ready-made alternative

**RustDesk** is free, open source and already does this on Mac and Windows. If
you only want to stop paying AnyDesk, install it today. Build LinkMyScreen if you want
your own brand, a simple app and full control. We could also rebrand RustDesk,
but its AGPL licence means sharing our source code with the people we give it to.

## Sources

- AnyDesk: [performance](https://anydesk.com/en/performance), [security](https://anydesk.com/en/security), [unattended access](https://support.anydesk.com/docs/unattended-access.md), [permissions](https://support.anydesk.com/docs/setting-up-permission-profiles)
- TeamViewer: [security statement](https://www.teamviewer.com/en/global/support/knowledge-base/teamviewer-remote/security/security-statement/)
- RustDesk: [server](https://github.com/rustdesk/rustdesk-server), [self-hosting](https://rustdesk.com/docs/en/self-host/)
- Cloudflare: [relay pricing](https://developers.cloudflare.com/realtime/pricing/), [Durable Objects pricing](https://developers.cloudflare.com/durable-objects/platform/pricing/)
- Signing: [Electron](https://www.electronjs.org/docs/latest/tutorial/code-signing), [cost guide](https://cran.r-project.org/web/packages/shinyelectron/vignettes/code-signing.html), [Apple: opening unsigned apps](https://support.apple.com/guide/mac-help/mh40617)
