# Wix Contacts Dashboard (API Key example)

A small, working example of a dashboard that **lists, adds, edits and deletes Wix contacts**, using **API Key authentication** and the [Wix Contacts v4 REST API](https://dev.wix.com/docs/api-reference/crm/members-contacts/contacts/contacts/contact-v4/introduction).

It was written as the answer to this support ticket:

> *"I'm building a service to manage my website's Wix contacts. I need a dashboard page where I can add, edit, and delete contacts and manage their details… a basic code example showing the correct approach… with the API Key authentication method."*

- **No dependencies:** Node.js 18+ and nothing to `npm install`.
- **About 300 lines** of plain JavaScript you can read in 10 minutes and lift into your own stack (Express, Next.js, etc.).
- **Tested:** 7 automated tests run the full flow against a mock of the Wix API, and the dashboard was verified live against a real Wix site.
- **Try it in 2 minutes, nothing to install:** open it in GitHub Codespaces (button below, steps in [section 2](#or-run-it-in-your-browser-with-github-codespaces)).

[![Open in GitHub Codespaces](https://github.com/codespaces/badge.svg)](https://codespaces.new/evarazilov159-art/wix-contacts-dashboard?quickstart=1)


![Dashboard](docs/screenshots/3-list.png)

---

## 1. The recommended structure

```
 Browser (dashboard UI)  ──►  Your backend (server.js)  ──►  Wix REST API
   public/index.html            holds the API key             www.wixapis.com
   public/app.js                /api/contacts/*               /contacts/v4/contacts/*
```

**Why have a backend at all?** A Wix API key is an **account-level admin credential**. Anyone who has it can do whatever its permissions allow, on every site in the account. If you call Wix straight from browser JavaScript, the key ends up in the page source. So the rule is:

> 🔐 The browser only talks to **your** server. Only your server talks to Wix.

The backend is also the right place for validation, a friendly mapping of Wix's data model, and logging.

---

## 2. Setup (5 minutes)

### a. Create an API key
1. Go to the **[API Keys Manager](https://manage.wix.com/account/api-keys)**. You must be the account owner or a co-owner.
2. **Generate API Key**, give it a name, and under **Permissions** enable **Contacts & Members**. Give it only the permissions it needs.
3. Copy the key. It's shown only once.

Docs: [Generate an API Key](https://dev.wix.com/docs/api-reference/articles/authentication/api-keys/generate-an-api-key)

### b. Find your Site ID
Open the site's dashboard. The Site ID is the GUID after `/dashboard/` in the URL:
`https://manage.wix.com/dashboard/`**`1a2b3c4d-....`**`/home`

### c. Configure and run
```bash
git clone <this repo>
cd wix-contacts-dashboard
cp .env.example .env        # then paste WIX_API_KEY and WIX_SITE_ID into .env
npm start                   # → http://localhost:3000
```
`.env` is in `.gitignore`, so the key never reaches GitHub.

### Or: run it in your browser with GitHub Codespaces
No Node.js or Git on your machine? Codespaces gives you a ready environment in the browser (Node is preinstalled).

1. Click **[Open in GitHub Codespaces](https://codespaces.new/evarazilov159-art/wix-contacts-dashboard?quickstart=1)**, or on this repo: **Code → Codespaces → Create codespace on main**.
2. In the terminal at the bottom, run:
   ```bash
   cp .env.example .env
   ```
   Open `.env` from the file list, paste your `WIX_API_KEY` and `WIX_SITE_ID`, and save (Cmd/Ctrl+S).
   *Tip: if pasting into the terminal is blocked, paste in the editor instead, or allow clipboard access for the site in your browser.*
3. Run:
   ```bash
   npm start
   ```
4. Click **Open in Browser** when prompted, or open the **Ports** tab → port **3000** → the globe icon. The header should read **"Connected to Wix (API key)"**.

`.env` stays inside your codespace and is git-ignored, so don't commit it. Stop the codespace when you're done (**github.com/codespaces → ⋯ → Stop**).

### d. Run the tests (no Wix account needed)
```bash
npm test
```

---

## 3. How the API-key calls work

Every **site-level** call needs exactly two auth headers ([docs](https://dev.wix.com/docs/api-reference/articles/authentication/api-keys/make-api-calls-with-an-api-key)):

```http
Authorization: <API_KEY>        ← the raw key, no "Bearer " prefix
wix-site-id:   <SITE_ID>        ← which site's contacts you're working with
```
(Account-level APIs use `wix-account-id` instead. Send one or the other, never both.)

All of this lives in one function in `server.js`:

```js
async function wix(method, apiPath, body) {
  const res = await fetch(`https://www.wixapis.com${apiPath}`, {
    method,
    headers: {
      Authorization: process.env.WIX_API_KEY,
      'wix-site-id': process.env.WIX_SITE_ID,
      'Content-Type': 'application/json',
    },
    body: body && JSON.stringify(body),
  });
  ...
}
```

### Endpoints used

| Dashboard action | Our endpoint | Wix endpoint | Docs |
|---|---|---|---|
| List (paged, newest first) | `GET /api/contacts?limit&offset` | `POST /contacts/v4/contacts/query` | [Query Contacts](https://dev.wix.com/docs/api-reference/crm/members-contacts/contacts/contacts/contact-v4/query-contacts) |
| Open for edit | `GET /api/contacts/:id` | `GET /contacts/v4/contacts/{id}` | [Get Contact](https://dev.wix.com/docs/api-reference/crm/members-contacts/contacts/contacts/contact-v4/get-contact) |
| Add | `POST /api/contacts` | `POST /contacts/v4/contacts` | [Create Contact](https://dev.wix.com/docs/api-reference/crm/members-contacts/contacts/contacts/contact-v4/create-contact) |
| Edit | `PATCH /api/contacts/:id` | `PATCH /contacts/v4/contacts/{id}` | [Update Contact](https://dev.wix.com/docs/api-reference/crm/members-contacts/contacts/contacts/contact-v4/update-contact) |
| Delete | `DELETE /api/contacts/:id` | `DELETE /contacts/v4/contacts/{id}` | [Delete Contact](https://dev.wix.com/docs/api-reference/crm/members-contacts/contacts/contacts/contact-v4/delete-contact) |

---

## 4. Things that usually trip people up (and how this example handles them)

| Gotcha | What happens | How the example handles it |
|---|---|---|
| **`revision` is required on update** | Wix uses optimistic locking. If someone else edited the contact after you loaded it, your update is rejected. | Clicking **Edit** re-fetches the contact for its current `revision` and sends it back. A conflict shows *"This contact was changed somewhere else. Reload and try again."* |
| **Emails and phones are lists** (`info.emails.items[]`) | Sending the `emails` wrapper **replaces** the whole list. | The UI edits one primary email and phone, and the backend always sends the full intended list. |
| **Duplicates are rejected by default** | Creating a contact whose email or phone already exists fails. | `allowDuplicates: false` is sent explicitly, and the error comes back as *"A contact with this email or phone already exists."* |
| **At least one identifier is required** | A contact needs a name, email or phone. | Checked in the browser *and* on the server, before calling Wix. |
| **Site members** | A member's primary email can't be changed via Contacts. It's owned by the [Members API](https://dev.wix.com/docs/api-reference/crm/members-contacts/members/member-management/members/introduction). | Members get a *Member* badge in the list so the user knows why. |
| **401 / 403** | Wrong key, wrong site ID, or the key lacks the Contacts permission. | Shown as one clear message naming all three likely causes. |
| **Rate limits** | About 200 requests/min per site. | Listing is paged (25 per page) and search filters the loaded page, so typing doesn't call Wix. |

---

## 5. Prefer the JavaScript SDK? Same thing, fewer lines

If you'd rather not hand-write REST calls, the official SDK has an API-key strategy ([ApiKeyStrategy docs](https://dev.wix.com/docs/sdk/core-modules/sdk/api-key-strategy)):

```bash
npm install @wix/sdk @wix/crm
```
```js
import { createClient, ApiKeyStrategy } from '@wix/sdk';
import { contacts } from '@wix/crm';

const wix = createClient({
  auth: ApiKeyStrategy({ apiKey: process.env.WIX_API_KEY, siteId: process.env.WIX_SITE_ID }),
  modules: { contacts },
});

const { items } = await wix.contacts.queryContacts().limit(25).find();
await wix.contacts.createContact({ name: { first: 'Yotam' }, emails: { items: [{ email: 'y@example.com' }] } });
```
The same rule applies: **backend only**. REST is used in this repo so every header and payload is visible.

> ℹ️ Wix also documents a newer **Contacts v5** API (upsert, trash bin and restore, tags). This example uses v4 because it's the long-standing, widely documented version. Check the [v5 docs](https://dev.wix.com/docs/api-reference/crm/members-contacts/contacts/contacts-v5/introduction) if you need those features.

---

## 6. When *not* to use an API key

API keys are right for **your own** sites and internal tools, like this one. If you later want to sell this dashboard to other Wix users on the **App Market**, API keys aren't allowed for third-party apps. Use [OAuth](https://dev.wix.com/docs/build-apps/develop-your-app/access/authentication/use-oauth) and a [dashboard page extension](https://dev.wix.com/docs/build-apps/develop-your-app/extensions/dashboard-extensions/dashboard-pages/about-dashboard-page-extensions) instead, so the dashboard runs *inside* the Wix dashboard.

---

## Project layout
```
server.js            backend: config, Wix client, /api routes, static files
public/index.html    dashboard markup
public/app.js        dashboard logic (fetches /api/*)
public/styles.css    Wix-dashboard-like styling
test/mock-wix.js     in-memory mock of the Contacts v4 API (used by tests)
test/api.test.js     end-to-end tests: create, list, validate, duplicate, revision conflict, delete
docs/screenshots/    screenshots of the working dashboard
```
