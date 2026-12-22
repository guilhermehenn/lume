# Security policy

Lume stores personal financial data. We take security seriously, and responsible reports are
very welcome.

## Versions that receive security fixes

| Version | Receives fixes |
|---|---|
| 1.5.x | ✅ |
| 1.0.x | ❌ (update to 1.5) |
| 0.x | ❌ (update to 1.5) |

## How to report a vulnerability

**Do not open a public issue.** Use GitHub's private reporting:

1. Go to [Security → Report a vulnerability](https://github.com/guilhermehenn/lume/security/advisories/new).
2. Describe the problem, the steps to reproduce it, the Lume version, the operating system and the
   impact you expect.
3. If you have a proof of concept, attach it. Use only test data, never real data.

### What to expect

| Stage | Target time |
|---|---|
| Acknowledgement of receipt | up to 7 days |
| Initial assessment (confirmed or not, severity) | up to 14 days |
| Fix or fix plan for serious flaws | up to 30 days |

Lume is maintained by volunteers; the times above are goals, not guarantees. You will get news
on the progress and, if you want, credit in the security advisory and in `CHANGELOG.md` when the
fix is released.

Please do not disclose the flaw before the fix (or before 90 days from the report, whichever
comes first), and do not access, change or delete other people's data.

## Scope

**In scope:**

- the local server: authentication, sessions, rate limiting, protection against other sites
  (Host, Origin, the `X-App-Request` header, CSP);
- the integrity of the vaults: writes, validation, migrations, backups and restore;
- the encryption of the vault key, the recovery code and the e-mail app password;
- sending e-mail and the back end's internet access (fixed list of addresses);
- the setup and startup scripts.

**Out of scope (known limits):**

- Anyone who already has access to the user's account on the computer. The vault file **is not
  encrypted**, by design; see [docs/seguranca.md](docs/seguranca.md) (in Portuguese).
- Attacks that require physical access to the computer or an already compromised operating system.
- Vulnerabilities in dependencies with no exploitation path in Lume. Even so, let us know: we
  update the dependency.
- Exposing Lume on the network on purpose (for example, behind a reverse proxy). The server was
  built to listen only on `127.0.0.1`.

## Good practices for Lume users

- Use a strong password for each vault and keep the recovery code somewhere off the computer.
- Protect the computer account with a password and turn on disk encryption (BitLocker on Windows,
  FileVault on macOS).
- Keep the backups in a safe place: they hold the same data as the vault.
- Keep Lume up to date.

The full threat model is in [docs/seguranca.md](docs/seguranca.md) (in Portuguese).
