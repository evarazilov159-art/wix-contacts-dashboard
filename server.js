// Wix Contacts Dashboard — backend
// ------------------------------------------------------------
// A tiny, dependency-free Node.js (18+) server that:
//   1. Serves the dashboard UI from ./public
//   2. Exposes a small REST API (/api/contacts...) that proxies to the
//      Wix Contacts v4 API, authenticating with an API key.
//
// WHY A BACKEND?  A Wix API key is an admin credential for your whole
// account. It must never be shipped to the browser. The browser talks to
// this server; only this server talks to Wix.
//
// Docs:
//   API keys:  https://dev.wix.com/docs/api-reference/articles/authentication/api-keys/make-api-calls-with-an-api-key
//   Contacts:  https://dev.wix.com/docs/api-reference/crm/members-contacts/contacts/contacts/contact-v4/introduction
// ------------------------------------------------------------

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');

// ---------- config ----------
loadDotEnv(path.join(__dirname, '.env'));

const PORT = Number(process.env.PORT || 3000);
const WIX_API_KEY = process.env.WIX_API_KEY;
const WIX_SITE_ID = process.env.WIX_SITE_ID;
// Overridable only so the test suite can point at a local mock of the Wix API.
const WIX_API_BASE = (process.env.WIX_API_BASE || 'https://www.wixapis.com').replace(/\/$/, '');

if (!WIX_API_KEY || !WIX_SITE_ID) {
  console.error(
    '\n[config] Missing WIX_API_KEY or WIX_SITE_ID.\n' +
      '         Copy .env.example to .env and fill both values (see README).\n'
  );
  process.exit(1);
}

// ---------- Wix API client ----------
// Every site-level call with an API key needs two headers:
//   Authorization: <API_KEY>        (no "Bearer" prefix)
//   wix-site-id:   <SITE_ID>
async function wix(method, apiPath, body) {
  const res = await fetch(`${WIX_API_BASE}${apiPath}`, {
    method,
    headers: {
      Authorization: WIX_API_KEY,
      'wix-site-id': WIX_SITE_ID,
      'Content-Type': 'application/json',
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });

  const text = await res.text();
  let data = {};
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    data = { raw: text };
  }

  if (!res.ok) {
    const err = new Error(data.message || `Wix API error ${res.status}`);
    err.status = res.status;
    err.details = data;
    throw err;
  }
  return data;
}

const CONTACTS = '/contacts/v4/contacts';

const contactsApi = {
  // Query Contacts — POST /contacts/v4/contacts/query
  query: ({ limit = 50, offset = 0 } = {}) =>
    wix('POST', `${CONTACTS}/query`, {
      query: {
        sort: [{ fieldName: 'createdDate', order: 'DESC' }],
        paging: { limit, offset },
        fieldsets: ['FULL'],
      },
    }),
  // Get Contact — GET /contacts/v4/contacts/{id}
  get: (id) => wix('GET', `${CONTACTS}/${encodeURIComponent(id)}?fieldsets=FULL`),
  // Create Contact — POST /contacts/v4/contacts
  create: (info) => wix('POST', CONTACTS, { info, allowDuplicates: false }),
  // Update Contact — PATCH /contacts/v4/contacts/{id}  (revision is required)
  update: (id, info, revision) =>
    wix('PATCH', `${CONTACTS}/${encodeURIComponent(id)}`, { info, revision, allowDuplicates: false }),
  // Delete Contact — DELETE /contacts/v4/contacts/{id}
  remove: (id) => wix('DELETE', `${CONTACTS}/${encodeURIComponent(id)}`),
};

// ---------- mapping between the simple UI shape and Wix's ContactInfo ----------
function toWixInfo(input) {
  const s = (v) => (typeof v === 'string' ? v.trim() : '');
  const info = {};
  const first = s(input.firstName);
  const last = s(input.lastName);
  if (first || last) info.name = { first, last };

  // Wix stores emails/phones as lists. Sending the wrapper replaces the list,
  // so we always send the full list we want the contact to end up with.
  const email = s(input.email);
  info.emails = { items: email ? [{ tag: 'MAIN', email, primary: true }] : [] };
  const phone = s(input.phone);
  info.phones = { items: phone ? [{ tag: 'MOBILE', phone, primary: true }] : [] };

  info.company = s(input.company);
  info.jobTitle = s(input.jobTitle);
  return info;
}

function fromWixContact(c) {
  const info = c.info || {};
  const primaryEmail =
    (info.emails?.items || []).find((e) => e.primary) || (info.emails?.items || [])[0];
  const primaryPhone =
    (info.phones?.items || []).find((p) => p.primary) || (info.phones?.items || [])[0];
  return {
    id: c.id,
    revision: c.revision,
    firstName: info.name?.first || '',
    lastName: info.name?.last || '',
    email: primaryEmail?.email || c.primaryInfo?.email || '',
    phone: primaryPhone?.phone || c.primaryInfo?.phone || '',
    company: info.company || '',
    jobTitle: info.jobTitle || '',
    isMember: Boolean(c.memberInfo?.memberId),
    createdDate: c.createdDate,
  };
}

function validate(input) {
  const errors = [];
  const has = (k) => typeof input[k] === 'string' && input[k].trim();
  // Wix requires at least one of: name, email, phone.
  if (!has('firstName') && !has('lastName') && !has('email') && !has('phone')) {
    errors.push('Enter at least a name, an email or a phone number.');
  }
  if (has('email') && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(input.email.trim())) {
    errors.push('Email address looks invalid.');
  }
  return errors;
}

