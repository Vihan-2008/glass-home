# Glass Remote on a home server

The bridge in a container on an always-on Linux computer on the same Wi-Fi as the monitor. The phone remote and the
sleep timer then work with every PC off.

1. **Settings.** Beside `compose.yaml`, make a file called `.env`:

   ```
   GLASS_LISTEN=127.0.0.1,<the server's home address>
   GLASS_HOSTS=<the server's name, if you use one>
   TZ=<your time zone, such as Europe/Paris>
   ```

   Only the addresses in `GLASS_LISTEN` answer. Keep `127.0.0.1`: pairing from the server and the health check use it.
   Add the server's Tailscale address to reach the remote from outside. Never forward the port on your router.

2. **Folder for the pairings**, readable only by the container's own user:

   ```bash
   sudo install -d -m 700 -o 8800 -g 8800 state
   ```

3. **Firewall.** The container shares the server's network, because waking and finding the monitor don't work through
   Docker's own. These rules keep it to the monitor: it can't open the server's other pages, the router's or the internet.

   ```bash
   sudo install -D -m 644 firewall.nft /etc/glass-remote/firewall.nft
   sudo install -m 644 glass-firewall.service /etc/systemd/system/
   sudo systemctl enable --now glass-firewall
   ```

4. **Start it:** `docker compose up -d --build`

5. **Pair:**

   ```bash
   docker compose exec glass node bridge/devices.js pair --screen   # the code for install-on-monitor.ps1
   docker compose exec glass node bridge/devices.js pair            # or a phone, without the monitor
   ```

   On the PC you install Glass from, add `-Bridge <the server's home address>:8800` to the install command. The monitor
   may ask once whether to allow "Glass Remote". Give the monitor a fixed address in your router: Glass's key only
   counts from the address the bridge knows.

**Remove it:** `docker compose down`, then `sudo systemctl disable --now glass-firewall`, and delete
`/etc/systemd/system/glass-firewall.service`, `/etc/glass-remote` and the `state` folder.
