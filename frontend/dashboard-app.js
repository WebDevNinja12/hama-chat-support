let token = localStorage.getItem('hama_token');

const API = (window.HAMA_API_URL || (document.querySelector('meta[name="hama-api-url"]') || {}).content || '').replace(/\/$/, '') || window.location.origin;
function apiUrl(path) { return path.startsWith('http') ? path : (API + path); }

let user = null;
let socket = null;
let chats = {};
let currentChatId = null;
let filter = 'open';

(function checkApi(){
  var el = document.getElementById('api-status');
  if (!el) return;
  el.textContent = 'API: ' + API + ' …';
  fetch(apiUrl('/api/health')).then(function(r){ return r.json(); }).then(function(){
    el.textContent = 'API online · ' + API;
    el.style.color = '#059669';
  }).catch(function(){
    el.textContent = 'API offline · ' + API;
    el.style.color = '#dc2626';
  });
})();

(function handleSsoReturn() {
  try {
    const p = new URLSearchParams(location.search);
    const err = p.get('sso_error');
    if (err) {
      const el = document.getElementById('login-error');
      el.textContent = err;
      el.style.display = 'block';
      history.replaceState({}, '', location.pathname);
      return;
    }
    const t = p.get('sso_token');
    const u = p.get('sso_user');
    if (t && u) {
      token = t;
      user = JSON.parse(u);
      localStorage.setItem('hama_token', token);
      localStorage.setItem('hama_user', JSON.stringify(user));
      history.replaceState({}, '', location.pathname);
    }
  } catch (e) {}
})();

async function loadSsoButtons() {
  try {
    const res = await fetch(apiUrl('/api/auth/sso/providers'));
    const data = await res.json();
    const box = document.getElementById('sso-box');
    const pw = document.getElementById('password-box');
    if (!data.enabled || !data.providers || !data.providers.length) return;
    box.style.display = 'block';
    box.innerHTML = data.providers.map(p =>
      '<a class="sso-btn" href="' + apiUrl('/api/auth/sso/' + p.id) + '">' + p.label + '</a>'
    ).join('') + (data.passwordLogin !== false ? '<div class="sso-or">or use password</div>' : '');
    if (data.passwordLogin === false) pw.style.display = 'none';
  } catch (e) {}
}
loadSsoButtons();

document.addEventListener('click', e => {
  const btn = e.target.closest('.toggle-pw');
  if (!btn) return;
  const input = document.getElementById(btn.dataset.target);
  if (!input) return;
  const show = input.type === 'password';
  input.type = show ? 'text' : 'password';
  btn.textContent = show ? 'Hide' : 'Show';
});

const esc = s => { const d = document.createElement('div'); d.textContent = s || ''; return d.innerHTML; };
const formatTime = iso => { try { return new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }); } catch { return ''; } };
const timeAgo = iso => {
  const s = Math.floor((Date.now() - new Date(iso)) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return Math.floor(s / 60) + 'm';
  if (s < 86400) return Math.floor(s / 3600) + 'h';
  return Math.floor(s / 86400) + 'd';
};

async function login() {
  const err = document.getElementById('login-error');
  err.style.display = 'none';
  try {
    const res = await fetch(apiUrl('/api/auth/login'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        username: document.getElementById('login-user').value.trim(),
        password: document.getElementById('login-pass').value
      })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'Login failed');
    token = data.token;
    user = data.user;
    localStorage.setItem('hama_token', token);
    localStorage.setItem('hama_user', JSON.stringify(user));
    showApp();
  } catch (e) {
    let msg = e.message || 'Login failed';
    if (msg === 'Failed to fetch' || e.name === 'TypeError') {
      msg = 'Cannot reach API at ' + API + '. Wait for Render to wake, open /api/health, then retry.';
    }
    err.textContent = msg;
    err.style.display = 'block';
  }
}

function logout() {
  fetch(apiUrl('/api/auth/logout'), { method: 'POST', headers: { Authorization: 'Bearer ' + token } });
  localStorage.clear();
  location.reload();
}

function showApp() {
  document.getElementById('login').style.display = 'none';
  document.getElementById('app').style.display = 'flex';
  document.getElementById('user-name').textContent = user.name + (user.role === 'admin' ? ' · Admin' : '');
  if (user.role === 'admin') {
    document.getElementById('btn-admin').style.display = 'inline-block';
    document.getElementById('btn-docs').style.display = 'inline-block';
  }
  connectSocket();
  showChats();
}

