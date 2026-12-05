'use strict';
const $ = s => document.querySelector(s), $$ = s => [...document.querySelectorAll(s)];
const I = (n, s) => `<svg class="i"${s ? ` style="${s}"` : ''}><use href="#i-${n}"/></svg>`;
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const store = { get: k => { try { return localStorage.getItem(k) || ''; } catch (e) { return ''; } }, set: (k, v) => { try { localStorage.setItem(k, v); } catch (e) {} } };
const fmtBytes = b => b >= 1e9 ? (b / 1e9).toFixed(2) + ' GB' : b >= 1e6 ? (b / 1e6).toFixed(1) + ' MB' : b >= 1e3 ? Math.round(b / 1e3) + ' KB' : b + ' B';
const fmtTime = s => { s = Math.round(s); const h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60); return h ? `${h} h ${m} min` : m ? `${m} min ${s % 60} s` : `${s} s`; };

const pages = ['welcome', 'provider', 'connect', 'signin', 'setup', 'progress', 'finish'];
const labels = [['provider', 'Provider'], ['connect', 'Connect'], ['signin', 'Sign in'], ['setup', 'Choose files'], ['progress', 'Transfer']];
let cur = 'welcome', busy = false;
const ok = { provider: false, qc: false, ts: false };
let runId = 0, phase = '';
const sources = []; // { path, name, isDir }
let nasPath = store.get('dest') || '/';
let host = '';

function go(id) {
  cur = id; $$('.screen').forEach(s => s.hidden = s.id !== id);
  $('#bottom').hidden = (id === 'progress' || id === 'finish');
  const idx = labels.findIndex(l => l[0] === (id === 'finish' ? 'progress' : id));
  $('#steps').innerHTML = id === 'welcome' ? '' : labels.map((l, i) => `<span class="st ${i === idx ? 'on' : ''} ${i < idx ? 'done' : ''}"><b>${i < idx ? I('check') : i + 1}</b><span class="lb">${l[1]}</span></span>`).join('<span class="sep"></span>');
  if (id === 'setup') drawTree();
  if (id === 'connect') { if ($('#qc').value.trim() && !ok.qc) checkQC(); if ($('#ip').value.trim() && !ok.ts) checkTS(); }
  nav();
}
function nav() {
  const n = $('#next'), b = $('#back');
  b.style.visibility = cur === 'welcome' ? 'hidden' : 'visible';
  const lbl = { welcome: 'Get started', signin: 'Sign in', setup: $('#vonly').checked ? 'Start Check' : $('#dry').checked ? 'Start Preview' : 'Start Transfer' }[cur] || 'Next';
  n.innerHTML = lbl + I('right');
  n.disabled = busy || ({ provider: !ok.provider, connect: !(ok.qc && ok.ts), signin: !($('#user').value && $('#pw').value), setup: !sources.length || nasPath === '/' }[cur] || false);
}
$('#back').onclick = () => { const i = pages.indexOf(cur); if (i > 0 && !busy) go(pages[i - 1]); };
$('#next').onclick = async () => {
  if (cur === 'signin') return signIn();
  if (cur === 'setup') return startTransfer();
  go(pages[pages.indexOf(cur) + 1]);
};
$('#pickSyn').onclick = () => { ok.provider = true; $('#pickSyn').classList.add('sel'); nav(); };

function stat(el, state, msg) { const ic = { run: '', ok: I('check'), bad: I('x') }[state]; el.className = 'stat ' + state; el.innerHTML = `<div class="ico">${ic}</div><span>${esc(msg)}</span>`; }
function clearStat(el) { el.className = 'stat'; el.innerHTML = ''; }

