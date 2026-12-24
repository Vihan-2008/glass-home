#!/usr/bin/env bash
# Sets the container up as README.md says, on a throwaway Linux computer, and checks what it can and can't reach.
# GitHub runs it; it changes the firewall, so don't run it on a computer you use.
set -euo pipefail
[ "${CI:-}" = true ] || { echo "Only for a throwaway computer."; exit 1; }
cd "$(dirname "$0")"

own=$(ip -4 -o route get 1.1.1.1 | sed -E 's/.* src ([0-9.]+).*/\1/')
export GLASS_LISTEN="127.0.0.1,$own"
bad=0
ok() { if "${@:2}"; then echo "ok   $1"; else echo "BAD  $1"; bad=1; fi; }
not() { ! "$@"; }

# Stand-ins: something private on the server, and a monitor at another home address (a network of its own).
python3 -m http.server 9999 --bind 127.0.0.1 >/dev/null 2>&1 &
python3 -m http.server 9998 --bind "$own" >/dev/null 2>&1 &
sudo ip netns add monitor
sudo ip link add home0 type veth peer name eth0 netns monitor
sudo ip addr add 192.168.77.1/24 dev home0 && sudo ip link set home0 up
sudo ip netns exec monitor ip addr add 192.168.77.50/24 dev eth0
sudo ip netns exec monitor ip link set eth0 up
for port in 80 8001; do sudo ip netns exec monitor python3 -m http.server $port --bind 192.168.77.50 >/dev/null 2>&1 & done

sudo install -d -m 700 -o 8800 -g 8800 state
sudo install -D -m 644 firewall.nft /etc/glass-remote/firewall.nft
sudo install -m 644 glass-firewall.service /etc/systemd/system/
docker compose build -q

# What the container's user gets when it asks for an address: "yes" or the reason it couldn't.
reach() {
  docker compose exec -T glass node -e '
    const s = require("net").connect({ host: process.argv[1], port: +process.argv[2], timeout: 3000 });
    const end = (code) => { s.destroy(); process.exit(code); };
    s.on("connect", () => end(0)).on("error", () => end(1)).on("timeout", () => end(1));' "$1" "$2"
}
up() { for _ in $(seq 40); do curl -sf -o /dev/null "http://$1:8800/" && return; sleep 0.5; done; return 1; }

# Without the rules the private page can be reached: this shows the checks below mean something.
docker compose up -d
ok "it starts" up 127.0.0.1
ok "without the firewall, it could open the server's private page" reach 127.0.0.1 9999

sudo systemctl enable --now glass-firewall
sudo systemctl restart glass-firewall # loading the rules twice is fine
ok "it can't open a page only the server itself may see" not reach 127.0.0.1 9999
ok "nor one on the server's own home address" not reach "$own" 9998
ok "nor the internet" not reach 1.1.1.1 443
ok "nor another port of a home device" not reach 192.168.77.50 80
ok "it can reach a monitor" reach 192.168.77.50 8001
ok "the server itself is not limited" curl -sf -o /dev/null http://127.0.0.1:9999/
ok "phones still get the page, on the home address" up "$own"

wake='const s = require("dgram").createSocket("udp4"); s.bind(() => { s.setBroadcast(true); s.send("x", 9, "255.255.255.255", (e) => process.exit(e ? 1 : 0)); });'
ok "the wake-up signal gets out" docker compose exec -T glass node -e "$wake"
ok "other signals don't" not docker compose exec -T glass node -e "${wake/, 9,/, 7,}"

code=$(docker compose exec -T glass node bridge/devices.js pair --assistant | cut -c1-6)
key=$(curl -sf -H 'Content-Type: application/json' -d "{\"code\":\"$code\",\"name\":\"Try\"}" "http://$own:8800/api/pair" | sed -E 's/.*"token":"([^"]+)".*/\1/')
ok "a program can pair" test ${#key} = 43
ok "and then gets the status" curl -sf -o /dev/null -H "Authorization: Bearer $key" "http://$own:8800/api/status"
ok "nobody else does" not curl -sf -o /dev/null "http://$own:8800/api/status"
docker compose restart
ok "it comes back" up 127.0.0.1
ok "and still knows the program" curl -sf -o /dev/null -H "Authorization: Bearer $key" "http://$own:8800/api/status"
ok "only its own user can read the pairings" test "$(sudo stat -c '%a %u' state/devices.json)" = "600 8800"
ok "it runs without rights of its own" test "$(docker compose exec -T glass sh -c 'id -u; grep CapEff /proc/1/status; touch /app/x 2>/dev/null && echo wrote' | tr -d '\t\n')" = "8800CapEff:0000000000000000"
for _ in $(seq 40); do health=$(docker inspect -f '{{.State.Health.Status}}' "$(docker compose ps -q glass)"); [ "$health" = starting ] || break; sleep 2; done
ok "its health check passes behind the firewall" test "$health" = healthy

[ $bad = 0 ] && echo "all ok" || { docker compose logs --tail 40; sudo nft list table inet glass_remote; exit 1; }
