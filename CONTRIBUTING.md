# Contributing to yoji

Thanks for helping. This page covers setup, the checks to run, what a pull request needs, and how your change reaches `main`.

## Set up

You need Node 24 or newer and pnpm 11 (`corepack enable` picks the version in `package.json`). The full app runs on an Apple Silicon Mac, and as a preview on Windows and Linux ([README](README.md#windows-and-linux-preview)). The browser preview runs anywhere. On Windows, run `git config --global core.autocrlf false` before you clone: the tests read files byte for byte, and Vitest can't load a script whose `#!` line ends in CRLF.

    git clone https://github.com/firecrawl/yoji
    cd yoji
    pnpm run setup   # installs, creates a Convex dev deployment, sets its secrets
    pnpm dev         # the Electron app, with hot reload

yoji runs on macOS today. Windows and Linux builds are in preview. The phone app isn't part of the open-source release. Some backend code serves only the phone app and stays idle here ([docs/self-hosting.md](docs/self-hosting.md#code-the-phone-app-uses)), so leave it in place when you change the code around it.

`pnpm dev:web` serves the same interface at http://localhost:5174, without the menu bar item, global shortcut or notifications. [docs/self-hosting.md](docs/self-hosting.md) explains the backend and its variables.

Use your own Convex development deployment for work on yoji, never one that holds your real data.

## Checks

Run both before you open a pull request. CI runs them too.

    pnpm typecheck   # main and preload, renderer, and Convex
    pnpm test        # Vitest, with Convex functions under convex-test

If you add, remove or upgrade a dependency, run `pnpm notices` and commit the updated THIRD_PARTY_NOTICES.md.

## Pull requests

- Keep each pull request to one change. Open an issue first for anything large, a new dependency, or a new connection.
- Add or update tests for the behaviour you change. Convex functions are tested with convex-test and a mocked `fetch`. Look at the existing `*.test.ts` files next to the code.
- Match the style around you. Keep comments for the why, not the what.
- Interface changes need a screenshot or a short recording, made with sample data.
- Update the docs when you change setup, configuration, or the [card protocol](docs/cards.md).
- Never commit secrets: no `.env.local`, keys, tokens, or the URL of a deployment that holds real data.
- A change that adds a polling loop or a cron must say what it costs in Convex function calls. yoji has to fit Convex's free plan.

### No personal data

Code, tests, fixtures, docs and screenshots use fictional people only. Use made-up names, and `@example.com` email addresses (or another reserved domain such as `.test` or `.invalid`). No real names, real email addresses, real Slack messages, real calendar events, or real company data, even of people who would agree to it. Pull requests are checked for secrets and personal data before they're imported, and a hit means we'll ask you to change it.

### Sign off your commits (DCO)

Every commit must be signed off under the [Developer Certificate of Origin](https://developercertificate.org) (DCO). The DCO is a short statement that you wrote the change, or otherwise have the right to submit it under the project's license (Apache-2.0). You agree to it by adding a `Signed-off-by` line with your name and email to each commit message:

    Signed-off-by: Ada Example <ada@example.com>

`git commit -s` adds the line for you, from your `user.name` and `user.email`. To sign off commits you already made, run `git rebase --signoff main` and force-push your branch. A pull request with an unsigned commit can't be imported.

## How contributions land

yoji is developed in a separate repository and synced to firecrawl/yoji, so a pull request here is not merged on GitHub. This is how it lands:

1. You open a pull request on firecrawl/yoji. CI runs on it, and the maintainers review it here, as usual.
2. Once it's approved, a maintainer applies it as a patch where yoji is developed, with you kept as the commit author.
3. The next sync pull request to firecrawl/yoji carries your change back, with your authorship.
4. When that sync merges, we close your pull request with a link to the sync that landed it.

Your change ends up in `main` under your name, just one sync later. Some changes, such as to build configuration, are ported by hand. If that applies to your pull request, we'll say so in the review.

## Agent adapters

yoji connects to Capy Captains ([docs/agents.md](docs/agents.md)). The adapter interface is in `src/shared/agentAdapter.ts`, and Capy is its one built-in adapter (`convex/adapters/capy.ts`). Before you build a new one:

1. Open an **Agent adapter request** issue that names the agent, links its API docs, and says which capabilities it has. This lets us shape the interface around real agents.
2. If you want to build it, say so in the issue, and we'll agree on the design before you write code.

When you write one, follow these rules:

- An adapter that talks to a remote API runs in Convex, so it keeps syncing while the computer is off. A local CLI runs in the desktop app's main process.
- On every sync, read the agent's current state from the agent itself, and don't trust only events or flags yoji derived earlier.
- Store credentials only through `sealToken` in `convex/tokens.ts`, so they're encrypted at rest.
- Agents can ask for decisions with the [card protocol](docs/cards.md). Don't invent a second one.
- Treat everything the agent sends as untrusted input (see [SECURITY.md](SECURITY.md)).
- Test it with convex-test and a mocked `fetch`. Never call a live service from a test.

## Code of conduct and security

Everyone who takes part follows the [Code of Conduct](CODE_OF_CONDUCT.md). Report security problems privately, as [SECURITY.md](SECURITY.md) describes, never in an issue or pull request.

By contributing, you agree that your contributions are licensed under the [Apache License 2.0](LICENSE).