/* ---- QuickConnect ---- */
let qcRun = 0;
async function checkQC() {
  const v = $('#qc').value.trim(); if (!v) return;
  const my = ++qcRun; ok.qc = false; nav(); $('#qcErr').innerHTML = ''; stat($('#qcStat'), 'run', 'Checking…');
  const r = await api.checkQC(v); if (my !== qcRun) return;
  if (!r.ok) { stat($('#qcStat'), 'bad', 'Not found'); $('#qcErr').innerHTML = `<div class="errbox"><b>${esc(r.detail)}</b> ${esc(r.fix || '')}<div style="margin-top:8px"><button class="btn sm" id="skipQc" type="button">Continue without QuickConnect</button></div><div class="hint">Transfers use your NAS address, so QuickConnect is optional.</div></div>`; $('#skipQc').onclick = () => { ok.qc = true; stat($('#qcStat'), 'ok', 'Skipped'); $('#qcErr').innerHTML = ''; nav(); }; return; }
  ok.qc = true; stat($('#qcStat'), 'ok', 'Found'); store.set('qc', v);
  $('#qcErr').innerHTML = '<div class="hint">QuickConnect only confirms the ID exists. Files travel over your NAS address below, because QuickConnect cannot carry SSH transfers.</div>';
  nav();
}
$('#qc').addEventListener('change', checkQC);
$('#qc').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); checkQC(); } });

/* ---- Tailscale / address ---- */
$('#tsBtn').onclick = () => { const d = $('#tsDrawer'); d.hidden = !d.hidden; $('#tsBtn').setAttribute('aria-expanded', !d.hidden); $('#tsBtn svg:last-child').style.transform = d.hidden ? '' : 'rotate(180deg)'; if (!d.hidden) $('#ip').focus(); };
$('#copyCmd').onclick = async e => {
  const b = e.currentTarget, el = b.previousElementSibling;
  try { await navigator.clipboard.writeText(el.textContent); b.textContent = 'Copied'; } catch (_) { const r = document.createRange(); r.selectNodeContents(el); getSelection().removeAllRanges(); getSelection().addRange(r); b.textContent = 'Selected'; }
  setTimeout(() => b.textContent = 'Copy', 1600);
};
const titles = ['Found your NAS', 'Tailscale is connected', 'Secure shell (SSH) is reachable', 'File copy service (rsync) is turned on'];
function drawCheck(i, state, msg, fix) {
  let el = $('#c' + i); if (!el) { el = document.createElement('div'); el.id = 'c' + i; $('#checks').append(el); }
  el.className = 'chk ' + state;
  el.innerHTML = `<div class="ico">${{ run: '', ok: I('check'), bad: I('x') }[state]}</div><div><b>${titles[i]}</b><span>${esc(msg || '')}</span>${state === 'bad' ? `<div class="fix"><b>How to fix:</b> ${esc(fix || '')}</div>` : ''}</div>`;
}
let tsRun = 0;
async function checkTS() {
  const v = $('#ip').value.trim(); if (!v) return;
  const my = ++tsRun; ok.ts = false; nav(); $('#checks').innerHTML = ''; stat($('#ipStat'), 'run', 'Checking…');
  for (let i = 0; i < 4; i++) {
    drawCheck(i, 'run', 'Checking…');
    const r = await api.checkStep(i, v); if (my !== tsRun) return;
    if (!r.ok) { drawCheck(i, 'bad', r.detail, r.fix); stat($('#ipStat'), 'bad', 'Not connected'); return; }
    drawCheck(i, 'ok', r.detail);
  }
  ok.ts = true; host = v; store.set('ip', v); stat($('#ipStat'), 'ok', 'Connected'); nav();
}
$('#ip').addEventListener('change', checkTS);
$('#ip').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); checkTS(); } });