function hideAll() {
  ['sidebar', 'chat-panel', 'admin-panel', 'docs-panel', 'password-panel'].forEach(id => {
    const el = document.getElementById(id);
    if (el) el.style.display = 'none';
  });
}
function showChats() {
  hideAll();
  document.getElementById('sidebar').style.display = 'flex';
  document.getElementById('chat-panel').style.display = 'flex';
}

function connectSocket() {
  socket = io(API, { auth: { token }, transports: ['websocket', 'polling'] });
  socket.on('chats:list', list => { list.forEach(c => chats[c.id] = c); renderChatList(); });
  socket.on('chat:new', c => { chats[c.id] = c; renderChatList(); });
  socket.on('chat:updated', c => {
    chats[c.id] = c;
    renderChatList();
    if (currentChatId === c.id) renderChatPanel(c.id);
  });
  socket.on('chat:escalated', c => { chats[c.id] = c; renderChatList(); });
  socket.on('message:new', msg => {
    if (currentChatId === (msg.chat_id || msg.chatId)) appendMsg(msg);
  });
}

function renderChatList() {
  const list = Object.values(chats)
    .filter(c => filter === 'all' || c.status !== 'resolved')
    .sort((a, b) => {
      const o = { needs_attention: 0, with_agent: 1, bot: 2, resolved: 3 };
      const ca = a.is_complaint ? -1 : 0;
      const cb = b.is_complaint ? -1 : 0;
      if (ca !== cb) return ca - cb;
      return (o[a.status] ?? 9) - (o[b.status] ?? 9) || new Date(b.updated_at) - new Date(a.updated_at);
    });
  const el = document.getElementById('chat-list');
  el.innerHTML = list.map(c => `
    <div class="item ${c.status} ${c.is_complaint ? 'complaint' : ''} ${currentChatId === c.id ? 'active' : ''}" data-id="${c.id}">
      <div class="n">${esc(c.customer_name || 'Customer')}</div>
      <div class="m">${esc(c.customer_contact || '')} · ${timeAgo(c.updated_at)}</div>
      <span class="badge badge-${c.status}">${String(c.status || '').replace('_', ' ')}</span>
      ${c.is_complaint ? '<span class="badge badge-complaint">Complaint</span>' : ''}
    </div>`).join('') || '<p style="padding:16px;color:var(--m)">No chats yet</p>';
  el.querySelectorAll('.item').forEach(i => i.onclick = () => openChat(i.dataset.id));
}

function openChat(id) {
  currentChatId = id;
  socket.emit('chat:join', { chatId: id });
  socket.emit('chat:history', { chatId: id }, res => {
    if (res.error) return alert(res.error);
    chats[id] = res.chat;
    renderChatPanel(id, res.messages);
    renderChatList();
  });
}

function renderChatPanel(id, messages) {
  const chat = chats[id];
  if (!chat) return;
  const panel = document.getElementById('chat-panel');
  panel.className = 'panel-chat';
  const complaint = chat.is_complaint
    ? `<div class="hint" style="color:var(--d);margin-top:4px"><strong>Complaint:</strong> ${esc(chat.complaint_preview || '')}</div>`
    : '';
  panel.innerHTML = `
    <div class="ch">
      <div>
        <strong>${esc(chat.customer_name)}</strong>
        <div style="font-size:.75rem;color:var(--m)">${esc(chat.customer_contact)} · ${String(chat.status || '').replace('_', ' ')}</div>
        ${complaint}
      </div>
      <div class="acts">
        ${chat.status !== 'with_agent' || chat.agent_id != user.id
          ? `<button type="button" class="pri" onclick="takeOver('${id}')">Take over</button>` : ''}
        <button type="button" onclick="toBot('${id}')">To bot</button>
        <button type="button" class="dang" onclick="resolveChat('${id}')">Resolve</button>
      </div>
    </div>
    <div class="msgs" id="messages"></div>
    <div class="compose">
      <label style="font-size:.75rem;color:var(--m)"><input type="checkbox" id="internal-note"/> Internal note</label>
      <textarea id="compose-input" placeholder="Type a reply…"></textarea>
      <button type="button" onclick="sendAgentMsg()">Send</button>
    </div>`;
  (messages || []).forEach(m => appendMsg(m, document.getElementById('messages')));
  const ta = document.getElementById('compose-input');
  if (ta) ta.onkeydown = e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); sendAgentMsg(); } };
}

