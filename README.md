# Glass — an Apple TV–style home for your Samsung Smart Monitor

Three pieces, all ad-free and tracker-free:

| Piece | Where it runs | What it does |
| --- | --- | --- |
| **Glass** (`launcher/`) | On the monitor | Full-screen home: a mountain that follows the time of day, your 9 apps, a clock, a screensaver. |
| **Remote** (`remote/`) | iPhone, iPad, any browser | Touchpad + Siri-Remote-style buttons, keyboard, apps. Works anywhere on the monitor (Netflix, settings…). |
| **Bridge** (`bridge/`) | A PC on the same Wi-Fi | Serves the remote and relays it to the monitor over Wi-Fi. |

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
   npm run install-monitor -- -MonitorIp <monitor-ip> -CertProfile <profile-name>
   npm start
   ```

4. The first time the bridge connects, the monitor asks you to **Allow** "Glass Remote". Accept it once; the pairing
   is saved in `bridge/data/`.
5. Optional: start the bridge hidden every time you sign in to Windows:
   `powershell -ExecutionPolicy Bypass -File tools/autostart.ps1`

## Using the remote

When the bridge starts, it prints an address and a QR code. Glass shows the same code on the monitor under
**Settings → Phone remote**. Open that address in Safari on your iPhone or iPad (same
Wi-Fi as the monitor), then Share → **Add to Home Screen** so it opens full-screen like an app.

- **Touchpad**: swipe to move (keep swiping to keep moving, or rest your finger at the edge to scroll);
  tap the centre for OK; tap an edge for a single step; press and hold the centre for a long-press.
- **‹** Back · **TV** Glass home (hold for Samsung's home) · **⏯** play/pause · **+/−** volume (hold to repeat) · mute.
- **Keyboard**: type into a search box that is open on the monitor.
- **Apps**: your 9 apps (always visible on iPad).
- **Moon** (top right): a sleep timer, 15 minutes to 2 hours. The PC counts, so it has to stay awake; the monitor shows
  when it turns off, and is only ever turned off, never on.
- The remote takes its colours from the monitor's scene and lists the apps in the order you arranged them there.
- iPad with a keyboard: arrows, Enter, Esc (back), Space (play/pause), H (home), M (mute), +/− (volume).
- Any number of phones/tablets can be connected at once.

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
npm test                  # the scene clock and the sleep timer
npm run install-monitor -- -MonitorIp <monitor-ip>   # (re)install Glass on the monitor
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
- The bridge must be running on a PC on the same network for the phone remote to work.

## Troubleshooting

- **Remote says "PC not reachable"** — the laptop is asleep or the bridge isn't running (`npm start`). A VPN on the
  laptop can also block local traffic; allow LAN access in the VPN app.
- **Monitor shows "Off"** — it's in deep standby; turn it on with its own remote once, or enable
  *Settings → General → Network → Expert Settings → Power On with Mobile*.
- **The monitor's IP changed** — the bridge finds it again from the remote: tap the monitor name → *Search*.
  Reserve the IP in your router to avoid this.

## Security

- The bridge only accepts connections from its own remote page, from Glass and from non-browser tools. Other
  websites can't control the monitor, even when they're open on a device on the same Wi-Fi.
- Anyone on your Wi-Fi can open the remote, just like Samsung's own remote features. Use it on a network you trust.
- The monitor uses a self-signed certificate, so the bridge can't verify it. The pairing token stays on your PC in
  `bridge/data/`, which is not committed.
- When Windows asks, allow Node.js on **Private** networks only, and set your home Wi-Fi to Private.

## License

The code is released under the [MIT License](LICENSE).

The app logos in `launcher/logos/` and `tools/logo-sources/` are trademarks of their owners. They are used only to
label each app and are not covered by the MIT License. The wallpaper is a photo by Leandra Rieger on Unsplash, used
under the [Unsplash License](https://unsplash.com/license).
