<div align="center">

<img src="docs/img/icone.svg" alt="" width="72" height="72">

# Lume

**Your finances, clearly.**

Open-source personal finance app that runs **on your own computer**.
The interface opens in the browser, and your data stays in files you own, with no cloud and no online account.

[![Version](https://img.shields.io/github/v/release/guilhermehenn/lume?label=version&color=0A84FF)](https://github.com/guilhermehenn/lume/releases/latest)
[![License: AGPL-3.0](https://img.shields.io/badge/license-AGPL--3.0-blue)](LICENSE)
[![Windows | macOS | Linux](https://img.shields.io/badge/Windows%2010%2F11%20%7C%20macOS%2012%2B%20%7C%20Linux-supported-lightgrey)](#installation)
[![CI](https://github.com/guilhermehenn/lume/actions/workflows/ci.yml/badge.svg)](https://github.com/guilhermehenn/lume/actions/workflows/ci.yml)

**English** · [Português](README.pt-BR.md)

[Website](https://uselume.app.br) · [Installation](#installation) · [Features](#features) · [Documentation](docs/README.md) · [Contributing](CONTRIBUTING.md) · [Security](SECURITY.md)

<img src="docs/img/inicio.png" alt="Lume home screen: upcoming bills, month summary, bank balances and exchange rates" width="900">

</div>

> Lume is built for Brazil: Brazilian banks, income tax reports and BRL. The interface is available
> in Portuguese, English and Spanish. The screenshots show the Portuguese interface, and the
> technical documentation in [`docs/`](docs/README.md) is in Portuguese.

---

## Contents

- [Why Lume](#why-lume)
- [Features](#features)
- [Screenshots](#screenshots)
- [Installation](#installation)
- [First use](#first-use)
- [Your data and backups](#your-data-and-backups)
- [Privacy and security](#privacy-and-security)
- [Development](#development)
- [Documentation](#documentation)
- [Roadmap](#roadmap)
- [Contributing](#contributing)
- [License](#license)
- [Acknowledgements](#acknowledgements)

## Why Lume

- **Your data, on your computer.** Each "vault" is a SQLite file in a folder you own. There is no
  Lume server, no online account and no ads.
- **Made for Brazil.** It comes with the main Brazilian banks already set up, investments with the
  Group and Code of the "Bens e Direitos" income tax form, and an Excel package for your accountant.
- **Does not lose data.** It makes one verified backup a day and another before any operation that
  replaces everything (restore, erase, update). Deleting a transaction, a bank or a category can be
  undone right away.
- **Clean and fast.** The interface is clean, with dark and light themes, and adapts to narrow
  windows. It was tested with vaults of 100,000 transactions.

## Features

| Area | What it has |
|---|---|
| **Home** | Month summary (in, out, left over), upcoming bills, today's balance and the forecast, dollar, euro, Bitcoin, Ethereum, Selic, CDI and IPCA, investment news, latest and upcoming transactions. |
| **Transactions** | Expenses, income and investments in a list grouped by day, with filters by type, bank and category, and accent-insensitive search (including by amount) across all months. |
| **New transaction** | Amount typed as in a banking app, suggestions from names already used, "Save and add another", Today/Yesterday shortcuts, date typed in the language's format or picked from Lume's calendar, and Undo. |
| **Cards** | Credit card purchases paid at once or in installments, each installment on the right statement by the closing day, statements to pay, available limit, amount left and early payment of installments. |
| **Reminders** | Bills to pay and to receive (once, monthly or in installments, including informal ones and ones without a date), with remaining installments, partial payment and a "Pay" button that creates the transaction. |
| **Investments** | 16 types (CDB, LCI/LCA, Tesouro Direto, stocks, REITs, ETFs, BDRs, funds, pension plans, crypto…), portfolio at average cost, earnings, gains on sales and the income tax code of each asset. |
| **Banks and categories** | 18 banks, the Wallet and 24 categories ready to use, balance per bank, merging banks and moving categories without losing transactions. |
| **Wallet and transfers** | Withdrawals, deposits and transfers between accounts (not counted as expense or income), paying in cash from the Wallet and checking the cash you counted. |
| **Reports** | Overview, by category, 12-month trend, investments for income tax and a custom report with saved filters. All of them print or turn into PDF. |
| **Export** | Package for your accountant (.xlsx), CSVs, annual report and a backup (.json) of everything, with optional sending from your own e-mail account. |
| **Vaults** | Several independent vaults (you, the household, the business), each with its owner, e-mail, password and recovery code. |
| **Settings** | Portuguese, English and Spanish; real, dollar and euro; dark, light or system theme; "Hide amounts" (key **H**). |

Shortcuts: **N** new transaction · **/** search · **H** hide amounts · **Ctrl/⌘ + Enter** save · **Alt/⌥ + ↓** calendar (in a date field).

The full specification, screen by screen, is in [docs/funcionalidades.md](docs/funcionalidades.md) (in Portuguese).

## Screenshots

<table>
  <tr>
    <td width="50%"><img src="docs/img/lancamentos.png" alt="Transactions grouped by day, with filters and search"></td>
    <td width="50%"><img src="docs/img/lembretes.png" alt="Reminders of bills to pay and to receive, with overdue items, remaining installments and the Pay button"></td>
  </tr>
  <tr>
    <td><img src="docs/img/investimentos.png" alt="Investment portfolio by type, with the income tax code"></td>
    <td><img src="docs/img/relatorios.png" alt="Report with income and expenses for the period"></td>
  </tr>
  <tr>
    <td><img src="docs/img/tema-claro.png" alt="Home screen in the light theme"></td>
    <td><img src="docs/img/valores-ocultos.png" alt="Home screen with amounts hidden"></td>
  </tr>
  <tr>
    <td><img src="docs/img/cartoes.png" alt="Credit card with the statement to pay, the available limit and the installments of each statement"></td>
    <td><img src="docs/img/entrada.png" alt="Signing in to a vault with e-mail and password"></td>
  </tr>
</table>

## Installation

**Requirements:** Windows 10/11, macOS 12 (Monterey) or newer, or 64-bit Linux; an internet
connection the first time and about 2 GB of free space. The setup script installs whatever is
missing: Git, [uv](https://docs.astral.sh/uv/), Python 3.13 and Node.js LTS. The full list is in
[Requisitos](docs/requisitos.md) (in Portuguese).

1. Download the ZIP of the [latest release](https://github.com/guilhermehenn/lume/releases/latest)
   or clone the repository:

   ```bash
   git clone https://github.com/guilhermehenn/lume.git
   ```

   Use the `lume-vX.Y.Z.zip` file from the release page: it already includes the built interface.
   The green **Code → Download ZIP** button downloads the source code, which needs Node.js to build
   the interface.

   To check the download, compare the result with the release's `.sha256` file. On Windows:
   `Get-FileHash .\lume-vX.Y.Z.zip -Algorithm SHA256`. On macOS: `shasum -a 256 lume-vX.Y.Z.zip`.
   On Linux: `sha256sum lume-vX.Y.Z.zip`. With the [GitHub CLI](https://cli.github.com/), you can
   also check that the file is the one from the published release and that it was built by GitHub
   Actions from this repository:

   ```bash
   gh release verify-asset vX.Y.Z lume-vX.Y.Z.zip --repo guilhermehenn/lume
   gh attestation verify lume-vX.Y.Z.zip --repo guilhermehenn/lume
   ```

2. Run the setup **once**:

   | System | How to do it |
   |---|---|
   | **Windows** | Before extracting the ZIP, open Properties and check **Unblock**. Extract it to a folder outside OneDrive (e.g. `C:\Projetos\lume`) and double-click **`configurar-windows.bat`**. |
   | **macOS** | Extract it outside iCloud Drive (e.g. `~/Projetos/lume`). The first time, run it from Terminal: `bash configurar-macos.command`. After that, double-clicking works. |
   | **Linux** | Extract it to a folder of yours (e.g. `~/Projetos/lume`) and, in the terminal, in the project folder: `bash configurar-linux.sh`. |

   The script shows what it will do before it starts and offers four modes: full, quick (without
   the tests), project only and diagnostics (only checks, changes nothing).

3. Open the app with **`iniciar-windows.bat`**, **`iniciar-macos.command`** or **`./iniciar-linux.sh`**
   (or with the shortcut the setup offers to create). The browser opens at **http://lume.localhost:8765**
   (on macOS with Safari, at http://localhost:8765: Safari does not open `.localhost` addresses).

The full step-by-step guide, the script options, updates and troubleshooting are in
[docs/operacao.md](docs/operacao.md) (in Portuguese).

## First use

1. Create the first **vault**: its name, your name, your e-mail and a password.
2. Choose how to start: from scratch (only banks and categories), with **sample data** or bringing
   in the data from the old version in this browser.
3. Keep the **recovery code** somewhere off the computer. It is shown only once, and it is what
   lets you create a new password if you forget yours.

## Your data and backups

| System | Data folder |
|---|---|
| Windows | `%LOCALAPPDATA%\Lume\` |
| macOS | `~/Library/Application Support/Lume/` |
| Linux | `~/.local/share/Lume/` |

- Each vault is a file in `cofres/<id>.db`. Deleted vaults go to `cofres/lixeira/`.
- Lume makes an **automatic backup** every day and another before restoring, erasing everything,
  loading the sample data, upgrading the format, changing the password from the terminal or
  deleting a vault. Each backup is verified and stored in `backups/cofres/<id>/`.
- To keep a copy off the computer, set `LUME_BACKUP_EXTRA_DIR` in the `.env` file to a OneDrive,
  iCloud or USB drive folder.
- **Settings → Back up** creates a `.json` file that restores everything into any vault.
- The backup script (`backup-windows.bat`, `backup-macos.command` or `bash backup-linux.sh`) makes
  a verified copy of each vault right away and, if you want, a checked **`.zip` package** for a USB
  drive, an external disk or a cloud folder, with a `LEIA-ME.txt` explaining how to restore it.

See [docs/operacao.md](docs/operacao.md#backups-e-restauração) (in Portuguese) to restore from the terminal.

## Privacy and security

- The server listens **only on your own computer** (127.0.0.1 and ::1) and is not visible to other
  devices on the network.
- Its own address, **lume.localhost**: the tab icon, the browser data, the session cookie and the
  saved passwords do not mix with those of another local app you use in the same browser.
- Other sites open in the browser cannot use Lume. The server checks the host, the origin and a
  custom header, and the content security policy (CSP) is strict.
- Passwords are stored only as **scrypt** hashes. The e-mail app password is encrypted (AES-GCM)
  with a key that exists only while you are signed in to the vault.
- **The vault file is not encrypted.** Anyone with access to your account on the computer can open
  it with another program. Protect the computer with a password and keep the backups in a safe place.
- Only what you send by e-mail, from your own account, leaves the computer. Exchange rates and news
  are fetched by Lume itself, only from fixed addresses.

The threat model is in [docs/seguranca.md](docs/seguranca.md) (in Portuguese). To report a
vulnerability, follow [SECURITY.md](SECURITY.md); do not open a public issue.

## Development

The back end uses **Python 3.13**, FastAPI and SQLite, with uv. The front end uses **React 19**,
TypeScript, Vite and Tailwind CSS, with Node 22 or newer.

```bash
# Back end (backend/ folder)
uv sync
uv run python -m app            # starts the API and serves the built front end
uv run pytest                   # database, API and business rule tests
uv run ruff check . && uv run ruff format --check .

# Front end (frontend/ folder)
npm ci                          # installs the versions locked in package-lock.json
npm run dev                     # http://localhost:5173, using the back-end API
npm run typecheck
npm run test:unit               # rules, calculations, export and translations
npm run build                   # builds frontend/dist, served by the back end
npm run test:e2e                # browser tests, with the real back end
```

Architecture, conventions, tests and the release process are in
[docs/desenvolvimento.md](docs/desenvolvimento.md), [docs/arquitetura.md](docs/arquitetura.md) and
[docs/testes.md](docs/testes.md) (in Portuguese).

```text
lume/
├── backend/     local API (Python, FastAPI, SQLite)
├── frontend/    interface (React, TypeScript, Vite, Tailwind CSS)
├── docs/        technical documentation and images
├── scripts/     setup and startup (Windows, macOS and Linux), called by the shortcuts in the root
├── icones/      app icon for each system (.icns, .ico and the Linux hicolor theme)
└── .github/     continuous integration and issue and PR templates
```

## Documentation

All documents are in Portuguese.

| Document | For whom |
|---|---|
| [Funcionalidades](docs/funcionalidades.md) | What each screen does, with rules, limits and a glossary |
| [Operação](docs/operacao.md) | Installing, updating, configuring, backing up, restoring and troubleshooting |
| [Requisitos](docs/requisitos.md) | What Lume needs on each system and what the setup installs and changes |
| [Scripts de terminal](docs/scripts.md) | The visual and interaction standard of the scripts (for whoever creates or changes one) |
| [Arquitetura](docs/arquitetura.md) | Layers, data flow, writes and technical decisions |
| [Modelo de dados](docs/dados.md) | Vault schema, formats, limits and backup format |
| [API local](docs/api.md) | Routes, authentication, errors and the batch of changes |
| [Segurança](docs/seguranca.md) | Threat model, protections and known limits |
| [Desenvolvimento](docs/desenvolvimento.md) | Environment, conventions, translations and releases |
| [Testes](docs/testes.md) | How to run and write tests, helpers, pitfalls and the test run before each release |
| [Licenças de terceiros](docs/licencas-de-terceiros.md) | Libraries, fonts and data sources used |
| [Histórico](CHANGELOG.md) | What changed in each version |

## Roadmap

Ideas for the next versions (nothing promised; discuss them in
[Discussions](https://github.com/guilhermehenn/lume/discussions) or in the issues):

- Budget per category and goals
- Weekly or yearly reminders
- Import bank statements (OFX and CSV)
- Restore an automatic copy from the app itself
- Signed installer for Windows, macOS and Linux
- Compare periods in the reports

## Contributing

Contributions are welcome: bug reports, suggestions, translations, documentation and code.

1. Read the [contributing guide](CONTRIBUTING.md) and the [code of conduct](CODE_OF_CONDUCT.md).
2. For big changes, open an issue first to talk about the idea.
3. Fork the repository, create a branch, include tests and open a pull request.

## License

Lume is free software, distributed under the **GNU Affero General Public License v3.0**
([AGPL-3.0](LICENSE)). You can use, study, modify and redistribute Lume. If you distribute a
modified version, or offer it for other people to use over a network, you must make its source
code available under the same license.

**Name and logo.** The Lume name and logo identify the project. Use them to talk about Lume,
without changing the design and without suggesting a partnership or official endorsement. Anyone
who distributes a modified version must use a different name and logo.

© 2026 Guilherme Henn and contributors.

## Acknowledgements

- Exchange rates: [AwesomeAPI](https://docs.awesomeapi.com.br/). Indicators:
  [Central Bank of Brazil (SGS)](https://dadosabertos.bcb.gov.br/). News: RSS feeds from
  [InfoMoney](https://www.infomoney.com.br/) and [Money Times](https://www.moneytimes.com.br/).
- [Inter](https://rsms.me/inter/) font, by Rasmus Andersson (SIL Open Font License).
- [Lucide](https://lucide.dev/) icons, via react-icons.
- The libraries and the license of each one are in [docs/licencas-de-terceiros.md](docs/licencas-de-terceiros.md).