// ---------- HTTP plumbing ----------
function sendJson(res, status, obj) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(obj));
}

async function readJson(req) {
  let raw = '';
  for await (const chunk of req) {
    raw += chunk;
    if (raw.length > 1e6) throw Object.assign(new Error('Body too large'), { status: 413 });
  }
  if (!raw) return {};
  try {
    return JSON.parse(raw);
  } catch {
    throw Object.assign(new Error('Invalid JSON body'), { status: 400 });
  }
}

function friendlyError(err, method) {
  // Translate the most common Wix errors into something a dashboard user can act on.
  const code = err.details?.details?.applicationError?.code || err.details?.code;
  if (err.status === 401 || err.status === 403)
    return 'Wix rejected the API key. Check the key, the site ID, and that the key has the "Contacts & Members" permission.';
  if (err.status === 404) return 'Contact not found — it may have been deleted.';
  if (code === 'REVISION_MISMATCH' || /revision/i.test(err.message) || (err.status === 409 && method === 'PATCH' && !/duplicate|exist/i.test(err.message)))
    return 'This contact was changed somewhere else. Reload and try again.';
  if (code === 'DUPLICATE_CONTACT_EXISTS' || /duplicate|already exist/i.test(err.message) || err.status === 409)
    return 'A contact with this email or phone already exists.';
  return err.message || 'Unexpected error';
}

const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml' };

function serveStatic(req, res) {
  const urlPath = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  const rel = urlPath === '/' ? 'index.html' : urlPath.replace(/^\/+/, '');
  const file = path.join(__dirname, 'public', rel);
  if (!file.startsWith(path.join(__dirname, 'public'))) return sendJson(res, 403, { error: 'Forbidden' });
  fs.readFile(file, (err, buf) => {
    if (err) return sendJson(res, 404, { error: 'Not found' });
    res.writeHead(200, { 'Content-Type': (MIME[path.extname(file)] || 'application/octet-stream') + '; charset=utf-8' });
    res.end(buf);
  });
}

async function handleApi(req, res) {
  const url = new URL(req.url, 'http://x');
  const m = url.pathname.match(/^\/api\/contacts(?:\/([^/]+))?$/);
  if (!m) return sendJson(res, 404, { error: 'Unknown endpoint' });
  const id = m[1];

  try {
    // GET /api/contacts?limit=&offset=
    if (req.method === 'GET' && !id) {
      const limit = Math.min(Math.max(parseInt(url.searchParams.get('limit') || '50', 10), 1), 1000);
      const offset = Math.max(parseInt(url.searchParams.get('offset') || '0', 10), 0);
      const data = await contactsApi.query({ limit, offset });
      return sendJson(res, 200, {
        contacts: (data.contacts || []).map(fromWixContact),
        paging: data.pagingMetadata || { count: 0, offset, total: 0 },
      });
    }
    // GET /api/contacts/:id
    if (req.method === 'GET' && id) {
      const data = await contactsApi.get(id);
      return sendJson(res, 200, { contact: fromWixContact(data.contact) });
    }
    // POST /api/contacts
    if (req.method === 'POST' && !id) {
      const body = await readJson(req);
      const errors = validate(body);
      if (errors.length) return sendJson(res, 400, { error: errors.join(' ') });
      const data = await contactsApi.create(toWixInfo(body));
      return sendJson(res, 201, { contact: fromWixContact(data.contact) });
    }
    // PATCH /api/contacts/:id   (body must include the revision the user edited)
    if (req.method === 'PATCH' && id) {
      const body = await readJson(req);
      const errors = validate(body);
      if (errors.length) return sendJson(res, 400, { error: errors.join(' ') });
      if (!Number.isInteger(body.revision)) return sendJson(res, 400, { error: 'revision is required' });
      const data = await contactsApi.update(id, toWixInfo(body), body.revision);
      return sendJson(res, 200, { contact: fromWixContact(data.contact) });
    }
    // DELETE /api/contacts/:id
    if (req.method === 'DELETE' && id) {
      await contactsApi.remove(id);
      return sendJson(res, 200, { deleted: id });
    }
    return sendJson(res, 405, { error: 'Method not allowed' });
  } catch (err) {
    const status = err.status && err.status >= 400 && err.status < 600 ? err.status : 500;
    console.error(`[wix] ${req.method} ${url.pathname} -> ${status}`, JSON.stringify(err.details || err.message));
    return sendJson(res, status, { error: friendlyError(err, req.method), wix: err.details });
  }
}

const server = http.createServer((req, res) => {
  if (req.url.startsWith('/api/')) return handleApi(req, res);
  return serveStatic(req, res);
});

if (require.main === module) {
  server.listen(PORT, () => {
    console.log(`Wix Contacts Dashboard running at http://localhost:${PORT}`);
    console.log(`Site: ${WIX_SITE_ID}  ·  API: ${WIX_API_BASE}`);
  });
}

module.exports = { server, toWixInfo, fromWixContact, validate };

// ---------- tiny .env loader (keeps the project dependency-free) ----------
function loadDotEnv(file) {
  if (!fs.existsSync(file)) return;
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/i);
    if (!m || line.trim().startsWith('#')) continue;
    const val = m[2].replace(/^['"]|['"]$/g, '');
    if (process.env[m[1]] === undefined) process.env[m[1]] = val;
  }
}
