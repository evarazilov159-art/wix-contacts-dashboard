// A small in-memory imitation of the Wix Contacts v4 REST API, used only by the
// test suite. It checks the same things Wix does for this flow: API-key headers,
// required `revision` on update, and duplicate emails.
const http = require('node:http');
const crypto = require('node:crypto');

function createMockWix({ apiKey, siteId }) {
  const contacts = new Map();
  const log = [];

  const send = (res, status, body) => {
    res.writeHead(status, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(body));
  };
  const emailOf = (info) => (info?.emails?.items || []).map((e) => e.email.toLowerCase());

  const server = http.createServer(async (req, res) => {
    let raw = '';
    for await (const c of req) raw += c;
    const body = raw ? JSON.parse(raw) : {};
    log.push({ method: req.method, url: req.url, headers: req.headers, body });

    if (req.headers.authorization !== apiKey) return send(res, 401, { message: 'UNAUTHENTICATED' });
    if (req.headers['wix-site-id'] !== siteId) return send(res, 403, { message: 'PERMISSION_DENIED' });

    const url = new URL(req.url, 'http://x');
    const m = url.pathname.match(/^\/contacts\/v4\/contacts(?:\/([^/]+))?$/);

    if (req.method === 'POST' && url.pathname === '/contacts/v4/contacts/query') {
      const { limit = 50, offset = 0 } = body.query?.paging || {};
      const all = [...contacts.values()].sort((a, b) => b.createdDate.localeCompare(a.createdDate));
      return send(res, 200, {
        contacts: all.slice(offset, offset + limit),
        pagingMetadata: { count: Math.min(limit, Math.max(0, all.length - offset)), offset, total: all.length },
      });
    }
    if (!m) return send(res, 404, { message: 'Not found' });
    const id = m[1];

    if (req.method === 'POST' && !id) {
      const dup = emailOf(body.info).find((e) => [...contacts.values()].some((c) => emailOf(c.info).includes(e)));
      if (dup && !body.allowDuplicates)
        return send(res, 409, { message: 'Contact with this email already exists', details: { applicationError: { code: 'DUPLICATE_CONTACT_EXISTS' } } });
      const now = new Date(Date.now() + contacts.size).toISOString();
      const c = { id: crypto.randomUUID(), revision: 1, createdDate: now, updatedDate: now, info: body.info };
      contacts.set(c.id, c);
      return send(res, 200, { contact: c });
    }
    const c = contacts.get(id);
    if (!c) return send(res, 404, { message: 'Contact not found' });
    if (req.method === 'GET') return send(res, 200, { contact: c });
    if (req.method === 'PATCH') {
      if (body.revision !== c.revision)
        return send(res, 409, { message: 'revision mismatch', details: { applicationError: { code: 'REVISION_MISMATCH' } } });
      c.info = { ...c.info, ...body.info };
      c.revision += 1;
      c.updatedDate = new Date().toISOString();
      return send(res, 200, { contact: c });
    }
    if (req.method === 'DELETE') {
      contacts.delete(id);
      return send(res, 200, {});
    }
    return send(res, 405, { message: 'Method not allowed' });
  });
  return { server, contacts, log };
}

module.exports = { createMockWix };

// `node test/mock-wix.js` runs it standalone (for UI demos without a real site).
if (require.main === module) {
  const { server } = createMockWix({ apiKey: process.env.WIX_API_KEY || 'demo-key', siteId: process.env.WIX_SITE_ID || 'demo-site' });
  server.listen(4010, () => console.log('Mock Wix API on http://localhost:4010'));
}
