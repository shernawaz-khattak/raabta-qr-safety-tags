# Raabta QR Safety Tags

Raabta QR helps a finder reach the guardian of someone who needs assistance. A guardian prints a QR tag for a bag or wallet. Scanning it opens an English or Urdu report form in the phone’s browser. The guardian chooses the assistance note a finder can read. Contact details stay in the guardian and coordinator workspaces.

[Open Raabta QR](https://raabta-qr.vercel.app/) · [Try a fictional tag](https://raabta-qr.vercel.app/#finder-preview)

## How it works

| Person | What they can do |
| --- | --- |
| Guardian | Create a tag, download or print the card, edit its public note, and replace a lost tag. Open a recent update to see the finder’s message, map link, and WhatsApp callback link when available. |
| Finder | Scan a tag without signing in, enter a landmark or choose to share a location, and receive a case reference after sending the report. |
| Coordinator | Search the case queue, record contact attempts, update the guardian, and mark a case resolved. |

The finder preview uses fictional details and keeps sample reports in the browser. For immediate danger, contact local emergency services directly.

## Project guide

| If you want to change… | Start here |
| --- | --- |
| The bilingual finder form, guardian dashboard or coordinator queue | [Browser interface](assets/raabta.js) and [styles](assets/raabta.css) |
| How the app issues tags, accepts reports or checks workspace access | [Node.js server](server.js) |
| How production data is stored | [PostgreSQL schema](migrations/001_raabta_state.sql) |
| How Vercel serves the interface and forwards API calls | [Static build](build.js), [routing configuration](vercel.json) and [API entry point](api/handler.js) |

## Run locally

Install Node.js 20 or later, then run these commands from the project directory.

```sh
npm ci
npm start
```

Open [localhost:3000](http://localhost:3000). With `DATABASE_URL` unset, the first development start creates `data.json` with fictional profiles. Use the accounts below to explore the guardian and coordinator workspaces. To try the finder experience on the same machine, open the [local fictional tag](http://localhost:3000/#finder-preview).

| Workspace | Email | Local password |
| --- | --- | --- |
| Guardian | `sara@raabta.demo` | `SaraDemo2026!` |
| Coordinator | `coordinator@raabta.demo` | `RaabtaCoord2026!` |

## Deploy on Vercel

Import the repository into Vercel, connect a Neon PostgreSQL database, and configure the following production environment variables before deploying.

| Variable | Purpose |
| --- | --- |
| `DATABASE_URL` | Pooled PostgreSQL connection string. |
| `SESSION_SECRET` | Random secret used to sign session cookies. |
| `RAABTA_COORDINATOR_PASSWORD` | Initial password for the coordinator account created on a fresh database. |

Vercel runs `node build.js` to publish the interface and routes API requests to the Node.js handler. Production stores accounts, tags, and reports in PostgreSQL. The server initializes the `raabta_state` table on first use. A successful `GET /api/health` returns `{"ok":true}` after reading application state.

The first 50 guardian accounts receive free access. Registration closes once those places are claimed. Billing is reserved for a future release.