/* ---- sign in ---- */
['#user', '#pw'].forEach(s => $(s).addEventListener('input', nav));
$('#pw').addEventListener('keydown', e => { if (e.key === 'Enter' && !$('#next').disabled) signIn(); });
async function signIn(trust) {
  busy = true; nav(); $('#loginErr').innerHTML = ''; stat($('#loginStat'), 'run', 'Signing in…');
  const r = await api.connect({ host, user: $('#user').value, password: $('#pw').value, trustPrints: trust });
  busy = false;
  if (r.needsTrust) {
    stat($('#loginStat'), 'run', 'First time with this NAS');
    $('#loginErr').innerHTML = `<div class="errbox" style="background:var(--panel);border-color:var(--line)"><b>Is this really your NAS?</b><br>This Mac has not met this NAS before. Its security fingerprint is:<br><code style="word-break:break-all">${r.prints.map(esc).join('<br>')}</code><br>If you can, compare it with DSM (Control Panel &gt; Terminal &amp; SNMP). If it is your own NAS on your own Tailscale network, it is safe to trust. <br><button class="btn pri" id="trustBtn" style="margin-top:8px">Trust this NAS and sign in</button></div>`;
    $('#trustBtn').onclick = () => signIn(r.prints);
    nav(); return;
  }
  if (!r.ok) { stat($('#loginStat'), 'bad', 'Sign-in failed'); $('#loginErr').innerHTML = `<div class="errbox">${esc(r.error)}</div>`; nav(); return; }
  $('#pw').value = ''; clearStat($('#loginStat')); go('setup');
}

/* ---- choose files ---- */
function addSources(paths) {
  for (const p of paths) { if (p && !sources.some(s => s.path === p)) sources.push({ path: p, name: p.split('/').pop() }); }
  drawSrc();
}
function drawSrc() {
  $('#srcList').innerHTML = sources.map((s, i) => `<li><span>${esc(s.name)}</span><button data-i="${i}" aria-label="Remove ${esc(s.name)}">${I('x')}</button></li>`).join('');
  $$('#srcList button').forEach(b => b.onclick = () => { sources.splice(+b.dataset.i, 1); drawSrc(); });
  upd();
}
$('#addFiles').onclick = async () => addSources(await api.pickFiles());
$('#addFolder').onclick = async () => addSources(await api.pickFolder());
const drop = $('#drop');
['dragover', 'dragenter'].forEach(e => drop.addEventListener(e, ev => { ev.preventDefault(); drop.classList.add('over'); }));
['dragleave', 'drop'].forEach(e => drop.addEventListener(e, ev => { ev.preventDefault(); drop.classList.remove('over'); }));
drop.addEventListener('drop', ev => addSources([...ev.dataTransfer.files].map(f => api.pathOf(f))));
['dragover', 'drop'].forEach(e => document.addEventListener(e, ev => ev.preventDefault()));

const favKey = 'favs';
const getFavs = () => { try { return JSON.parse(store.get(favKey) || '[]'); } catch (e) { return []; } };
async function drawTree() {
  const parts = nasPath.split('/').filter(Boolean);
  $('#crumbs').innerHTML = '<button data-p="/">NAS</button>' + parts.map((p, i) => `${I('right')}<button data-p="/${esc(parts.slice(0, i + 1).join('/'))}">${esc(p)}</button>`).join('');
  $$('#crumbs button').forEach(b => b.onclick = () => { nasPath = b.dataset.p; drawTree(); });
  $('#tree').innerHTML = '<button disabled style="color:var(--mute)">Loading…</button>';
  const r = await api.listDirs(nasPath);
  if (!r.ok) $('#tree').innerHTML = `<button disabled style="color:var(--bad)">${esc(r.error)}</button>`;
  else if (!r.dirs.length) $('#tree').innerHTML = '<button disabled style="color:var(--mute)">No folders inside. Files go here.</button>';
  else {
    $('#tree').innerHTML = r.dirs.map(k => `<button data-k="${esc(k)}">${I('folder')}${esc(k)}</button>`).join('');
    $$('#tree button[data-k]').forEach(b => b.onclick = () => { nasPath = (nasPath === '/' ? '' : nasPath) + '/' + b.dataset.k; drawTree(); });
  }
  const favs = getFavs(), isFav = favs.includes(nasPath);
  $('#favs').innerHTML = favs.map(f => `<button class="chip ${f === nasPath ? 'sel' : ''}" data-f="${esc(f)}">${I('folder')}${esc(f.split('/').pop())}</button>`).join('') +
    (nasPath !== '/' ? `<button class="chip" id="favToggle">${isFav ? 'Remove from favourites' : 'Add to favourites'}</button>` : '');
  $$('#favs [data-f]').forEach(b => b.onclick = () => { nasPath = b.dataset.f; drawTree(); });
  const t = $('#favToggle'); if (t) t.onclick = () => { store.set(favKey, JSON.stringify(isFav ? favs.filter(f => f !== nasPath) : [...favs, nasPath])); drawTree(); };
  $('#dest').innerHTML = nasPath === '/' ? 'Open a volume, then pick the folder to send into.' : 'Sending into <b>' + esc(nasPath) + '</b>';
  store.set('dest', nasPath); upd();
}
function upd() {
  $('#summary').textContent = !sources.length ? 'Add something to send to enable the Start button.' : nasPath === '/' ? 'Pick a destination folder on the NAS.' : `${sources.length} item${sources.length > 1 ? 's' : ''} → ${nasPath}`;
  nav();
}
// "Only check" and the copy options exclude each other: ticking one clears the other.
function setCheckOnly(on) { $('#vonly').checked = on; $('#modes').parentElement.classList.toggle('dim', on); if (on) $('#dry').checked = false; upd(); }
$('#vonly').onchange = () => setCheckOnly($('#vonly').checked);
$('#dry').onchange = () => { if ($('#dry').checked) setCheckOnly(false); else upd(); };
$$('#modes input').forEach(i => i.addEventListener('change', () => { if ($('#vonly').checked) setCheckOnly(false); }));

