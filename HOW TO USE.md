# How to use LinkMyScreen

Download the newest version: https://github.com/jakaria3335/LinkMyScreen-Download

- Windows PC: `LinkMyScreen-Windows.exe`
- Mac (Apple chip): `LinkMyScreen-Mac.dmg`
- Chrome, nothing to install: https://linkmyscreen.linkmyscreen.workers.dev

Use the newest version on both computers.

## Set up the other Windows PC (once)

1. Run the `.exe`. Windows says "Windows protected your PC" because the app is not signed. Click **More info**, then **Run anyway**.
2. If Windows asks about the firewall, **Cancel** is fine for connections over the internet.
3. Open LinkMyScreen and read out the **ID** and **password**.

## Connect the first time

1. On your Mac, open LinkMyScreen and find **Connect to them**.
2. Type their ID and password, then click **Connect**.
3. On their PC, they choose what to allow. **Control mouse and keyboard** is on. **Send and receive files** is off until they turn it on.
4. To save the connection, they turn on **Let this computer in any time**. Then they click **Accept**.

## Connect again

Under **Saved, no password needed**, click **Connect** next to their PC. LinkMyScreen must be running there, and the PC must be on and awake.

To give it a name you recognise, such as "Front desk PC", click **Rename** next to it. Only you see that name. Leave it empty to get the computer's own name back.

The app does not start by itself with Windows yet. After a restart, someone has to open it.

## During a session

| Button | What it does |
|---|---|
| You, Them | One light for each side's internet. Green is good, yellow is a bit slow, red is a problem. Hold the mouse over it to see why. Both computers need 0.8.0 or newer |
| Delay | How long a click takes to show, next to the name. Far away it stays high even when both lights are green: across the world is about 250 ms |
| Quality | Auto, Low data (weak internet), Sharp |
| Files | Send files, or save theirs to your Downloads |
| End | Stops the session |

On the PC being controlled, a bar shows the whole time. **-** makes it small, **End** stops the session.

To stop a saved computer from coming in, click **Remove** next to it on the home screen.

## The menu

On Windows it is at the top of the LinkMyScreen window, on a Mac at the top of the screen.

| Menu | What is in it |
|---|---|
| File | Connect to a computer, open or change the shared folder, close the window, exit |
| Edit | Undo, cut, copy, paste |
| Window | Minimize |
| Help | How to use, report a problem, problem log, source code, check for updates, About |

Closing the window keeps LinkMyScreen running, so saved computers can still connect. **File > Exit** stops it (on a Mac: **LinkMyScreen > Quit**).

## Updates

When a new version is out, LinkMyScreen shows a notice within about an hour. Open it and click **Update**. To look now, choose **Check for Updates** in the menu. It downloads, installs and opens again by itself, and saved computers stay saved. You can also click **Update** on the other computer while you control it: the session ends, and you can connect again about a minute later.

Version 0.4.0 and older cannot do this yet. Install 0.5.0 or newer by hand once.

On a Mac, macOS may ask for Screen Recording and Accessibility again after an update, because the app is not signed by Apple.

## If there is no picture

- **"LinkMyScreen stopped by itself":** it starts again there in safe picture mode. Wait 15 seconds and connect again. Safe mode uses a bit more internet and lasts until the next update.
- **"Could not share its screen":** the computer is probably locked. Someone has to unlock it.
- **"Could not reach each other directly":** the network blocks a direct link. Update both computers to 0.6.0 or newer and connect from the LinkMyScreen app, not from Chrome. It then goes through the LinkMyScreen server by itself, after about 5 seconds.
- **Still not working:** on the other computer, choose **Help > Show Problem Log** and send `log.txt`. It holds no passwords, IDs or typed text.

## Good to know

- Windows opened as administrator cannot be clicked from far away. Ctrl+Alt+Del cannot be sent.
- When a network blocks the direct link, the picture goes through the LinkMyScreen server, still encrypted. That is free for about 8 hours a day in total. After that, nobody can connect until midnight UTC. Direct links hardly use this.
- If your Mac is lost, ask everyone who saved it to click **Remove** next to it.
