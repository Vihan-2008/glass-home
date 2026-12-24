'use strict';
/*
 * Finds Samsung TVs / Smart Monitors on the local network by asking every
 * address on this computer's LAN subnets for the TV API at :8001/api/v2/.
 * (SSDP is unreliable on these sets, so a quick subnet sweep is used.)
 */
const os = require('os');

// Interfaces that are not the home LAN: VPNs, VMs, WSL, container bridges.
const SKIP_IFACE = /vpn|virtual|vbox|vmware|hyper-v|vethernet|wsl|docker|loopback|tap|tun|zerotier|tailscale|privado|nord|wireguard|utun|^br-|^veth/i;

function isPrivate(ip) {
  return /^10\./.test(ip) || /^192\.168\./.test(ip) || /^172\.(1[6-9]|2\d|3[01])\./.test(ip);
}

/** IPv4 addresses this computer has on real LAN interfaces, best first. */
function lanAddresses() {
  const out = [];
  const ifaces = os.networkInterfaces();
  for (const [name, addrs] of Object.entries(ifaces)) {
    if (SKIP_IFACE.test(name)) continue;
    for (const a of addrs || []) {
      if (a.family !== 'IPv4' || a.internal || !isPrivate(a.address)) continue;
      if (/^192\.168\.56\./.test(a.address)) continue; // VirtualBox host-only default
      out.push({ iface: name, address: a.address, wifi: /wi-?fi|^wl|wireless/i.test(name) });
    }
  }
  out.sort((a, b) => Number(b.wifi) - Number(a.wifi));
  return out;
}

async function probe(host, timeout) {
  try {
    const res = await fetch(`http://${host}:8001/api/v2/`, { signal: AbortSignal.timeout(timeout) });
    if (!res.ok) return null;
    const body = await res.json();
    const d = body && body.device;
    if (!d) return null;
    return {
      host,
      name: String(d.name || body.name || 'Samsung monitor').replace(/^\[[^\]]*\]\s*/, ''),
      model: d.modelName || null,
      power: d.PowerState || null,
    };
  } catch {
    return null;
  }
}

/** Sweeps each LAN /24 and returns the Samsung sets that answered. */
async function scan({ timeout = 900, concurrency = 64 } = {}) {
  const hosts = [];
  for (const { address } of lanAddresses()) {
    const prefix = address.split('.').slice(0, 3).join('.');
    for (let i = 1; i < 255; i++) {
      const h = `${prefix}.${i}`;
      if (h !== address && !hosts.includes(h)) hosts.push(h);
    }
  }
  const found = [];
  let next = 0;
  async function worker() {
    while (next < hosts.length) {
      const h = hosts[next++];
      const tv = await probe(h, timeout);
      if (tv) found.push(tv);
    }
  }
  await Promise.all(Array.from({ length: concurrency }, worker));
  return found;
}

module.exports = { scan, probe, lanAddresses };
