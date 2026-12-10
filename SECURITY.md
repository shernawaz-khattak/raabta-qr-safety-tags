# Reporting a security issue

Please report security concerns privately to the repository owner. If GitHub offers **Report a vulnerability** under the repository’s Security tab, use that form. Otherwise open an issue asking the maintainer for a private contact channel and wait for a reply before sharing sensitive details.

Use fictional accounts and tags in a local checkout for demonstrations. Share the affected feature, the version or commit, and the impact. Keep live tag links, session cookies, report references, names, phone numbers and coordinates out of public issues.

## Application controls

Production requires PostgreSQL and a configured session secret. An empty production database receives a coordinator account. The sample guardian and coordinator credentials in the README belong to local file-mode development. Set a unique initial coordinator password of at least 16 characters when provisioning a new database. Changing that environment variable after provisioning does not rotate an existing password.

The server keeps session token hashes and expiration times. Reports have separate per-tag and per-client rate limits. Hosted rate limits use short-lived keyed hashes for bucket identifiers. Guardians can read the cases for profiles they own. Coordinators can see cases across profiles, and coordinator-only notes are filtered from guardian responses.
