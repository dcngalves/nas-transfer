'use strict';
// The connection checks shown one by one on the Connect page. Each returns { ok, detail, fix? }.
const net = require('net');
const https = require('https');
const { execFile } = require('child_process');

function tcp(host, port, ms = 6000) {
  return new Promise((resolve) => {
    const s = net.connect({ host, port });
    const done = (ok, err) => { s.destroy(); resolve({ ok, err }); };
    s.setTimeout(ms, () => done(false, 'timeout'));
    s.once('connect', () => done(true));
    s.once('error', (e) => done(false, e.code || e.message));
  });
}
function readBanner(host, port, ms = 6000) {
  return new Promise((resolve) => {
    const s = net.connect({ host, port });
    let data = '';
    const done = (v) => { s.destroy(); resolve(v); };
    s.setTimeout(ms, () => done(data));
    s.setEncoding('utf8'); s.on('data', d => { data += d; if (data.includes('\n')) done(data); });
    s.once('error', () => done(''));
  });
}

// QuickConnect lookup. Best effort: it only tells us the ID exists. It cannot carry SSH transfers.
// The global server often answers "try another site" (for example usc.quickconnect.to); we follow that.
function qcPost(hostname, id, svc) {
  return new Promise((resolve) => {
    const body = JSON.stringify({ version: 1, command: 'get_server_info', stop_when_error: false, stop_when_success: false, id: svc, serverID: id, is_gofile: false });
    const req = https.request({ hostname, path: '/Serv.php', method: 'POST', headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) }, timeout: 10000 }, (res) => {
      let d = ''; res.setEncoding('utf8'); res.on('data', c => d += c);
      res.on('end', () => { try { resolve({ json: JSON.parse(d) }); } catch (e) { resolve({ error: 'unreadable' }); } });
    });
    req.on('timeout', () => { req.destroy(); resolve({ error: 'timeout' }); });
    req.on('error', () => resolve({ error: 'network' }));
    req.end(body);
  });
}
async function quickConnect(raw) {
  // accept 'mynas', 'mynas.quickconnect.to', 'mynas.sg4.quickconnect.to' or a pasted link
  const id = String(raw).trim().replace(/^https?:\/\//i, '').replace(/\/.*$/, '').split('.')[0];
  const queue = ['global.quickconnect.to'], seen = new Set();
  let last = null, netFail = null;
  while (queue.length && seen.size < 6) {
    const h = queue.shift(); if (seen.has(h)) continue; seen.add(h);
    // Some NAS register their web portal as plain HTTP, others as HTTPS only, so ask for both.
    for (const svc of ['dsm_portal', 'dsm_portal_https']) {
      const r = await qcPost(h, id, svc);
      if (r.error) { netFail = r.error; continue; }
      if (r.json.errno === 0) return { ok: true, detail: 'QuickConnect found your NAS.' };
      if (!last || (r.json.errinfo || '').includes('Alias') || !(last.errinfo || '').includes('Service')) last = r.json;
      for (const site of (r.json.sites || [])) if (typeof site === 'string' && /^[a-z0-9-]+(\.[a-z0-9-]+)*\.quickconnect\.to$/i.test(site)) queue.push(site); // only Synology's own hosts, never IPs or other names
    }
  }
  if (!last && netFail) return { ok: false, detail: 'Could not reach the QuickConnect service.', fix: "Check this Mac's internet connection and try again." };
  return { ok: false, detail: 'No NAS found with the QuickConnect ID "' + id + '" (QuickConnect said: ' + (last && last.errinfo ? last.errinfo : 'no answer') + ').', fix: 'Check the spelling. You can see the ID in DSM under Control Panel › External Access › QuickConnect.' };
}

// Does this Mac have a Tailscale address (100.64.0.0/10) on a network interface? Works without the Tailscale command.
function hasTailscaleAddress() {
  const nets = require('os').networkInterfaces();
  return Object.values(nets).flat().some(n => n && n.family === 'IPv4' && /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(n.address));
}
function tailscaleCli() {
  const bins = ['/Applications/Tailscale.app/Contents/MacOS/Tailscale', '/usr/local/bin/tailscale', '/opt/homebrew/bin/tailscale'].filter(b => require('fs').existsSync(b));
  const tryBin = (bin) => new Promise((resolve) => {
    execFile(bin, ['status', '--json'], { timeout: 8000, maxBuffer: 32 * 1024 * 1024 }, (err, out) => {
      const m = String(out || '').match(/\{[\s\S]*\}/);
      try { resolve({ installed: true, state: JSON.parse(m[0]).BackendState }); } catch (e) { resolve({ installed: true, state: null }); }
    });
  });
  return (async () => {
    for (const b of bins) { const r = await tryBin(b); if (r.state) return r; }
    return { installed: bins.length > 0, state: null };
  })();
}

const steps = [
  async (ip) => { // 0 found NAS
    const r = await tcp(ip, 5000, 8000); const r2 = r.ok ? r : await tcp(ip, 5001, 8000);
    if (r.ok || r2.ok) return { ok: true, detail: 'DiskStation answered at this address.' };
    return { ok: false, detail: 'Nothing answered at ' + ip + '.', fix: 'Check the address for typos. If it starts with 100., make sure Tailscale is running on this Mac and on the NAS (see the guide above).' };
  },
  async (ip) => { // 1 tailscale
    const t = await tailscaleCli();
    const isTs = /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(ip);
    if (!t.state && hasTailscaleAddress()) return { ok: true, detail: 'Your Mac is connected to the Tailscale network.' }; // the status command gave no answer, but the Tailscale address is there
    if (t.installed && t.state && t.state !== 'Running') return { ok: false, detail: 'Tailscale is installed but not connected (' + t.state + ').', fix: 'Open Tailscale from the menu bar and choose Log in. Wait for "Connected", then try again.' };
    if (t.installed && !t.state && isTs) return { ok: false, detail: 'Could not read Tailscale\'s status and no Tailscale address was found on this Mac.', fix: 'Open Tailscale from the menu bar and make sure it says Connected.' };
    if (!t.installed && isTs) return { ok: false, detail: 'Tailscale does not seem to be installed on this Mac.', fix: 'Install it from tailscale.com/download, log in, then try again.' };
    if (!isTs) return { ok: true, detail: 'This address is not a Tailscale one, so Tailscale is not needed.' };
    return { ok: true, detail: 'Your Mac is connected to the Tailscale network.' };
  },
  async (ip) => { // 2 ssh
    const b = await readBanner(ip, 22);
    if (/^SSH-/.test(b)) return { ok: true, detail: 'Port 22 accepts connections.' };
    return { ok: false, detail: 'Port 22 did not answer like SSH.', fix: 'In DSM open Control Panel › Terminal & SNMP and tick Enable SSH service (port 22).' };
  },
  async (ip) => { // 3 rsync
    const r = await tcp(ip, 873, 8000);
    if (r.ok) return { ok: true, detail: 'The rsync service is listening.' };
    // The app copies with rsync over SSH (port 22) and does not use this port, so this is a hint, not a blocker.
    return { ok: true, detail: 'The separate rsync service is not turned on. That is fine for most NAS. If a copy later fails saying "rsync service is not running", turn it on in DSM: Control Panel > File Services > rsync.' };
  }
];
module.exports = { quickConnect, step: (i, ip) => steps[i](ip) };
