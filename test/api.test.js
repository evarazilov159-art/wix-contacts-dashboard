// Run with:  npm test   (Node 18+ built-in test runner, no dependencies)
// Spins up the mock Wix API, starts the dashboard server pointed at it, and
// exercises the full create → list → edit → conflict → delete flow.
const test = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');

const API_KEY = 'test-api-key';
const SITE_ID = 'test-site-id';

let mock, base, app;

test.before(async () => {
  const { createMockWix } = require('./mock-wix');
  mock = createMockWix({ apiKey: API_KEY, siteId: SITE_ID });
  mock.server.listen(0);
  await once(mock.server, 'listening');

  process.env.WIX_API_KEY = API_KEY;
  process.env.WIX_SITE_ID = SITE_ID;
  process.env.WIX_API_BASE = `http://127.0.0.1:${mock.server.address().port}`;
  app = require('../server').server;
  app.listen(0);
  await once(app, 'listening');
  base = `http://127.0.0.1:${app.address().port}`;
});

test.after(() => { app.close(); mock.server.close(); });

const call = async (method, path, body) => {
  const r = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) });
  return { status: r.status, body: await r.json() };
};

test('serves the dashboard page', async () => {
  const r = await fetch(base + '/');
  assert.equal(r.status, 200);
  assert.match(await r.text(), /Contacts Manager/);
});

test('create sends API-key headers and Wix ContactInfo shape', async () => {
  const r = await call('POST', '/api/contacts', { firstName: 'Yotam', lastName: 'Levi', email: 'yotam@example.com', phone: '+972501234567', company: 'Acme' });
  assert.equal(r.status, 201);
  assert.equal(r.body.contact.email, 'yotam@example.com');
  const req = mock.log.at(-1);
  assert.equal(req.headers.authorization, API_KEY);
  assert.equal(req.headers['wix-site-id'], SITE_ID);
  assert.equal(req.url, '/contacts/v4/contacts');
  assert.deepEqual(req.body.info.emails.items[0], { tag: 'MAIN', email: 'yotam@example.com', primary: true });
  assert.equal(req.body.allowDuplicates, false);
});

test('list returns contacts with paging', async () => {
  await call('POST', '/api/contacts', { firstName: 'Dana', email: 'dana@example.com' });
  const r = await call('GET', '/api/contacts?limit=1&offset=0');
  assert.equal(r.status, 200);
  assert.equal(r.body.contacts.length, 1);
  assert.equal(r.body.paging.total, 2);
  assert.equal(r.body.contacts[0].firstName, 'Dana'); // newest first
});

test('validation rejects empty contact before calling Wix', async () => {
  const before = mock.log.length;
  const r = await call('POST', '/api/contacts', { company: 'Only company' });
  assert.equal(r.status, 400);
  assert.equal(mock.log.length, before);
});

test('duplicate email surfaces a friendly error', async () => {
  const r = await call('POST', '/api/contacts', { firstName: 'Again', email: 'yotam@example.com' });
  assert.equal(r.status, 409);
  assert.match(r.body.error, /already exists/);
});

test('edit uses revision; stale revision is rejected', async () => {
  const list = await call('GET', '/api/contacts');
  const yotam = list.body.contacts.find((c) => c.email === 'yotam@example.com');
  const ok = await call('PATCH', `/api/contacts/${yotam.id}`, { ...yotam, jobTitle: 'CTO' });
  assert.equal(ok.status, 200);
  assert.equal(ok.body.contact.jobTitle, 'CTO');
  assert.equal(ok.body.contact.revision, yotam.revision + 1);

  const stale = await call('PATCH', `/api/contacts/${yotam.id}`, { ...yotam, jobTitle: 'CEO' }); // old revision
  assert.equal(stale.status, 409);
  assert.match(stale.body.error, /changed somewhere else/);
});

test('delete removes the contact', async () => {
  const list = await call('GET', '/api/contacts');
  const dana = list.body.contacts.find((c) => c.firstName === 'Dana');
  const del = await call('DELETE', `/api/contacts/${dana.id}`);
  assert.equal(del.status, 200);
  const after = await call('GET', `/api/contacts/${dana.id}`);
  assert.equal(after.status, 404);
});