/* ---- transfer ---- */
let vT0 = 0, vB0 = 0, rate = 0, lastDone = 0, lastT = 0, total = 0, plan = null, running = false, firstFile = true;
function logLine(txt, cls, r) { const d = document.createElement('div'); d.innerHTML = `<span class="n ${cls || ''}">${esc(txt)}</span><span class="s">${esc(r || '')}</span>`; const l = $('#log'); l.append(d); l.scrollTop = l.scrollHeight; }
function render(done, speed) {
  const f = total ? Math.min(1, done / total) : 0;
  $('#pct').textContent = Math.floor(f * 100) + '%'; $('#fill').style.width = f * 100 + '%';
  $('#sz').textContent = `${fmtBytes(done)} of ${fmtBytes(total)}`;
  const now = Date.now();
  if (lastT && now - lastT > 700) { const inst = Math.max(0, (done - lastDone) / ((now - lastT) / 1000)); rate = rate ? rate * 0.8 + inst * 0.2 : inst; lastDone = done; lastT = now; } else if (!lastT) { lastT = now; lastDone = done; }
  $('#spd').textContent = speed ? 'Speed ' + speed : '';
  $('#eta').textContent = rate > 1000 ? 'About ' + fmtTime((total - done) / rate) + ' left' : 'Working out time left…';
}
api.onEvent((type, d) => {
  if (type === 'start') { total = d.total; rate = 0; lastT = 0; lastDone = 0; render(0); logLine(`Copying ${d.files} file${d.files === 1 ? '' : 's'} (${fmtBytes(d.total)})…`, 's'); }
  else if (type === 'progress') render(d.done, d.speed);
  else if (type === 'file') logLine('Copying ' + d.name);
  else if (type === 'file-done') logLine('Done: ' + d.name, 's');
  else if (type === 'log') logLine(d.text, 'skip');
  else if (type === 'verify-start') { vT0 = 0; total = 1; render(0); $('#pTitle').textContent = 'Checking every file…'; $('#sz').textContent = ''; $('#spd').textContent = ''; $('#eta').textContent = 'Working out time left…'; logLine(`Checking ${d.files} file${d.files === 1 ? '' : 's'} on the NAS${d.deep ? ' (size and checksum)' : ' (size)'}…`, 's'); }
  else if (type === 'verify-progress') {
    const f = d.total ? d.checked / d.total : 0; $('#pct').textContent = Math.floor(f * 100) + '%'; $('#fill').style.width = f * 100 + '%';
    $('#sz').textContent = d.phase === 'deep' ? `Checksums: ${d.checked} of ${d.total} files` : `Sizes checked: ${d.checked} files`;
    if (d.phase === 'deep' && d.totalBytes) { // time left from the average speed so far, by bytes (steadier than per file)
      const now = Date.now(); if (!vT0) { vT0 = now; vB0 = d.bytes; }
      const el = (now - vT0) / 1000, done = d.bytes - vB0;
      $('#eta').textContent = el > 8 && done > 0 ? 'About ' + fmtTime((d.totalBytes - d.bytes) / (done / el)) + ' left' : 'Working out time left…';
    }
    if (d.name) logLine('Checking ' + d.name, 's');
  }
});
async function startTransfer() {
  const mode = $('input[name=mode]:checked').value, dry = $('#dry').checked;
  const vonly = $('#vonly').checked, deep = $('#deep').checked;
  const opts = { mode: vonly ? 'ask' : mode, excludeJunk: $('#exDs').checked };
  busy = true; running = true; $('#log').innerHTML = ''; $('#fill').style.width = '0'; $('#pct').textContent = '0%'; $('#sz').textContent = ''; $('#eta').textContent = ''; $('#spd').textContent = '';
  $('#pTitle').textContent = 'Comparing your files with the NAS…'; $('#pSub').textContent = 'To ' + nasPath; $('#cancel').hidden = false;
  go('progress'); logLine('Comparing. On a slow link this can take a few minutes. Nothing is changed yet.', 's');
  plan = null; const my = ++runId; phase = 'plan';
  const pl = await api.plan({ sources: sources.map(s => s.path), destDir: nasPath, opts });
  if (my !== runId || !running) return; // Stop was pressed while comparing: do nothing more
  if (!pl.ok) return failed(pl.error); plan = pl;
  const probs = plan.problems.length ? ' ' + plan.problems.length + ' item' + (plan.problems.length === 1 ? '' : 's') + ' could not be read and will not be copied (for example ' + plan.problems.slice(0, 2).map(x => x.path.split('/').pop() + ': ' + x.error).join('; ') + ').' : '';
  if (vonly) {
    phase = 'verify'; $('#pTitle').textContent = 'Checking your files on the NAS…';
    let v; try { v = await api.verify({ fromPlan: true, deep }); } catch (e) { v = { ran: false, error: String(e && e.message || e) }; }
    if (my !== runId) return;
    return showVerify(v, true);
  }
  if (dry) return finishScreen(`Preview finished. ${plan.items.length} file${plan.items.length === 1 ? '' : 's'} (${fmtBytes(plan.totalBytes)}) would be copied: ${plan.newCount} new, ${plan.conflicts.length} already on the NAS with a different size or date. Nothing was changed.` + probs, [[plan.newCount, 'new'], [plan.conflicts.length, 'clash'], [fmtBytes(plan.totalBytes), 'in total']]);
  if (!plan.items.length && !(plan.emptyDirs || []).length) return finishScreen((plan.skippedExisting ? 'Nothing to copy: everything you chose is already on the NAS.' : 'Nothing to copy.') + probs, [[0, 'copied'], [plan.skippedExisting, 'skipped'], [plan.problems.length, 'failed']]);
  const decisions = [];
  if (mode === 'ask' && plan.conflicts.length) {
    let all = null;
    for (const c of plan.conflicts) {
      if (!running || my !== runId) return;
      phase = 'ask'; const a = all || await askConflict(c); if (!a || my !== runId || !running) return;
      decisions.push([c.rel, a.action]); if (a.all) all = a;
    }
  }
  $('#pTitle').textContent = 'Copying to the NAS'; phase = 'run';
  const r = await api.run({ decisions, destDir: nasPath, opts });
  if (!r.ok) return failed(r.error);
  if (!r.cancelled && r.copied) {
    phase = 'verify'; $('#pTitle').textContent = 'Checking every file…';
    let v; try { v = await api.verify({ deep }); } catch (e) { v = { ran: false, error: String(e && e.message || e) }; }
    if (my !== runId) return;
    return showVerify(v, false, r);
  }
  if (r.cancelled) return finishScreen('Stopped. Files already copied are on the NAS. A half-copied file is kept in a hidden folder and will resume next time; it never replaces a good file.', [[r.copied, 'copied'], [r.skipped, 'skipped'], [r.failed, 'failed']]);
  const bad = r.failed + plan.problems.length;
  finishScreen(bad ? 'Finished with problems. Check the report below the progress bar, fix the cause and run it again to continue.' + probs : 'Everything you chose is now on the NAS.', [[r.copied, 'copied'], [r.skipped + plan.skippedExisting, 'skipped'], [bad, 'failed']]);
}
function showVerify(v, only, r) {
  if (!v || !v.ran) return failed((v && v.error) || 'The check could not run.');
  // things the check itself cannot cover must never be hidden behind a green "all correct"
  const extra = [];
  if (r && r.failedFiles) r.failedFiles.forEach(x => extra.push(x));
  if (plan) {
    (plan.problems || []).forEach(x => extra.push({ rel: x.path, reason: 'Not checked: ' + x.error }));
    if (plan.skippedLinks) extra.push({ rel: plan.skippedLinks + ' symbolic link' + (plan.skippedLinks === 1 ? '' : 's'), reason: 'Not copied and not checked: links are skipped' });
  }
  const probs = (v.problems || []).concat(extra), local = v.localFiles || [], nas = v.nasFiles || [];
  const good = !!v.ok && !extra.length, stopped = !!v.cancelled;
  const nothing = good && !local.length;
  const notes = [];
  if (!only && plan && plan.skippedExisting) notes.push(`${plan.skippedExisting} file${plan.skippedExisting === 1 ? '' : 's'} already on the NAS ${plan.skippedExisting === 1 ? 'was' : 'were'} left as ${plan.skippedExisting === 1 ? 'it is' : 'they are'} and not compared. Use "Only check" to compare them.`);
  const ed = plan && plan.emptyDirs ? plan.emptyDirs.length : 0;
  if (ed) notes.push(`${ed} empty folder${ed === 1 ? '' : 's'} ${ed === 1 ? 'is' : 'are'} created but not checked.`);
  const title = nothing ? 'Nothing to check' : good ? (only ? 'Check complete: all files are correct' : 'Check complete: the copied files are correct') : stopped ? 'Check stopped' : probs.length ? 'Check found problems' : 'Check incomplete';
  let msg = nothing ? 'There were no files to check.'
    : good ? (only ? 'Every file you chose is on the NAS with the right size' + (v.deep ? ' and the same checksum.' : '.') : 'Everything that was copied is on the NAS. Each file was checked' + (v.deep ? ' by size and checksum.' : ' by size.'))
    : stopped ? 'The check was stopped before it finished, so these numbers are partial.'
    : v.error ? v.error
    : probs.length ? 'Press Failed to see which files have a problem and why. Run the copy again to fix missing or damaged files.' : (v.deepNote || 'The check could not finish.');
  if (r && r.copied != null) msg = `${r.copied} file${r.copied === 1 ? '' : 's'} copied. ` + msg;
  if (v.deepNote && !good && probs.length) msg += ' ' + v.deepNote;
  if (notes.length) msg += ' ' + notes.join(' ');
  finishScreen(msg, [], !good);
  $('#fTitle').textContent = title;
  const unknownNas = !!v.error;
  const cards = [
    { key: 'local', label: 'Local files', n: local.length, hint: fmtBytes(v.localBytes || 0) + (r ? ' copied and checked' : ' on this Mac') },
    { key: 'nas', label: 'NAS files', n: unknownNas ? '?' : nas.length, hint: unknownNas ? 'could not read the NAS' : fmtBytes(v.nasBytes || 0) + ' on the NAS' },
    { key: 'failed', label: 'Failed', n: probs.length, hint: probs.length ? 'press to see why' : 'none', bad: probs.length > 0 },
  ];
  $('#sum').innerHTML = cards.map(c => `<button type="button" class="card${c.bad ? ' bad' : ''}" data-k="${c.key}" aria-pressed="false"><b>${esc(c.n)}</b>${esc(c.label)}<small>${esc(c.hint)}</small></button>`).join('');
  const rows = (k) => k === 'failed' ? probs.map(p => ({ rel: p.rel, note: p.reason })) : (k === 'local' ? local : nas).map(f => ({ rel: f.rel, note: fmtBytes(f.size) }));
  const head = { local: 'Files on this Mac', nas: 'Files found on the NAS', failed: 'Files that failed, and why' };
  const open = (k) => {
    $$('#sum .card').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.k === k)));
    const all = rows(k);
    $('#fRep').innerHTML = `<div class="rephead"><b>${esc(head[k])} (${all.length})</b><input type="search" id="fq" placeholder="Search by name" aria-label="Search the list"></div><div class="replist" id="fl"></div>`;
    const draw = () => {
      const q = $('#fq').value.trim().toLowerCase(), m = q ? all.filter(x => x.rel.toLowerCase().includes(q)) : all, cap = 500;
      $('#fl').innerHTML = (m.length ? m.slice(0, cap).map(x => `<div class="${k === 'failed' ? 'fail' : ''}"><span class="n">${esc(x.rel)}</span><span class="s">${esc(x.note)}</span></div>`).join('') : '<p class="hint">' + (k === 'failed' && !all.length ? 'No failed files.' : 'Nothing to show.') + '</p>') + (m.length > cap ? `<p class="hint">Showing the first ${cap} of ${m.length}. Use the search box to narrow it down.</p>` : '');
    };
    $('#fq').oninput = draw; draw();
  };
  $$('#sum .card').forEach(b => b.onclick = () => open(b.dataset.k));
  if (probs.length) open('failed'); else $('#fRep').innerHTML = '';
}
function failed(err) { busy = false; running = false; finishScreen('Something went wrong: ' + err, [[0, 'copied'], [0, 'skipped'], [1, 'failed']], true); $('#fTitle').textContent = 'Could not finish'; }
function finishScreen(msg, sum, bad) {
  busy = false; running = false;
  $('#fSub').textContent = msg; $('#fRep').innerHTML = '';
  $('#fTitle').textContent = bad ? 'Transfer stopped' : 'Transfer finished';
  const ic = $('#finish .ico'); ic.classList.toggle('bad', !!bad); ic.querySelector('use').setAttribute('href', bad ? '#i-x' : '#i-check');
  $('#sum').innerHTML = sum.map(([n, l]) => `<div><b>${esc(n)}</b>${esc(l)}</div>`).join('');
  go('finish');
}
function askConflict(c) {
  return new Promise(res => {
    $('#dF').textContent = c.rel;
    $('#dS1').textContent = fmtBytes(c.size); $('#dS2').textContent = c.remote ? fmtBytes(c.remote.size) : 'unknown';
    $('#dM1').textContent = new Date(c.mtime * 1000).toLocaleString(); $('#dM2').textContent = c.remote ? new Date(c.remote.mtime * 1000).toLocaleString() : 'unknown';
    $('#dSame').hidden = !c.same; $('#dSame').textContent = c.same ? 'These look identical (same size and date).' : '';
    $('#all').checked = false; $('#scrim').hidden = false; $('[data-a=skip]').focus();
    window._askRes = res;
  });
}
$$('#scrim [data-a]').forEach(b => b.onclick = () => {
  $('#scrim').hidden = true;
  if (b.dataset.a === 'stop') { running = false; busy = false; api.stop(); go('setup'); window._askRes(null); return; }
  window._askRes({ action: b.dataset.a, all: $('#all').checked });
});
$('#cancel').onclick = () => { running = false; api.stop(); if (phase === 'plan') { busy = false; go('setup'); } };
$('#again').onclick = () => { sources.length = 0; drawSrc(); go('setup'); };

/* ---- start ---- */
$('#qc').value = store.get('qc'); $('#ip').value = store.get('ip');
api.version().then(v => { $('#ver').textContent = 'Version ' + v; });
go('welcome'); drawSrc();
