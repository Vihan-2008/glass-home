# Glass — a calm home screen for your Samsung Smart Monitor

Three pieces, all ad-free and tracker-free:

| Piece | Where it runs | What it does |
| --- | --- | --- |
| **Glass** (`launcher/`) | On the monitor | Full-screen home: a mountain that follows the time of day, your 9 apps, a clock, a screensaver. |
| **Remote** (`remote/`) | iPhone, iPad, any browser | Touchpad, buttons, keyboard, apps. Works anywhere on the monitor (Netflix, settings…). |
| **Bridge** (`bridge/`) | A PC or home server on the same Wi-Fi | Serves the remote and relays it to the monitor over Wi-Fi, for paired devices only. |

Built and tested on a **Samsung M7 32" Smart Monitor (LS32AM700U, Tizen 5.5)**. Other recent Samsung Smart Monitors
and TVs use the same APIs but haven't been tested.
Home apps, in order: Netflix, Prime Video, YouTube, Apple TV, JioHotstar, Sony LIV, FanCode, Spotify, Internet
(edit `HOME_APPS` in `launcher/js/catalog.js` to change them).

## Setup

You need a Windows PC with [Node.js](https://nodejs.org) 18.17 or newer and
[Tizen Studio](https://developer.tizen.org) (the CLI install is enough).

1. **On the monitor:** open **Apps**, enter `12345` (use the on-screen number pad if the remote has none), turn
   **Developer Mode** on, enter your PC's IP address as the Host PC IP, then restart the monitor.
2. **Signing:** create a certificate profile in Tizen Studio's Certificate Manager (or with `tizen certificate` and
   `tizen security-profiles add`). A plain Tizen author certificate worked on the M7; some models need a Samsung
   certificate.
3. **Install Glass and start the bridge:**

   ```bash
   npm install
   npm start                                    # leave it running, and in a second window:
   npm run devices -- pair --screen             # a code for the monitor
   npm run install-monitor -- -MonitorIp <monitor-ip> -PairCode <code> -CertProfile <profile-name>
   ```

4. The first time the bridge connects, the monitor asks you to **Allow** "Glass Remote". Accept it once; the pairing
   is saved in `bridge/data/`.

To run the bridge on an always-on home server instead, so it works without the PC, see [deploy/](deploy/README.md).
5. Optional: start the bridge hidden every time you sign in to Windows:
   `powershell -ExecutionPolicy Bypass -File tools/autostart.ps1`

## Using the remote

On the monitor, open Glass and choose **Settings → Phone remote**. Scan the picture with your phone (same Wi-Fi as the
monitor) or open the address under it, then type the six digits shown there. Each phone or tablet does this once.
On an iPhone or iPad, choose Share → **Add to Home Screen** first and pair in the app that makes: it keeps its own
pairing, apart from Safari's.

Tap the monitor's name to see what is paired, add another phone or remove one. If the monitor can't show a code,
`npm run devices -- pair` on the bridge's computer prints one.

- **Touchpad**: swipe to move (keep swiping to keep moving, or rest your finger at the edge to scroll);
  tap the centre for OK; tap an edge for a single step; press and hold the centre for a long-press.
- **‹** Back · **TV** Glass home (hold for Samsung's home) · **⏯** play/pause · **+/−** volume (hold to repeat) · mute.
- **Keyboard**: type into a search box that is open on the monitor.
- **Apps**: your 9 apps (always visible on iPad).
- **Moon** (top right): a sleep timer, 15 minutes to 2 hours. The bridge counts, so its computer has to stay on; the monitor shows
  when it turns off, and is only ever turned off, never on.
- The remote takes its colours from the monitor's scene and lists the apps in the order you arranged them there.
- iPad with a keyboard: arrows, Enter, Esc (back), Space (play/pause), H (home), M (mute), +/− (volume).
- Any number of phones/tablets can be connected at once.

## Commands from a program

A program can ask for a few fixed things: `open` (with `app`), `home`, `back`, `play`, `pause`, `mute`, `volume_up`,
`volume_down`, `on`, `off` and `sleep` (with `minutes`, 0 to call it off). Pair it once, with the six digits
from **Add a device** in the remote. Asking for the role `assistant` gives it these commands and nothing else:

```bash
curl -H "Content-Type: application/json" -d '{"code":"<code>","name":"My program","role":"assistant"}' http://<bridge>:8800/api/pair
# {"token":"<key>","role":"assistant"}
curl -H "Content-Type: application/json" -H "Authorization: Bearer <key>" \
     -d '{"command":"open","app":"Netflix"}' http://<bridge>:8800/api/command
# {"ok":true}, or {"ok":false,"message":"why not"}
```

`GET /api/status` with the same key tells the monitor's state, the apps and the commands.

## Glass on the monitor

A mountain at dawn, by day, at dusk or at night, a greeting, clock, frosted info card and one row of your 9 apps with their official logos
(sharp vector artwork in `launcher/logos/`, the same files the phone remote shows).

Works with all three remotes:

| Remote | How |
| --- | --- |
| Samsung remote (came with the monitor) | Arrows move · **OK** opens · **Hold OK** or **⏯** → Move / Hide · **Back** returns to the first app · **Up** from the row → Settings |
| SmartThings app | Same keys. It can't hold OK, so use **Settings → Move or hide apps** |
| Glass phone remote | Touchpad + buttons, and the Apps list opens any of the 9 directly |

- **Settings** (Up from the row, the glowing button): scene, 12- or 24-hour clock, the code for the phone remote, move or
  hide apps, show other installed apps, screensaver, restore hidden apps, reset layout.
- **Scene** follows the clock (dawn from 5, day from 9, dusk from 17, night from 20) or stays on the one you pick. The
  screensaver walks through all four.
- Change the wallpapers: replace `dawn.jpg`, `day.jpg`, `default.jpg` (dusk) and `night.jpg` in `launcher/wallpapers/`
  (1920×1080) and the `-blur.jpg` copy next to each (heavily blurred, used for the frosted glass), then reinstall.
  Current photo: Leandra Rieger on Unsplash.

## Commands

```bash
npm start                 # run the bridge (or double-click start-remote.cmd)
npm run demo              # try everything with a fake monitor
npm test                  # the scene clock, the sleep timer, and who gets in
npm run devices -- list   # what is paired; also: pair, remove <id>, remove --all
npm run install-monitor -- -MonitorIp <monitor-ip> -PairCode <code>   # (re)install Glass on the monitor
powershell -ExecutionPolicy Bypass -File tools/autostart.ps1 -Disable   # stop auto-starting the bridge
```

Preview Glass in a browser: http://localhost:8800/launcher/

## How app launching works

- The phone remote opens all 9 apps directly by their Samsung app IDs (JioHotstar, Sony LIV and FanCode's IDs were
  read from an Indian-region M7; IDs can differ by region).
- If an ID ever stops working, the remote asks **Glass** to open the app instead — Glass reads the real IDs from the
  monitor. If Glass isn't on screen, the bridge brings it up first.

## Limits worth knowing

- Samsung doesn't let any app replace the physical Home button. Glass opens from the Apps row, from the phone
  remote's **TV** button, and (with *Autorun Last App*) when the monitor wakes.
- Ads *inside* apps (e.g. YouTube free tier) are up to those apps. Glass and the remote show none.
- The bridge must be running on a computer on the same network for the phone remote to work.

## Troubleshooting

- **Remote says "Not reachable"** — the computer is asleep or the bridge isn't running (`npm start`). A VPN on it
  can also block local traffic; allow LAN access in the VPN app.
- **Monitor shows "Off"** — it's in deep standby; turn it on with its own remote once, or enable
  *Settings → General → Network → Expert Settings → Power On with Mobile*.
- **The monitor's IP changed** — the bridge finds it again from the remote: tap the monitor name → *Search*.
  Reserve the IP in your router to avoid this.

## Security

- Only paired devices can use the remote. A code has six digits, works once, runs out after 5 minutes and ends after
  10 wrong tries. It is exchanged for a long random key; the bridge keeps only a fingerprint of it.
- Removing a device ends its connection at once. A paired phone can do everything, including adding and removing
  devices, except Glass itself. Glass's key only counts on the monitor itself, and a program's key only for the commands above.
- Other websites can't use the bridge, even when they're open on a paired phone.
- The remote uses plain HTTP. Somebody who can read your Wi-Fi traffic could take a key or read what you type, so use it
  on a network you trust, and never forward its port on your router. From outside, reach it through a private network
  such as Tailscale, which encrypts it. The phone pairs once more there, because the address is different.
- The monitor uses a self-signed certificate, so the bridge can't verify it. The pairing token stays on your PC in
  `bridge/data/`, which is not committed.
- When Windows asks, allow Node.js on **Private** networks only, and set your home Wi-Fi to Private.

## Coming from an older version

Earlier versions let everybody on the Wi-Fi in. After updating, nobody is: start the bridge, reinstall Glass with a
code as in step 3 of the setup, and pair each phone once.

## License

The code is released under the [MIT License](LICENSE).

The app logos in `launcher/logos/` and `tools/logo-sources/` are trademarks of their owners. They are used only to
label each app and are not covered by the MIT License. The wallpaper is a photo by Leandra Rieger on Unsplash, used
under the [Unsplash License](https://unsplash.com/license).
