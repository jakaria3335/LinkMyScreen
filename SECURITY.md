# Security

LinkMyScreen can control a computer, so security problems matter a lot.

**Please do not open a public issue for one.** On GitHub, open the **Security** tab and click **Report a vulnerability**. Say what
you did, what happened, and which version you used. Please test only on your own computers, and do not overload the shared server.

Only the newest version gets fixes. Installed apps offer it by themselves within about an hour.

How it is protected is described in [linkmyscreen/README.md](linkmyscreen/README.md#security).

## Known limits

- On the same Wi-Fi, the page Chrome opens straight from the app uses plain http. Someone who controls that network could change the
  page. On a network you do not trust, use the app or the https address.
- The app keeps its secret keys in a file only your user account can read. Another program running as you could read it.
- The apps are not signed with a paid certificate. Compare a download with `SHA256SUMS.txt` if you are unsure. Updates inside the
  app are always checked against the project's own key.
- The shared server is free and has a daily limit, so someone could use it up. That stops new connections until the next day; it
  does not let anyone in.
