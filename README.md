# Raabta QR Safety Tags

Raabta QR helps a finder let a guardian know where someone in their care has been found. Scanning a printed tag opens an English or Urdu form in the finder’s phone browser. The finder can read the guardian’s assistance note and send a nearby landmark without signing in. The guardian’s contact details stay in the guardian and coordinator workspaces.

[Open the live app](https://raabta-qr.vercel.app/) · [Try a fictional tag](https://raabta-qr.vercel.app/#finder-preview)

[About the project](#about-the-project) · [Getting started](#getting-started) · [Usage](#usage) · [Deployment](#deployment)

## About the project

| Role | Main features |
| --- | --- |
| Guardian | Create a tag for a bag or wallet, download or print the card, edit the public assistance note, and replace a lost tag. View incoming reports with a map or WhatsApp callback link when the finder shares those details. |
| Finder | Scan the tag, enter a landmark or choose to share a location, and optionally add a message or callback number. A submitted report returns a case reference. |
| Coordinator | Search the case queue, record contact attempts, send updates to the guardian, and mark a case resolved. |

For immediate danger, contact local emergency services directly.

### Built with

- **HTML, CSS and JavaScript** power the [browser interface](assets/raabta.js) and its [styles](assets/raabta.css).
- **Node.js** serves the [application and API](server.js). The `qrcode` package generates scannable tags.
- **PostgreSQL** stores production data through the `pg` client and the [application schema](migrations/001_raabta_state.sql). The hosted app uses Vercel and Neon.

## Getting started

### Prerequisites

Install Node.js 20 or later with npm. For the local demo, use development mode and leave `DATABASE_URL` unset. On first startup, the server creates `data.json` with fictional profiles.

### Installation

```sh
git clone https://github.com/shernawaz-khattak/raabta-qr-safety-tags.git
cd raabta-qr-safety-tags
npm ci
npm start
```

Open [Raabta QR on localhost](http://localhost:3000). To explore a signed-in workspace, use one of the seeded development accounts.

| Local workspace | Email | Demo password |
| --- | --- | --- |
| Guardian | `sara@raabta.demo` | `SaraDemo2026!` |
| Coordinator | `coordinator@raabta.demo` | `RaabtaCoord2026!` |

## Usage

**Try reporting a meeting point.** Imagine you find someone near the information desk at a library and want to tell their guardian where to meet.

1. Open the [fictional tag preview](https://raabta-qr.vercel.app/#finder-preview) or its [local equivalent](http://localhost:3000/#finder-preview).
2. Read the assistance note. Under **Nearby landmark**, enter `Library information desk`. You can leave the location and callback number blank.
3. Select **Try a sample report**. The preview displays **Sample report complete** with reference `SAMPLE-001`.

The sample stays in the browser. With a real tag, the guardian and coordinator receive the report in their workspaces, and the finder gets a case reference for follow-up.

## Deployment

Import the repository into Vercel, connect a Neon PostgreSQL database, and set these production environment variables before deploying.

| Variable | Purpose |
| --- | --- |
| `DATABASE_URL` | Pooled PostgreSQL connection string |
| `SESSION_SECRET` | Random secret used to derive short-lived rate-limit keys |
| `RAABTA_COORDINATOR_PASSWORD` | Unique initial coordinator password of at least 16 characters for a fresh database |

The [Vercel configuration](vercel.json) runs [`node build.js`](build.js) to copy the interface into `public/` and routes API requests through the [serverless handler](api/handler.js). The server initializes the `raabta_state` table on first use. A successful `GET /api/health` returns `{"ok":true}` after reading application state.

The first 50 guardian accounts receive free access. Registration closes when those places are claimed. Billing is planned for a future release.

## Privacy and verification

Finders can read the [English and Urdu privacy notice](https://raabta-qr.vercel.app/privacy.html) before submitting a report. Resolved cases, including any submitted location, stay in the database. Upgrading from the original cookie format requires one new sign-in. New sessions expire after seven days and signing out revokes the session on the server.

```mermaid
flowchart LR
  Finder[Finder with QR tag] --> API[Vercel Node API]
  Guardian[Guardian workspace] --> API
  Coordinator[Coordinator workspace] --> API
  API --> DB[(Neon PostgreSQL)]
```

Profiles and cases share one locked state row. [Session hashes and rate-limit counters](migrations/002_sessions_and_limits.sql) use separate indexed tables. See the [environment template](.env.example) and [security reporting instructions](SECURITY.md).

Run `npm test` for the API checks and `npm run build` for the static site. GitHub Actions also runs the checks with two API workers sharing disposable PostgreSQL. Tests use fictional accounts and reports.

## Acknowledgments

README structure adapted from [Best-README-Template](https://github.com/othneildrew/Best-README-Template).
