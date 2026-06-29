// src/dev/js/dev.js
const API = '/api/dev';

let allUsers = [];
let sortCol = 'created_at';
let sortDir = 'desc';
let filterText = '';

async function api(path, options = {}) {
  const res = await fetch(`${API}/${path}`, {
    ...options,
    headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
    credentials: 'same-origin',
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}

async function init() {
  document.getElementById('dev-login-form')?.addEventListener('submit', handleLogin);
  document.getElementById('dev-logout-btn')?.addEventListener('click', handleLogout);
  document.getElementById('dev-refresh-btn')?.addEventListener('click', loadUsers);
  document.getElementById('dev-search')?.addEventListener('input', (e) => {
    filterText = e.target.value.trim().toLowerCase();
    renderTable();
  });

  document.querySelectorAll('.dev-sheet th[data-col]').forEach((th) => {
    th.addEventListener('click', () => handleSort(th.dataset.col));
  });

  try {
    await api('session');
    showConsole();
    await loadUsers();
  } catch {
    showLogin();
  }
}

function showLogin() {
  document.getElementById('dev-login-section')?.classList.remove('hidden');
  document.getElementById('dev-console-section')?.classList.add('hidden');
}

function showConsole() {
  document.getElementById('dev-login-section')?.classList.add('hidden');
  document.getElementById('dev-console-section')?.classList.remove('hidden');
}

async function handleLogin(e) {
  e.preventDefault();
  const password = document.getElementById('dev-password').value;
  setLoginAlert('');
  try {
    await api('login', { method: 'POST', body: JSON.stringify({ password }) });
    showConsole();
    await loadUsers();
  } catch (err) {
    setLoginAlert(err.message, 'error');
  }
}

async function handleLogout() {
  try {
    await api('logout', { method: 'POST', body: '{}' });
  } catch {
    /* ignore */
  }
  showLogin();
  document.getElementById('dev-password').value = '';
}

async function loadUsers() {
  const data = await api('users');
  allUsers = data.users ?? [];
  document.getElementById('dev-user-count').textContent = `${allUsers.length} rows`;
  renderTable();
}

function handleSort(col) {
  if (sortCol === col) {
    sortDir = sortDir === 'asc' ? 'desc' : 'asc';
  } else {
    sortCol = col;
    sortDir = 'asc';
  }
  updateSortIndicators();
  renderTable();
}

function updateSortIndicators() {
  document.querySelectorAll('.dev-sheet th[data-col]').forEach((th) => {
    const col = th.dataset.col;
    th.classList.toggle('sorted', col === sortCol);
    th.dataset.dir = col === sortCol ? sortDir : '';
  });
}

function filteredUsers() {
  if (!filterText) return allUsers;
  return allUsers.filter((u) =>
    Object.values(u).some((v) => String(v ?? '').toLowerCase().includes(filterText))
  );
}

function sortedUsers(rows) {
  return [...rows].sort((a, b) => {
    const av = a[sortCol];
    const bv = b[sortCol];
    if (av == null && bv == null) return 0;
    if (av == null) return 1;
    if (bv == null) return -1;
    let cmp = 0;
    if (typeof av === 'number' && typeof bv === 'number') {
      cmp = av - bv;
    } else if (typeof av === 'boolean' && typeof bv === 'boolean') {
      cmp = Number(av) - Number(bv);
    } else {
      cmp = String(av).localeCompare(String(bv));
    }
    return sortDir === 'asc' ? cmp : -cmp;
  });
}

function renderTable() {
  const tbody = document.getElementById('dev-users-tbody');
  if (!tbody) return;

  const rows = sortedUsers(filteredUsers());
  tbody.innerHTML = rows
    .map(
      (u, i) => `<tr data-row="${i}">
      <td class="mono" title="${esc(u.id)}">${esc(shortId(u.id))}</td>
      <td>${esc(u.email)}</td>
      <td><span class="dev-tag dev-tag-${esc(u.provider)}">${esc(u.provider)}</span></td>
      <td class="num">${esc(u.homeroom ?? '')}</td>
      <td class="num">${u.student_number ?? ''}</td>
      <td>${esc(u.student_name ?? '')}</td>
      <td class="num">${u.has_password ? '✓' : ''}</td>
      <td class="mono">${esc(formatDate(u.created_at))}</td>
      <td class="mono">${esc(formatDate(u.last_login_at))}</td>
    </tr>`
    )
    .join('');

  document.getElementById('dev-user-count').textContent =
    filterText ? `${rows.length} / ${allUsers.length} rows` : `${allUsers.length} rows`;
  updateSortIndicators();
}

function shortId(id) {
  return id ? `${id.slice(0, 8)}…` : '';
}

function formatDate(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('ja-JP', { hour12: false });
}

function setLoginAlert(message, type = '') {
  const el = document.getElementById('dev-login-alert');
  if (!el) return;
  if (!message) {
    el.innerHTML = '';
    return;
  }
  el.innerHTML = `<p class="dev-alert dev-alert-${type}">${esc(message)}</p>`;
}

function esc(str) {
  const d = document.createElement('div');
  d.textContent = str ?? '';
  return d.innerHTML;
}

init();
