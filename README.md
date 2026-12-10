# Raabta QR Safety Tags

Raabta helps a finder tell a guardian where to meet someone in their care. A printed QR tag opens an English or Urdu form on the finder’s phone. The finder can read an assistance note and send a nearby landmark without an account. The guardian’s contact details stay in the signed-in workspaces.

[Open Raabta](https://raabta-qr.vercel.app/) · [Try the fictional tag](https://raabta-qr.vercel.app/#finder-preview)

![Child wearing a QR tag on a backpack beside a phone scanning a code](docs/images/raabta-qr-safety-tag.png)

## About the project

| Who uses it | What they can do |
| --- | --- |
| Guardian | Create a tag, print or download the card, edit its public note, and replace a lost tag. View incoming reports and use a map or WhatsApp callback link when the finder shares those details. |
| Finder | Scan a tag, send a landmark or opt in to sharing a location, and optionally leave a message or callback number. A real report receives a case reference. |
| Coordinator | Search reported cases, record contact attempts, update guardians, and mark cases resolved. |

For immediate danger, contact local emergency services directly.

### Built with

The [browser interface](assets/raabta.js) uses HTML, [CSS](assets/raabta.css), and JavaScript. The [Node.js server](server.js) uses `qrcode` to generate tags and `pg` to access PostgreSQL. The hosted app runs on Vercel with a Neon database.

## Getting started

Install Node.js 20 or later with npm. For a local demo, use development mode and leave `DATABASE_URL` unset. Use the following commands to start the app.

```sh
git clone https://github.com/shernawaz-khattak/raabta-qr-safety-tags.git
cd raabta-qr-safety-tags
npm ci
npm start
```

Open [the local app](http://localhost:3000). On first startup in file mode, the server creates `data.json` with fictional profiles. Use these seeded accounts to explore the two workspaces locally.

| Local workspace | Email | Demo password |
| --- | --- | --- |
| Guardian | `sara@raabta.demo` | `SaraDemo2026!` |
| Coordinator | `coordinator@raabta.demo` | `RaabtaCoord2026!` |

## Usage

**Tell a guardian where to meet.** Open the [fictional tag preview](https://raabta-qr.vercel.app/#finder-preview) or the [local preview](http://localhost:3000/#finder-preview). Read the assistance note, enter `Museum information desk` under **Nearby landmark**, and select **Try a sample report**. The preview displays **Sample report complete** with reference `SAMPLE-001`. This example stays in your browser. Submitting a real tag report makes it available in the guardian and coordinator workspaces.

## Deployment

Import the repository into Vercel, connect Neon PostgreSQL, and configure the production variables in the [environment template](.env.example).

| Variable | Purpose |
| --- | --- |
| `DATABASE_URL` | Pooled PostgreSQL connection string |
| `SESSION_SECRET` | Random secret for deriving short-lived rate-limit keys |
| `RAABTA_COORDINATOR_PASSWORD` | Unique initial coordinator password of at least 16 characters for a fresh database |

The [Vercel configuration](vercel.json) uses the [build script](build.js) to copy static assets into `public/` and forwards API requests to the [serverless handler](api/handler.js). On first use the server initializes the [application state table](migrations/001_raabta_state.sql). A successful `GET /api/health` returns `{"ok":true}` after reading application state.

Registration is open to the first 50 guardian accounts at no charge. It closes once those places are claimed. Billing is planned for a future release.

## Privacy and verification

The [bilingual privacy notice](https://raabta-qr.vercel.app/privacy.html) explains what a finder shares. Resolved cases, including submitted locations, remain in the database. Profiles and cases share one locked state row. [Indexed tables](migrations/002_sessions_and_limits.sql) hold session hashes and rate-limit counters. Sessions expire after seven days, and signing out revokes the session on the server. Users upgrading from the original cookie format need to sign in once again.

Run `npm test` for the API tests and `npm run build` to generate the static site. The [GitHub Actions workflow](.github/workflows/checks.yml) also exercises two API workers against a shared disposable PostgreSQL database using fictional data. See [SECURITY.md](SECURITY.md) to report a security issue.

## Acknowledgments

README structure adapted from [Best-README-Template](https://github.com/othneildrew/Best-README-Template).
