(() => {
  const $ = id => document.getElementById(id);
  // Must match build_exam.py
  const SALT = 'ier-exam-v1', ROUNDS = 200000;
  const MINUTES = typeof EXAM_MINUTES === 'number' && EXAM_MINUTES > 0 ? EXAM_MINUTES : 50, LIMIT = MINUTES * 60000;
  const CHANGES = 5; // video changes asked for in Task 3
  let EXAM = null, key = null, assets = {}, picture = '', state = null, saveTimer, previewTimer, clock;

  const squash = s => s.toLowerCase().replace(/[^a-z0-9]/g, '');
  const draftKey = id => 'ier-exam-' + EXAM.set + '-' + squash(id);
  const words = s => (s.trim().match(/\S+/g) || []).length;
  const steps = () => state.steps.map(s => s.trim()).filter(Boolean);
  const wait = ms => new Promise(r => setTimeout(r, ms));
  const mmss = ms => { const s = Math.max(0, Math.round(ms / 1000)); return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); };
  document.querySelectorAll('.mins').forEach(e => e.textContent = MINUTES);

  /* ---------- Opening a set with its password ---------- */
  // The password names the set's files. The key that opens them comes from the exam server, which gives it
  // only during that set's time slot, so a password stops working after its exam.
  class Shown extends Error {} // a message for the student
  async function unlock(password, sid) {
    const enc = new TextEncoder(), clean = password.toUpperCase().replace(/[^A-Z0-9]/g, '');
    const base = await crypto.subtle.importKey('raw', enc.encode(clean), 'PBKDF2', false, ['deriveBits']);
    const bits = new Uint8Array(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: enc.encode(SALT), iterations: ROUNDS }, base, 384));
    const id = Array.from(bits.slice(0, 16), b => b.toString(16).padStart(2, '0')).join('');
    const res = await fetch('exam/' + id + '.bin', { cache: 'no-cache' });
    if (!res.ok) throw res.status; // 404: no set has this password
    const raw = await res.arrayBuffer();
    key = await crypto.subtle.importKey('raw', hex(await setKey(id, clean, sid)), 'AES-GCM', false, ['decrypt']);
    const bundle = JSON.parse(new TextDecoder().decode(await decrypt(raw)));
    EXAM = bundle.exam; assets = bundle.assets;
  }
  const hex = h => new Uint8Array(h.match(/../g).map(b => parseInt(b, 16)));
  async function setKey(id, password, sid) {
    const kept = 'ier-key-' + id;
    try { const k = sessionStorage.getItem(kept); if (/^[0-9a-f]{64}$/.test(k)) return k; } catch (e) {} // a reload in this tab
    if (!SERVER_URL) throw new Shown('This exam is not connected to a server yet (config.js).');
    let reply = null;
    for (let i = 0; i < 4 && !reply; i++) {
      if (i) await wait(1500 * i + Math.random() * 2000);
      try { const r = await post({ type: 'unlock', password: password, studentId: sid }); if (r && (r.ok || !r.retry)) reply = r; } catch (e) { /* try again */ }
    }
    if (!reply) throw new Shown('The exam server could not be reached. Check the internet and try again.');
    if (reply.ok && /^[0-9a-f]{64}$/.test(reply.key)) { try { sessionStorage.setItem(kept, reply.key); } catch (e) {} return reply.key; }
    const at = reply.opens ? reply.opens.slice(11) : '';
    throw new Shown({
      early: `This exam has not started yet. It opens at ${at}.`,
      late: `This exam started at ${at} and it is too late to start it now. Talk to your teacher.`,
      expired: 'This password has expired: its exam is over.',
      wrong: 'This password is not correct. Check it with your teacher.'
    }[reply.error] || 'This exam is not open now. Talk to your teacher.');
  }
  async function open(url) {
    const res = await fetch(url, { cache: 'no-cache' });
    if (!res.ok) throw res.status;
    return decrypt(await res.arrayBuffer());
  }
  const decrypt = raw => { const buf = new Uint8Array(raw); return crypto.subtle.decrypt({ name: 'AES-GCM', iv: buf.slice(0, 12) }, key, buf.slice(12)); };
  const files = {};
  const asset = name => files[name] || (files[name] = open('exam/' + assets[name].file)
    .then(b => URL.createObjectURL(new Blob([b], { type: assets[name].type })))
    .catch(err => { delete files[name]; $('assetWarn').hidden = false; throw err; }));
  const show_ = p => p.catch(() => {}); // a failed picture shows the warning; the rest of the exam carries on

  let opening = false;
  $('startForm').onsubmit = async e => {
    e.preventDefault();
    if (opening) return; // a second click or Enter while the exam is opening
    const name = $('name').value.trim(), sid = $('sid').value.trim(), roll = $('roll').value.trim(), msg = $('startMsg'), btn = $('startBtn');
    $('sid').setCustomValidity(squash(sid) ? '' : 'Enter your registration number using English letters or numbers.');
    $('roll').setCustomValidity(squash(roll) ? '' : 'Enter your exam roll using English letters or numbers.');
    if (!name || !squash(sid) || !squash(roll)) { $('startForm').reportValidity(); return; }
    if (!window.crypto || !crypto.subtle) { msg.textContent = 'This browser cannot open the exam. Use Chrome, Edge or Firefox, and the https:// link.'; return; }
    btn.disabled = true; opening = true; msg.textContent = 'Opening the exam…';
    try {
      if (!EXAM) { await unlock($('pw').value, sid); ready(); }
    } catch (err) {
      btn.disabled = false; opening = false; EXAM = null;
      msg.textContent = err instanceof Shown ? err.message : err === 404 || (err && err.name === 'OperationError') ? 'This password is not correct. Check it with your teacher.'
        : 'The exam could not be opened. Check the internet and try again.';
      return;
    }
    msg.textContent = ''; btn.disabled = false; opening = false;
    begin(name, sid, roll);
  };
  $('sid').oninput = () => $('sid').setCustomValidity('');
  $('roll').oninput = () => $('roll').setCustomValidity('');
  $('pw').oninput = () => { $('startMsg').textContent = ''; };

  function ready() {
    const h = EXAM.html;
    $('values').innerHTML = h.values.map(v => `<code>${v}</code>`).join(' ');
    for (const [k, file] of [['before', h.files.before], ['after', h.files.after]]) show_(asset(file).then(u => { $(k + 'Pic').src = u; $(k + 'Link').href = u; }));
    show_(asset(h.files.after).then(u => { $('peekPic').src = u; }));
    show_(asset(h.picture).then(u => fetch(u)).then(r => r.text()).then(t => { picture = 'data:image/svg+xml,' + encodeURIComponent(t).replace(/'/g, '%27'); if (state) draw(); }));
    $('formDesc').textContent = EXAM.form.description;
    const formTable = sections => '<tr><th>Question</th><th>Type</th><th>Options</th><th>Settings</th></tr>' + sections.map(s =>
      `<tr class="sec"><td colspan="4">${s.name}</td></tr>` + s.rows.map(r => '<tr>' + r.map(c => `<td>${c}</td>`).join('') + '</tr>').join('')).join('');
    $('formTable').innerHTML = formTable(EXAM.form.sections);
    $('formTable2').innerHTML = formTable(EXAM.form.extra || []);
    $('promptTask').innerHTML = EXAM.prompt;
    show_(asset(EXAM.video.before).then(u => { $('v1').src = u; }));
    show_(asset(EXAM.video.after).then(u => { $('v2').src = u; }));
    if (EXAM.video.overlay) show_(asset(EXAM.video.overlay).then(u => { $('v3').src = u; }));
    if (EXAM.video.logo) show_(asset(EXAM.video.logo).then(u => { $('logoPic').src = u; }));
  }

  function newId() {
    return 'S' + Date.now().toString(36) + '-' + Array.from(crypto.getRandomValues(new Uint8Array(8)), b => b.toString(36).padStart(2, '0')).join('');
  }

  // Saved work from this browser, made safe whatever shape it is in (an older version, or edited by hand)
  function tidy(d) {
    if (!d || typeof d !== 'object' || Array.isArray(d)) return null;
    const text = v => typeof v === 'string' ? v : '';
    return Object.assign(d, {
      id: /^[\w-]{8,60}$/.test(d.id) ? d.id : newId(), set: EXAM.set,
      startedMs: Number.isFinite(d.startedMs) ? d.startedMs : Date.now(), startedAt: text(d.startedAt) || new Date().toLocaleString('en-GB'),
      html: typeof d.html === 'string' ? d.html : EXAM.html.starter, formLink: text(d.formLink), prompt: text(d.prompt),
      steps: Array.isArray(d.steps) ? d.steps.slice(0, 40).map(text) : [], done: d.done === true, ipStart: text(d.ipStart)
    });
  }

  function begin(name, sid, roll) {
    let old = null;
    try { old = JSON.parse(localStorage.getItem(draftKey(sid))); } catch (e) {}
    old = tidy(old);
    state = old || { id: newId(), set: EXAM.set, startedAt: new Date().toLocaleString('en-GB'), startedMs: Date.now(), html: EXAM.html.starter, formLink: '', prompt: '', steps: Array(CHANGES).fill('') };
    if (!state.startedMs) state.startedMs = Date.now();
    while (state.steps.length < CHANGES) state.steps.push('');
    state.name = name; state.studentId = sid; state.roll = roll;
    $('who').textContent = `${name}, Reg. ${sid}, Roll ${roll}`; $('who').hidden = false;
    $('formTitle').textContent = `${EXAM.form.title} - ${sid}`;
    $('html').value = state.html; $('formLink').value = state.formLink; $('prompt').value = state.prompt;
    drawSteps(); draw(); checkLink(); save();
    $('start').hidden = true; $('exam').hidden = false; show(1);
    if (state.done) return finished();
    tick(); clearInterval(clock); clock = setInterval(tick, 1000);
    sendStart(!!old);
  }

  /* ---------- Clock ---------- */
  // The top bar (with the timer) stays on screen while scrolling; the task tabs stick just below it
  (function () {
    const top = document.querySelector('.top'), fit = () => document.documentElement.style.setProperty('--top-h', top.offsetHeight + 'px');
    fit(); window.addEventListener('resize', fit);
    if (window.ResizeObserver) new ResizeObserver(fit).observe(top);
  })();
  const used = () => Math.max(0, Date.now() - state.startedMs); // a computer clock set back never shows negative time
  function tick() {
    const left = LIMIT - used(), t = $('timer');
    t.hidden = false;
    if (left > 0) { t.textContent = 'Time left ' + mmss(left); t.className = left <= 5 * 60000 ? 'timer low' : 'timer'; }
    else { t.textContent = 'Over time +' + mmss(-left); t.className = 'timer over'; $('timeUp').hidden = false; }
  }

  /* ---------- Where the student is working from ---------- */
  let ipJob = null;
  const ip = fresh => (!ipJob || fresh) ? (ipJob = lookup()) : ipJob;
  async function lookup() {
    const ways = [['https://api.ipify.org?format=json', r => r.json().then(j => j.ip)], ['https://ipv4.icanhazip.com', r => r.text()]];
    for (const [url, read] of ways) {
      try {
        const stop = new AbortController(), t = setTimeout(() => stop.abort(), 5000);
        const res = await fetch(url, { cache: 'no-store', signal: stop.signal });
        const v = res.ok ? String(await read(res)).trim() : ''; clearTimeout(t);
        if (/^[0-9a-f.:]{3,45}$/i.test(v)) return v;
      } catch (e) { /* try the next one */ }
    }
    return '';
  }
  const post = body => fetch(SERVER_URL, { method: 'POST', body: JSON.stringify(body), headers: { 'Content-Type': 'text/plain;charset=utf-8' } }).then(r => r.json());

  // Tells the server when and where the exam was opened. The student is never kept waiting for it.
  async function sendStart(again) {
    const where = await ip();
    if (where && !state.ipStart) { state.ipStart = where; save(); }
    const body = { type: 'start', id: state.id, set: state.set, name: state.name, studentId: state.studentId, roll: state.roll, ip: where, browser: navigator.userAgent.slice(0, 300), again };
    for (let i = 0; SERVER_URL && i < 4; i++) {
      if (i) await wait(2000 * i + Math.random() * 4000);
      try { const reply = await post(body); if (reply.ok || !reply.retry) return; } catch (e) { /* try again */ }
    }
  }

  /* ---------- Saving in this browser ---------- */
  function save() {
    try { localStorage.setItem(draftKey(state.studentId), JSON.stringify(state)); $('saved').textContent = 'Saved in this browser'; }
    catch (e) { $('saved').textContent = 'Not saved: keep this page open'; }
  }
  function changed() { $('saved').textContent = 'Saving'; clearTimeout(saveTimer); saveTimer = setTimeout(save, 400); }
  window.addEventListener('pagehide', () => { if (state && !state.done) save(); });

  /* ---------- Task 1 ---------- */
  // The preview is sealed off from this site, so its picture is placed inside it as text
  function draw() { $('preview').srcdoc = picture ? state.html.split(EXAM.html.picture).join(picture) : state.html; }
  $('peek').onclick = () => {
    const on = $('peekPic').hidden;
    $('peekPic').hidden = !on; $('preview').hidden = on;
    $('peekTitle').textContent = on ? 'Page you must make' : 'Your page'; $('peek').textContent = on ? 'Show your page' : 'Show the target';
  };
  $('html').oninput = e => { state.html = e.target.value; changed(); clearTimeout(previewTimer); previewTimer = setTimeout(draw, 350); };
  $('reset').onclick = () => { if (window.confirm('Go back to the original HTML? Your changes in Task 1 will be lost.')) { state.html = $('html').value = EXAM.html.starter; draw(); changed(); } };

  /* ---------- Task 2 ---------- */
  $('formLink').oninput = e => { state.formLink = e.target.value.trim(); checkLink(); changed(); };
  $('prompt').oninput = e => { state.prompt = e.target.value; changed(); };
  function linkProblem() {
    const u = state.formLink;
    if (!u) return '';
    if (!/^https:\/\/(docs\.google\.com\/forms\/|forms\.gle\/)\S+$/i.test(u)) return 'This does not look like a Google Forms link. Copy the full link, starting with https://';
    if (/\/edit\b/.test(u)) return 'This is the editor link. Use Copy responder link in Google Forms instead.';
    return '';
  }
  function checkLink() { $('linkHint').textContent = linkProblem(); }

  /* ---------- Task 3 ---------- */
  function drawSteps() {
    $('steps').replaceChildren(...state.steps.map((text, i) => {
      const li = document.createElement('li'), label = document.createElement('label'), box = document.createElement('textarea');
      label.textContent = i < CHANGES ? 'Change ' + (i + 1) : 'Extra box'; label.htmlFor = 'step' + i;
      box.id = 'step' + i; box.rows = 2; box.maxLength = 1000; box.value = text;
      if (i === 0) box.placeholder = 'For example: Delete the part from 0:06 to 0:09 where the screen goes black.';
      box.oninput = () => { state.steps[i] = box.value; changed(); };
      li.append(label, box); return li;
    }));
  }
  $('addStep').onclick = () => { if (state.steps.length < 40) { state.steps.push(''); drawSteps(); $('steps').lastChild.querySelector('textarea').focus(); changed(); } };

  /* ---------- Moving between tasks ---------- */
  function show(n) {
    document.querySelectorAll('[data-panel]').forEach(p => p.hidden = p.dataset.panel != n);
    document.querySelectorAll('[data-task]').forEach(b => b.setAttribute('aria-current', b.dataset.task == n));
    document.querySelectorAll('video').forEach(v => v.pause());
    if (n == 4) review();
    window.scrollTo(0, 0);
  }
  document.querySelectorAll('[data-task]').forEach(b => b.onclick = () => show(b.dataset.task));

  function missing() {
    const out = [];
    if (!state.html.trim()) out.push('Task 1: the HTML is empty. Use "Start again" to get the original back.');
    else if (state.html.trim() === EXAM.html.starter.trim()) out.push('Task 1: you have not changed the HTML.');
    if (!state.formLink) out.push('Task 2: there is no form link.'); else if (linkProblem()) out.push('Task 2: check your form link. ' + linkProblem());
    if (!state.prompt.trim()) out.push('Task 2: there is no prompt.');
    const n = steps().length;
    if (!n) out.push('Task 3: there are no changes written.'); else if (n < CHANGES) out.push(`Task 3: you have written ${n} of the ${CHANGES} changes.`);
    return out;
  }
  function review() {
    const todo = missing();
    const lines = todo.map(t => ['todo', t]);
    if (!todo.length) lines.push(['', 'All three tasks have an answer.']);
    if (state.prompt.trim()) lines.push(['', `Prompt: ${words(state.prompt)} words`]);
    const over = used() - LIMIT;
    lines.push(over > 0 ? ['todo', `Time used: ${mmss(used())}. That is ${mmss(over)} over the ${MINUTES} minutes, and it is sent to your teacher.`] : ['', `Time used: ${mmss(used())} of ${MINUTES} minutes`]);
    if (state.done) { lines.length = 0; lines.push(['', `Submitted ${state.at}.`]); }
    $('review').replaceChildren(...lines.map(([c, t]) => { const li = document.createElement('li'); li.className = c; li.textContent = t; return li; }));
  }

  /* ---------- Submitting ---------- */
  $('submit').onclick = () => {
    const n = missing().length;
    $('confirmText').textContent = (n ? 'Some answers are missing or need checking. ' : '') + `Submit the exam for ${state.name}, registration number ${state.studentId}, exam roll ${state.roll}?`;
    $('confirm').showModal();
  };
  $('no').onclick = () => $('confirm').close();
  $('yes').onclick = () => { $('confirm').close(); send(); };

  let sending = false;
  async function send() {
    if (sending || state.done) return; // already on its way, or already received
    sending = true;
    try { await sendOnce(); } finally { sending = false; }
  }
  async function sendOnce() {
    const box = $('sendState'), btn = $('submit');
    save(); btn.disabled = true; box.className = ''; box.textContent = 'Sending your answers. Keep this page open.';
    const body = { id: state.id, set: state.set, name: state.name, studentId: state.studentId, roll: state.roll, startedAt: state.startedAt,
      html: state.html, formLink: state.formLink, prompt: state.prompt, steps: steps(),
      minutes: Math.round(used() / 6000) / 10, ip: await ip(true), ipStart: state.ipStart || '', browser: navigator.userAgent.slice(0, 300) };
    // A whole class submits together, so failed sends are repeated after a random wait
    for (let i = 0; SERVER_URL && i < 5; i++) {
      if (i) { box.textContent = 'The server is busy. Trying again. Keep this page open.'; await wait(1500 * i + Math.random() * 3000); }
      try {
        const stop = new AbortController(), t = setTimeout(() => stop.abort(), 45000);
        const res = await fetch(SERVER_URL, { method: 'POST', body: JSON.stringify(body), headers: { 'Content-Type': 'text/plain;charset=utf-8' }, signal: stop.signal });
        const reply = await res.json(); clearTimeout(t);
        if (reply.ok && reply.id === state.id) {
          state.done = true; state.at = new Date().toLocaleString('en-GB'); state.minutes = body.minutes;
          save(); return finished();
        }
        if (!reply.retry) break;
      } catch (e) { /* network problem or busy server: try again */ }
    }
    btn.disabled = false; box.className = 'bad';
    box.textContent = SERVER_URL ? 'Your answers were not sent. They are still saved in this browser. Check the internet and press Submit again. If it still fails, ' : 'This exam is not connected to a server yet (config.js). For now, ';
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([JSON.stringify(body)], { type: 'application/json' })); a.download = `exam-${squash(state.studentId)}.json`;
    a.textContent = 'download your answers'; box.append(a, ' and give the file to your teacher.');
  }

  // After submitting, the work stays on screen for the teacher to check, but nothing can be changed
  function finished() {
    clearInterval(clock);
    $('start').hidden = true; $('exam').hidden = false; $('timeUp').hidden = true; $('saved').textContent = 'Submitted';
    const t = $('timer'); t.hidden = false; t.className = 'timer done'; t.textContent = 'Submitted' + (state.minutes ? ` after ${mmss(state.minutes * 60000)}` : '');
    $('doneText').textContent = `${state.name}, registration number ${state.studentId}, exam roll ${state.roll || '-'}. Received ${state.at}. Receipt ${state.id.slice(-8).toUpperCase()}.`;
    $('doneBanner').hidden = false;
    document.querySelectorAll('#exam textarea, #exam input').forEach(e => { e.readOnly = true; });
    ['reset', 'addStep', 'submit'].forEach(id => { $(id).disabled = true; $(id).hidden = true; });
    $('sendState').className = ''; $('sendState').textContent = 'Submitted. The answers on these pages are the ones your teacher received.';
    document.querySelectorAll('#exam [data-panel="4"] p').forEach(p => { if (/submit once/.test(p.textContent)) p.hidden = true; });
    window.scrollTo(0, 0);
  }
})();
