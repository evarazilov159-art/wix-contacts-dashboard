// Wix Contacts Dashboard — frontend
// Talks only to our own backend (/api/...). The Wix API key never reaches the browser.

const PAGE_SIZE = 25;
const state = { contacts: [], offset: 0, total: 0, editing: null, deleting: null };
const $ = (id) => document.getElementById(id);

// ---------- API helper ----------
async function api(method, url, body) {
  const res = await fetch(url, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : {},
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
  return data;
}

// ---------- rendering ----------
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fullName = (c) => [c.firstName, c.lastName].filter(Boolean).join(' ') || '(no name)';
const fmtDate = (d) => (d ? new Date(d).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' }) : '');

function render() {
  const q = $('search').value.trim().toLowerCase();
  const list = q
    ? state.contacts.filter((c) => [fullName(c), c.email, c.phone, c.company].join(' ').toLowerCase().includes(q))
    : state.contacts;

  $('rows').innerHTML = list
    .map(
      (c) => `<tr>
        <td><span class="name">${esc(fullName(c))}</span>${c.isMember ? '<span class="badge">Member</span>' : ''}
            ${c.jobTitle ? `<div class="muted">${esc(c.jobTitle)}</div>` : ''}</td>
        <td>${esc(c.email) || '<span class="muted">—</span>'}</td>
        <td>${esc(c.phone) || '<span class="muted">—</span>'}</td>
        <td>${esc(c.company) || '<span class="muted">—</span>'}</td>
        <td class="muted">${esc(fmtDate(c.createdDate))}</td>
        <td class="right">
          <button class="link" data-edit="${esc(c.id)}">Edit</button>
          <button class="link del" data-del="${esc(c.id)}">Delete</button>
        </td></tr>`
    )
    .join('');

  $('empty').hidden = state.contacts.length > 0;
  if (state.contacts.length && !list.length) {
    $('rows').innerHTML = `<tr><td colspan="6" class="empty">No contacts on this page match “${esc(q)}”.</td></tr>`;
  }

  const from = state.total ? state.offset + 1 : 0;
  const to = state.offset + state.contacts.length;
  $('pageInfo').textContent = state.total ? `${from}–${to} of ${state.total}` : '';
  $('summary').textContent = `${state.total} contact${state.total === 1 ? '' : 's'} on this site`;
  $('prevBtn').disabled = state.offset === 0;
  $('nextBtn').disabled = to >= state.total;
}

async function load(offset = state.offset) {
  $('loading').hidden = false;
  try {
    const data = await api('GET', `/api/contacts?limit=${PAGE_SIZE}&offset=${offset}`);
    state.contacts = data.contacts;
    state.offset = data.paging.offset ?? offset;
    state.total = data.paging.total ?? data.contacts.length;
    // If we deleted the last item on a page, step back a page.
    if (!state.contacts.length && state.offset > 0) return load(Math.max(0, state.offset - PAGE_SIZE));
    setConn(true);
    render();
  } catch (e) {
    setConn(false, e.message);
    toast(e.message, true);
  } finally {
    $('loading').hidden = true;
  }
}

function setConn(ok, msg) {
  const el = $('conn');
  el.className = 'conn ' + (ok ? 'ok' : 'bad');
  el.textContent = ok ? 'Connected to Wix (API key)' : `Not connected: ${msg}`;
}

let toastTimer;
function toast(msg, isError = false) {
  const t = $('toast');
  t.textContent = msg;
  t.className = 'toast' + (isError ? ' error' : '');
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (t.hidden = true), isError ? 6000 : 3000);
}

// ---------- add / edit ----------
function openForm(contact = null) {
  state.editing = contact;
  const f = $('form');
  f.reset();
  $('formTitle').textContent = contact ? 'Edit Contact' : 'Add Contact';
  $('formError').hidden = true;
  if (contact) for (const k of ['firstName', 'lastName', 'email', 'phone', 'company', 'jobTitle']) f.elements[k].value = contact[k] || '';
  $('formModal').hidden = false;
  f.elements.firstName.focus();
}

async function submitForm(e) {
  e.preventDefault();
  const f = $('form');
  const body = Object.fromEntries(['firstName', 'lastName', 'email', 'phone', 'company', 'jobTitle'].map((k) => [k, f.elements[k].value.trim()]));

  if (!body.firstName && !body.lastName && !body.email && !body.phone) return showFormError('Enter at least a name, an email or a phone number.');
  if (body.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(body.email)) return showFormError('Email address looks invalid.');

  $('saveBtn').disabled = true;
  try {
    if (state.editing) {
      await api('PATCH', `/api/contacts/${encodeURIComponent(state.editing.id)}`, { ...body, revision: state.editing.revision });
      toast('Contact updated');
    } else {
      await api('POST', '/api/contacts', body);
      toast('Contact created');
      state.offset = 0; // newest first, so jump to page 1
    }
    $('formModal').hidden = true;
    await load();
  } catch (err) {
    showFormError(err.message);
  } finally {
    $('saveBtn').disabled = false;
  }
}
function showFormError(msg) {
  $('formError').textContent = msg;
  $('formError').hidden = false;
}

// ---------- delete ----------
function openDelete(contact) {
  state.deleting = contact;
  $('deleteText').textContent = `“${fullName(contact)}”${contact.email ? ` (${contact.email})` : ''} will be removed from this site's contact list.`;
  $('deleteError').hidden = true;
  $('deleteModal').hidden = false;
}
async function confirmDelete() {
  const btn = $('confirmDelete');
  btn.disabled = true;
  try {
    await api('DELETE', `/api/contacts/${encodeURIComponent(state.deleting.id)}`);
    $('deleteModal').hidden = true;
    toast('Contact deleted');
    await load();
  } catch (err) {
    $('deleteError').textContent = err.message;
    $('deleteError').hidden = false;
  } finally {
    btn.disabled = false;
  }
}

// ---------- wiring ----------
$('addBtn').onclick = () => openForm();
$('refreshBtn').onclick = () => load();
$('prevBtn').onclick = () => load(Math.max(0, state.offset - PAGE_SIZE));
$('nextBtn').onclick = () => load(state.offset + PAGE_SIZE);
$('search').oninput = render;
$('form').onsubmit = submitForm;
$('confirmDelete').onclick = confirmDelete;
$('rows').onclick = async (e) => {
  const editId = e.target.dataset.edit;
  const delId = e.target.dataset.del;
  if (editId) {
    // Fetch the latest copy so we edit against the current revision.
    try {
      const { contact } = await api('GET', `/api/contacts/${encodeURIComponent(editId)}`);
      openForm(contact);
    } catch (err) {
      toast(err.message, true);
    }
  }
  if (delId) openDelete(state.contacts.find((c) => c.id === delId));
};
document.querySelectorAll('[data-close]').forEach((b) => (b.onclick = () => (b.closest('.overlay').hidden = true)));
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') document.querySelectorAll('.overlay').forEach((o) => (o.hidden = true));
});

load(0);
