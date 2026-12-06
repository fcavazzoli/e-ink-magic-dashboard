# Contributing to Magic Dashboard

This file tells you what you can contribute, how to prepare a pull request (PR) and how the maintainer reviews it. Magic Dashboard is a home device: a Raspberry Pi with an e-paper display that shows dashboards. The project accepts widgets and providers from other developers as plugins. The maintainer is [fcavazzoli](https://github.com/fcavazzoli).

## What you can contribute

| Contribution | Where | Guide |
|---|---|---|
| A widget (a tile that draws data) | `packages/widgets/src/<id>/` | [Plugin guide](docs/plugins.md) |
| A provider (code that gets data from a service) | `packages/providers/src/<id>/` | [Plugin guide](docs/plugins.md#make-a-provider). Open an issue first |
| A capability (a data contract) | `packages/capabilities/src/` | [Plugin guide](docs/plugins.md#add-a-capability). Open an issue first |
| A bug fix or a change to the server, the editor or the SDK | `apps/`, `packages/` | Open an issue first and read [`AGENTS.md`](AGENTS.md) |
| Documentation | `docs/` | Write in ASD-STE100 English (see [Language](#language)) |

A widget is the best first contribution: it needs no secret, no hardware and no change outside its folder.

## Before you start

1. Read the [plugin guide](docs/plugins.md). It tells you how to set up the repository and run the checks.
2. For each change that is not a widget, open an issue and agree on the scope with the maintainer before you write code.
3. Read the project rules in [`AGENTS.md`](AGENTS.md). They apply to people and to code agents. The most important: obey the invariants of [RFP §4](docs/rfp.md#4-invariants-rules-that-the-implementation-must-obey), and do not implement a decision that has the status *Pending* in [`docs/adr/`](docs/adr/README.md).

## Prepare your PR

1. Make one branch for each change, for example `widget/price-changes`.
2. Write each commit message in English with a [Conventional Commits](https://www.conventionalcommits.org/) prefix: `feat:`, `fix:`, `docs:`, `test:` or `chore:`.
3. Write tests of behavior that a user or the system sees. Do not write a test that only checks that a mock returns its configured value.
4. Run all checks on your computer. There is no CI now, so these commands are the check of your PR:

   ```bash
   pnpm install --frozen-lockfile
   pnpm turbo build test typecheck lint
   ```

5. For a widget, make the golden images with `pnpm golden:update` (needs Docker) and attach the PNG files of `pnpm preview <id>` to the PR.
6. Do not commit secrets: no API key, token, password or personal data in code, recordings, tests or screenshots. `pnpm record` redacts the credential of a provider recording, but read the file before you commit it.
7. Open the PR to `master` and fill in each section of the [PR template](.github/pull_request_template.md).

## How the maintainer reviews a PR

The maintainer runs the checks again and reads each changed file. These areas need a review by the maintainer, as [`.github/CODEOWNERS`](.github/CODEOWNERS) records:

- **Capabilities** (`packages/capabilities/`): a capability is a contract between all widgets and providers.
- **Providers** (`packages/providers/`): a provider runs in the server process and is trusted code ([threat model](docs/security/threat-model.md)).
- **Plugin snapshots** (`packages/*/plugins.snapshot.json`): a removed entry removes a plugin from saved dashboards.
- **Dependencies** (`pnpm-workspace.yaml` with `allowBuilds`, `pnpm-lock.yaml`, each `package.json`): supply chain.
- **Security areas**: the API checks, the HTTP client of the providers, the redaction of the logs and the recording tool. The vault and the authentication do not exist yet ([ADR-0006](docs/adr/0006-authentication-and-pairing.md) is Pending).
- **Decisions** (`docs/adr/`).

**Limit:** CODEOWNERS only asks GitHub to request a review. It blocks nothing unless branch protection requires the review of a code owner, and the repository has no branch protection now. Also, the plugin check of `pnpm turbo test` cannot stop a PR that removes a plugin and also removes its snapshot entry. Until the maintainer sets branch protection, the review of the maintainer is the only control on these files.

## Report a security problem

Do not open a public issue for a security problem. Open an issue that says only that you have a security report and asks the maintainer for a private channel. The [threat model](docs/security/threat-model.md) tells what the project protects and what it does not.

## Language

- Code identifiers, commit messages, branch names and PR titles: English.
- Documentation, ADRs and PR descriptions: English that follows ASD-STE100 (Simplified Technical English): short sentences, active voice, one instruction in each sentence, and the same word for the same thing.
- Widget names: give the name in Spanish and English (`name: { es, en }`).

## License

The project has the MIT license ([`LICENSE`](LICENSE)). The maintainer has not written a rule for the license of a contribution. The default is that a contribution has the same MIT license **[PROPOSED]** ([ADR-0018](docs/adr/0018-phase-1-implementation-defaults.md), row "Contributor documents"). Each file in an `assets/` folder declares its own license in `licenses.json` ([plugin guide](docs/plugins.md#images-and-asset-licenses)).
