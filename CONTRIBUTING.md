# Contributing to Lume

Thank you for your interest! Lume is maintained by volunteers, and every bit of help counts:
reporting a bug, suggesting an idea, improving a text, translating or writing code.

By taking part, you agree to follow the [code of conduct](CODE_OF_CONDUCT.md).

## Contents

- [Ways to contribute](#ways-to-contribute)
- [Before you start](#before-you-start)
- [Setting up the environment](#setting-up-the-environment)
- [Workflow](#workflow)
- [Project standards](#project-standards)
- [Tests](#tests)
- [Pull request checklist](#pull-request-checklist)
- [License of contributions](#license-of-contributions)

## Ways to contribute

| I want to… | How |
|---|---|
| Report a bug | Open a [bug report issue](https://github.com/guilhermehenn/lume/issues/new?template=bug_report.yml) with the steps to reproduce it. |
| Suggest a feature | Open a [feature request issue](https://github.com/guilhermehenn/lume/issues/new?template=feature_request.yml) describing the problem it solves. |
| Report a security flaw | **Do not open a public issue.** Follow [SECURITY.md](SECURITY.md). |
| Ask a question | Use [Discussions](https://github.com/guilhermehenn/lume/discussions). |
| Improve the documentation | Open a pull request directly: texts in `docs/` and in the `README` files. |
| Translate | The texts are in `frontend/src/i18n/` (`pt.ts`, `en.ts`, `es.ts`). See [Traduções](docs/desenvolvimento.md#traduções) (in Portuguese). |
| Write code | Pick an issue labeled `good first issue` or `help wanted` and comment that you will take it. |

## Before you start

- **Search first** in the issues and discussions: someone may already be working on it.
- **For big changes**, such as a new screen, a change to the vault format or a new dependency,
  open an issue first to agree on the approach. This avoids wasted work.
- **One thing per pull request.** It is easier to review, test and revert if needed.

## Setting up the environment

You will need Git, [uv](https://docs.astral.sh/uv/) (which installs Python 3.13) and Node.js 22 or
newer. The `configurar-windows.bat`, `configurar-macos.command` and `configurar-linux.sh` scripts
install everything. If you change one of these scripts (or create another), follow the
[terminal script standard](docs/scripts.md) (in Portuguese).

```bash
git clone https://github.com/<your-username>/lume.git
cd lume/backend && uv sync && cd ..
cd frontend && npm ci && npm run build && cd ..
```

The full guide is in [docs/desenvolvimento.md](docs/desenvolvimento.md) (in Portuguese).

## Workflow

1. **Fork** the repository and create a branch from `main`:
   `feat/orcamento-por-categoria`, `fix/saldo-com-data-futura`, `docs/guia-de-backup`.
2. Make small commits, with messages in the
   [Conventional Commits](https://www.conventionalcommits.org/) format, in Portuguese:

   ```text
   feat(relatorios): comparar com o período anterior
   fix(lancamentos): busca pelo valor com centavos
   docs: como restaurar um backup pelo terminal
   ```

   Most used types: `feat`, `fix`, `docs`, `test`, `refactor`, `perf`, `chore`.
3. Sign off each commit (see [License of contributions](#license-of-contributions)):
   `git commit -s`.
4. Run the tests (below) and open the **pull request** against `main`, filling in the template.
5. Continuous integration runs the tests on GitHub. A maintainer reviews it, and there may be
   requests for changes. Once approved, the PR goes in with a *squash merge*.

## Project standards

The main ones are below; the details are in [docs/desenvolvimento.md](docs/desenvolvimento.md) (in Portuguese).

- **Money in whole cents**, never `float`. Transaction dates as `YYYY-MM-DD` text, with no time
  or time zone.
- **Business rules in pure functions** (`frontend/src/data/model.ts`, `backend/app/vaults/models.py`),
  with tests. Screens only read the state and call the store's `actions`.
- **The same rules on both sides:** what the browser validates, the server validates too. When you
  change a limit or a rule, change it on both sides and cover it with a test.
- **All interface text goes in the translations**, in the three languages, with the same keys
  (a test checks this). Write in clear, direct language, without jargon.
- **Accessibility:** buttons with a name, fields with a label, keyboard navigation and visible focus.
- **Security:** the front end never talks to third-party sites (the CSP blocks it); internet access
  only through the back end, to the addresses listed in `backend/app/services/remote.py`.
- **No new dependencies without a conversation first.** Every library must have a license
  compatible with AGPL-3.0 (MIT, BSD, ISC, Apache-2.0) and justify the weight it adds.
- **Formatting:** `ruff format` for Python; in the front end, follow the existing style (2 spaces,
  no semicolons, single quotes). Comments in Portuguese, explaining the why.
- **A change to the vault format** requires a migration in `backend/app/vaults/store.py`
  (`_MIGRATIONS`), with a test of an old vault opening in the new version.

## Tests

```bash
# Back end (backend/ folder)
uv run pytest
uv run ruff check . && uv run ruff format --check .

# Front end (frontend/ folder)
npm run typecheck
npm run test:unit
npm run build && npm run test:e2e   # for interface changes
```

Every bug fix must come with a test that failed before it. Interface changes must have a browser
test (`frontend/tests/e2e/`). For rules that depend on the date, also run with a fixed clock:
`LUME_E2E_NOW=2027-01-01T10:00:00 npm run test:e2e`. The test helpers, rules and known pitfalls
are in [docs/testes.md](docs/testes.md) (in Portuguese).

## Pull request checklist

- [ ] The PR solves one thing only and mentions the issue (`Closes #123`), if there is one.
- [ ] New tests cover the change, and all of them pass.
- [ ] New texts are in `pt.ts`, `en.ts` and `es.ts`.
- [ ] The documentation in `docs/` and the `README.md` are still correct.
- [ ] `CHANGELOG.md` has a line in the **Não lançado** (unreleased) section.
- [ ] Visual changes have screenshots (dark and light themes; narrow window, if it makes a difference).
- [ ] The commits are signed off (`Signed-off-by`).

## License of contributions

Lume is distributed under the [AGPL-3.0](LICENSE). By submitting a contribution, you agree that it
is distributed under that same license.

Each commit must have the line `Signed-off-by: Your Name <you@email>` (`git commit -s` adds it
for you). It is your statement, under the terms of the
[Developer Certificate of Origin 1.1](https://developercertificate.org/), that you wrote the
contribution or have the right to submit it under the project's license.