function appendMsg(msg, container) {
  const el = container || document.getElementById('messages');
  if (!el) return;
  const div = document.createElement('div');
  div.className = 'msg ' + (msg.is_internal ? 'system' : msg.sender_type);
  const b = document.createElement('div');
  b.className = 'bubble';
  b.textContent = msg.content || '';
  div.appendChild(b);
  const meta = document.createElement('div');
  meta.className = 'meta';
  meta.textContent = (msg.sender_name || '') + ' · ' + formatTime(msg.created_at);
  div.appendChild(meta);
  el.appendChild(div);
  el.scrollTop = el.scrollHeight;
}

function sendAgentMsg() {
  const input = document.getElementById('compose-input');
  const content = input.value.trim();
  if (!content || !currentChatId) return;
  socket.emit('message:send', {
    chatId: currentChatId,
    content,
    isInternal: document.getElementById('internal-note').checked
  }, () => { input.value = ''; });
}

window.takeOver = id => socket.emit('chat:takeover', { chatId: id }, r => { if (r && r.error) alert(r.error); });
window.toBot = id => socket.emit('chat:to-bot', { chatId: id });
window.resolveChat = id => socket.emit('chat:resolve', { chatId: id });

async function api(path, opts = {}) {
  const res = await fetch(apiUrl(path), {
    ...opts,
    headers: {
      Authorization: 'Bearer ' + token,
      'Content-Type': 'application/json',
      ...(opts.headers || {})
    }
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Request failed');
  return data;
}

async function loadAdmin() {
  hideAll();
  document.getElementById('admin-panel').style.display = 'block';
  try {
    const stats = await api('/api/admin/stats');
    document.getElementById('stats').innerHTML = `
      <div class="st"><div class="num">${stats.chatsToday}</div><div class="lb">Chats today</div></div>
      <div class="st"><div class="num">${stats.totalChats}</div><div class="lb">Total chats</div></div>
      <div class="st"><div class="num">${stats.escalated}</div><div class="lb">Escalated</div></div>
      <div class="st"><div class="num">${stats.escalationRate}%</div><div class="lb">Escalation rate</div></div>`;
    const settings = await api('/api/admin/settings');
    document.getElementById('setting-greeting').value = settings.greeting || '';
    const kb = await api('/api/admin/knowledge');
    document.getElementById('kb-body').innerHTML = kb.map(k =>
      `<tr><td>${esc(k.category)}</td><td>${esc(k.keywords)}</td><td>${esc((k.answer || '').slice(0, 80))}</td>
       <td><button type="button" class="btn d" data-del-kb="${k.id}">Del</button></td></tr>`
    ).join('');
    document.querySelectorAll('[data-del-kb]').forEach(b => b.onclick = async () => {
      await api('/api/admin/knowledge/' + b.dataset.delKb, { method: 'DELETE' });
      loadAdmin();
    });
    const agents = await api('/api/admin/agents');
    document.getElementById('agents-body').innerHTML = agents.map(a =>
      `<tr><td>${esc(a.name)}</td><td>${esc(a.username)}</td><td>${esc(a.role)}</td>
       <td>${a.id === user.id ? '' : `<button type="button" class="btn d" data-del-ag="${a.id}">Remove</button>`}</td></tr>`
    ).join('');
    document.querySelectorAll('[data-del-ag]').forEach(b => b.onclick = async () => {
      await api('/api/admin/agents/' + b.dataset.delAg, { method: 'DELETE' });
      loadAdmin();
    });
  } catch (e) {
    document.getElementById('seed-result').textContent = e.message;
  }
}

async function loadDocs() {
  hideAll();
  document.getElementById('docs-panel').style.display = 'block';
  try {
    const docs = await api('/api/documents');
    const list = Array.isArray(docs) ? docs : (docs.items || []);
    document.getElementById('docs-body').innerHTML = list.map(d =>
      `<tr><td>${esc(d.title)}</td><td>${esc(d.kind)}</td><td>${d.word_count || 0}</td>
       <td><button type="button" class="btn d" data-del-doc="${d.id}">Delete</button></td></tr>`
    ).join('') || '<tr><td colspan="4">No documents yet</td></tr>';
    document.querySelectorAll('[data-del-doc]').forEach(b => b.onclick = async () => {
      await api('/api/documents/' + b.dataset.delDoc, { method: 'DELETE' });
      loadDocs();
    });
  } catch (e) {
    document.getElementById('note-result').textContent = e.message;
  }
}

document.getElementById('login-btn').onclick = login;
document.getElementById('logout-btn').onclick = logout;
document.getElementById('btn-chats').onclick = showChats;
document.getElementById('btn-admin').onclick = loadAdmin;
document.getElementById('btn-docs').onclick = loadDocs;
document.getElementById('btn-password').onclick = () => {
  hideAll();
  document.getElementById('password-panel').style.display = 'block';
};

document.querySelectorAll('.tabs button').forEach(b => {
  b.onclick = () => {
    document.querySelectorAll('.tabs button').forEach(x => x.classList.remove('active'));
    b.classList.add('active');
    filter = b.dataset.filter;
    renderChatList();
  };
});

document.getElementById('btn-seed').onclick = async () => {
  try {
    const r = await api('/api/admin/seed', { method: 'POST', body: '{}' });
    document.getElementById('seed-result').textContent = (r.messages || [r.message || 'Done']).join(' · ');
  } catch (e) { document.getElementById('seed-result').textContent = e.message; }
};
document.getElementById('btn-seed-pw').onclick = async () => {
  try {
    const r = await api('/api/admin/seed', { method: 'POST', body: JSON.stringify({ resetAdminPassword: true }) });
    document.getElementById('seed-result').textContent = (r.messages || []).join(' · ');
  } catch (e) { document.getElementById('seed-result').textContent = e.message; }
};
document.getElementById('btn-clear').onclick = async () => {
  if (!confirm('Delete ALL chats and messages?')) return;
  try {
    const r = await api('/api/admin/chats/clear', { method: 'POST', body: '{}' });
    document.getElementById('seed-result').textContent = r.message || 'Cleared';
    chats = {}; renderChatList();
  } catch (e) { document.getElementById('seed-result').textContent = e.message; }
};
document.getElementById('save-greeting').onclick = async () => {
  await api('/api/admin/settings', {
    method: 'PUT',
    body: JSON.stringify({ greeting: document.getElementById('setting-greeting').value })
  });
  alert('Greeting saved');
};
document.getElementById('kb-add').onclick = async () => {
  await api('/api/admin/knowledge', {
    method: 'POST',
    body: JSON.stringify({
      category: document.getElementById('kb-cat').value,
      keywords: document.getElementById('kb-keywords').value,
      answer: document.getElementById('kb-answer').value
    })
  });
  loadAdmin();
};
document.getElementById('ag-add').onclick = async () => {
  await api('/api/admin/agents', {
    method: 'POST',
    body: JSON.stringify({
      username: document.getElementById('ag-user').value,
      password: document.getElementById('ag-pass').value,
      name: document.getElementById('ag-name').value,
      role: document.getElementById('ag-role').value
    })
  });
  loadAdmin();
};
document.getElementById('btn-test-alert').onclick = async () => {
  try {
    const r = await api('/api/ops/alerts/test', { method: 'POST', body: '{}' });
    document.getElementById('alert-result').textContent = r.message || 'Sent';
  } catch (e) { document.getElementById('alert-result').textContent = e.message; }
};
document.getElementById('note-btn').onclick = async () => {
  try {
    await api('/api/documents/note', {
      method: 'POST',
      body: JSON.stringify({
        title: document.getElementById('note-title').value,
        content: document.getElementById('note-body').value
      })
    });
    document.getElementById('note-result').textContent = 'Saved';
    loadDocs();
  } catch (e) { document.getElementById('note-result').textContent = e.message; }
};
document.getElementById('test-btn').onclick = async () => {
  try {
    const r = await api('/api/documents/test', {
      method: 'POST',
      body: JSON.stringify({ question: document.getElementById('test-q').value })
    });
    document.getElementById('test-result').textContent =
      (r.verdict || '') + ' — ' + (r.answer || r.hint || JSON.stringify(r));
  } catch (e) { document.getElementById('test-result').textContent = e.message; }
};
document.getElementById('btn-change-pass2').onclick = async () => {
  const a = document.getElementById('new-pass2a').value;
  const b = document.getElementById('new-pass2b').value;
  if (a !== b) return document.getElementById('pass-result2').textContent = 'Passwords do not match';
  try {
    await api('/api/auth/change-password', {
      method: 'POST',
      body: JSON.stringify({
        currentPassword: document.getElementById('cur-pass2').value,
        newPassword: a
      })
    });
    document.getElementById('pass-result2').textContent = 'Password updated';
  } catch (e) { document.getElementById('pass-result2').textContent = e.message; }
};

if (token) {
  try { user = user || JSON.parse(localStorage.getItem('hama_user') || '{}'); } catch (e) { user = null; }
  fetch(apiUrl('/api/auth/me'), { headers: { Authorization: 'Bearer ' + token } })
    .then(r => r.ok ? r.json() : Promise.reject())
    .then(d => { user = d.user; showApp(); })
    .catch(() => { localStorage.clear(); token = null; });
}
