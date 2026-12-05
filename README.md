# yoji

![The yoji Mac app on its Agents tab: agents and their status on the left, and an open chat on the right where an agent asks for approval to publish a launch cut.](docs/hero.webp)

yoji is a desktop app that keeps your tasks, your calendar, your inbox and your AI agents in one place. It has a keyboard-driven task list, a calendar where you plan work sessions, a menu bar item (the tray on Windows and Linux) that shows what's on now and next, and quick add from any app. Slack and Asana land in one inbox, and your agents' chats sit beside them.

Your data lives in a [Convex](https://www.convex.dev) deployment that you own: a free Convex Cloud project, or Convex on your own server. yoji is a personal app with a single owner per deployment.

yoji is early software. The Mac app needs Apple Silicon.

yoji runs on macOS today. Windows and Linux builds are in preview. The phone app isn't part of the open-source release. [Windows and Linux (preview)](#windows-and-linux-preview) says how to get them and their known limits.

## Get started with a downloaded yoji

A downloaded yoji needs no Node, git or terminal. It sets your Convex deployment up itself.

1. Open yoji and click **Connect with Convex**. Convex opens in your browser: sign in, or sign up for free with Google, GitHub or email, and confirm the code yoji shows.
2. If Convex asks, accept its terms in yoji. If you're in several Convex teams, pick one.
3. yoji makes a project called yoji (or reuses the one an earlier try made), pushes its backend (the copy that ships inside the app), sets the deployment's secrets and the signing keys for yoji accounts, makes this computer the owner and signs you in.
4. yoji asks for your name and email, then offers Google Calendar, Slack, Asana and launch at login. Both steps are optional, and Settings has every one of them later.

Connecting keeps nothing on your computer. yoji runs the Convex CLI it carries with an empty home folder of its own, so it never reads or replaces your own `npx convex login`, and asks it for the sign-in's token instead of a saved login. It holds that token in memory only to make the project and a deploy key that expires in an hour, then forgets both. If yoji's project already has its owner (you set yoji up on another computer, or lost it), yoji skips setup and signs this computer in as the owner with the same short-lived key, so you never need a code from another device.

**Using a deployment you already have.** Click **Use a deployment you already have** and paste either:

- a **deploy key** from the deployment's Settings page (Deploy Keys, Create Deploy Key, Select all, Create). The key says which deployment it's for, so yoji finds the URL and sets it up without asking for anything else; or
- the **Cloud URL** from the top of the same page (`https://<deployment>.convex.cloud`). If yoji isn't on it yet, it offers **Let yoji set it up** and asks for a deploy key.

yoji uses a key for that one setup: it's held in memory, never saved, and never shown in an error. You can delete it in the dashboard once you're signed in. On a self-hosted backend, paste its URL and then its admin key ([docs/self-hosting.md](docs/self-hosting.md#self-hosted-convex)).

## Quickstart: build from source

Building yoji yourself? You need an Apple Silicon Mac (or a Windows or Linux computer for the [preview](#windows-and-linux-preview)), Node 24 or newer, and pnpm 11 (`corepack enable` picks the version in `package.json`).

    git clone https://github.com/firecrawl/yoji
    cd yoji
    pnpm run setup
    pnpm dev

`pnpm run setup` installs dependencies, creates a Convex project and development deployment (it asks you to sign in to Convex, or to start without an account), and sets the deployment's secrets and the signing keys for yoji accounts. It prints the Convex URL that yoji asks for on first launch and the claim code it asks for when you create your account, then offers to start `pnpm dev`. If you start without an account, your deployment runs on your computer only while `pnpm convex` runs: setup keeps it running until setup ends, and after that you run `pnpm convex` in another terminal whenever you use yoji. Use `pnpm run setup`, not `pnpm setup`: pnpm 10 and older read `pnpm setup` as their own built-in command.

**Download a release.** [yoji.sh](https://yoji.sh) links the newest release on [GitHub Releases](https://github.com/firecrawl/yoji/releases): a signed and notarized Mac build that updates itself, and unsigned Windows and Linux previews ([Windows and Linux (preview)](#windows-and-linux-preview)). Either way you need your own Convex deployment ([docs/self-hosting.md](docs/self-hosting.md)).

## Features

- **Tasks.** A list grouped by status, with priorities, tags, projects, subtasks, notes and lengths. Keyboard first.
- **Calendar.** A week or day grid where you plan sessions and drag tasks into them. Your Google calendars show beside them, and you can edit their events.
- **Menu bar.** The current session and its time left, or the next one, plus what's later today.
- **Quick add.** Press C in the app or ⌃Space from any app. It reads dates, times, lengths, #tags, priorities and links as you type.
- **Inbox.** Slack mentions and DMs, and Asana tasks and comments, in one list with Primary, Later and Archived tabs and an Unread only filter. Read whole threads, reply, react, attach files, snooze an item until later, archive it, and turn it into a task. Reading a Slack DM or an Asana item in yoji marks it read there too.
- **Agents.** Chats with your Capy Captains: see who needs you, answer, send files, and approve their pull requests and decisions on [cards](docs/cards.md). **In flight** lists the work they track.
- **Chats.** Plain chats with a model for quick questions, beside your Captains in Agents. They can search the web and read pages through Firecrawl on your own key ([docs/agents.md](docs/agents.md#web-search-in-chats)).
- **Documents.** Create markdown or rich-text documents with images, tables, checklists and PDFs.
- **Notifications** when a session starts, with Open and Snooze.

yoji Agent (⌘J), Chats and AI task drafts run on the providers you add in Settings → Chats: Anthropic, OpenAI or any OpenAI-compatible server. Voice input runs on your own ElevenLabs key, added in Settings → Integrations, or on Gemini Flash with a `GEMINI_API_KEY` on the deployment ([docs/agents.md](docs/agents.md#voice-input)).

## Connections

| Service | What yoji does with it | What you set up | Docs |
| --- | --- | --- | --- |
| Google Calendar | Shows your calendars, and edits events you change in yoji | A Google OAuth client | [google.md](docs/google.md) |
| Slack | Mentions and DMs in the Inbox, with threads, replies, reactions and files | Your own Slack app | [slack.md](docs/slack.md) |
| Asana | Tasks and comments in the Inbox, with replies | An Asana OAuth app | [asana.md](docs/asana.md) |
| Capy | Captains in Agents, cards, and In flight | A Capy API key. A non-production Capy can be set under Advanced; empty, yoji uses capy.ai | [agents.md](docs/agents.md#a-non-production-capy-server) |
| MCP servers | Tools that yoji Agent can call | A streamable HTTP URL, in Settings → MCP servers | [self-hosting.md](docs/self-hosting.md#mcp-servers-for-yoji-agent) |
| Model providers (Anthropic, OpenAI, OpenAI-compatible) | yoji Agent, Chats and AI task drafts | An API key, in Settings → Chats | [agents.md](docs/agents.md#model-providers) |
| Firecrawl | Web search in Chats | A Firecrawl API key, in Settings → Chats, or `FIRECRAWL_API_KEY` on the deployment | [agents.md](docs/agents.md#web-search-in-chats) |
| ElevenLabs | Voice input | An API key, in Settings → Integrations | [agents.md](docs/agents.md#voice-input) |

Every connection is optional. Each account's tokens are stored in your deployment, encrypted at rest.

## Build the Mac app yourself

1. Set up a production deployment and its variables, as [docs/self-hosting.md](docs/self-hosting.md#convex-cloud) describes, and deploy the functions: `npx convex deploy`. Give it the signing keys for yoji accounts with `pnpm auth:keys --prod`. It sets `JWT_PRIVATE_KEY` and `JWKS` without printing them, and leaves a deployment that already has them alone.
2. On an Apple Silicon Mac, run `pnpm build:mac`. It writes a dmg and a zip to `dist/`. The app id is `dev.yoji.app`, and the build is ad-hoc signed unless `YOJI_APP_ID` or `YOJI_SIGN_IDENTITY` (a Developer ID certificate in your keychain, such as `Developer ID Application: Your Name (TEAMID)`) say otherwise.
3. Open the dmg and drag yoji to Applications. An ad-hoc signed app isn't notarized, so open it the first time with right-click → Open (or System Settings → Privacy & Security → Open Anyway).
4. On first launch, enter the production URL (`https://<deployment>.convex.cloud`, printed by `npx convex deploy`), then create your yoji account with the claim code ([Accounts](#accounts)).

A build you make yourself doesn't update itself. Pull and build again to update. It keeps your sign-in in `~/Library/Application Support/yoji/session`, readable only by your user account, and Settings says so. Developer ID builds keep it encrypted with the macOS Keychain instead.

## Windows and Linux (preview)

The Windows and Linux builds are previews. Neither is code-signed, and Linux has the few limits listed below. Every build runs against the same kind of production deployment as the Mac app: set it up first, as step 1 of [Build the Mac app yourself](#build-the-mac-app-yourself) describes, and enter its URL on first launch.

**Downloads.** These previews are on [GitHub Releases](https://github.com/firecrawl/yoji/releases) beside the Mac build:

| File | What it is | Updates itself |
| --- | --- | --- |
| `yoji-<version>-win-x64-setup.exe` | Windows 10 or 11 installer, x64, for your user only | No |
| `yoji-<version>-linux-x86_64.AppImage` | Portable Linux build, x64 | No |
| `yoji_<version>_amd64.deb` | Debian and Ubuntu package | No |
| `yoji-<version>.x86_64.rpm` | Fedora and openSUSE package | No |

The previews aren't code-signed and don't update themselves. To update yoji for Windows, download the new installer from the newest release and run it; it installs over the old version. On Linux, download the new AppImage, deb or rpm the same way.

**Build it yourself.** With Node 24 and pnpm 11, from `yoji/`:

    pnpm install
    pnpm build:win     # dist/yoji-<version>-win-x64-setup.exe
    pnpm build:linux   # dist/: the AppImage, the deb and the rpm

Build the Windows installer on Windows; on macOS or Linux, `pnpm build:win` also needs Wine. The rpm needs `rpmbuild` (`apt-get install rpm` on Debian and Ubuntu). A build you make yourself never updates itself.

**Windows.** The installer isn't code-signed, so the first time you run it, Microsoft Defender SmartScreen shows "Windows protected your PC". Choose **More info**, check that it's the file you downloaded or built, then **Run anyway**. Updates are manual: download the new installer from the newest release and run it. It installs for your user only, into `%LOCALAPPDATA%\Programs\yoji`, without an administrator prompt.

**Linux.** Make the AppImage executable (`chmod +x`) and run it. AppImages need FUSE 2, which recent distributions leave out: on Ubuntu 24.04 install `libfuse2t64` (`libfuse2` on older releases). Or install the deb or rpm with your package manager.

**Where your sign-in is kept.** yoji keeps your sign-in in its data folder, `%APPDATA%\yoji` on Windows and `~/.config/yoji` on Linux, encrypted with the operating system's secret store:

- **Windows** encrypts it for your Windows account (DPAPI). It needs nothing from you.
- **Linux** encrypts it with your desktop's keyring: GNOME Keyring through libsecret (`libsecret-1-0` on Debian and Ubuntu) or KDE Wallet, running and unlocked in your session. Without one, such as on a bare window manager, yoji keeps it in files only your user can read, and Settings says "Secrets are stored unencrypted on this computer, in files only your account can read, because this build can’t use the system keychain or keyring." If a keyring shows up later, yoji encrypts those files the next time it starts.

**Shortcuts.** Quick add is Ctrl+Alt+Space on Windows and Linux, and the in-app shortcuts use Ctrl and Alt where the Mac uses ⌘ and ⌥.

**Known limits on Linux.**

- **Wayland.** Global shortcuts belong to your desktop there. If it doesn't ask you to allow yoji's quick add shortcut, add a keyboard shortcut in your system settings that runs `yoji --quick-add`. Settings says the same.
- **Stock GNOME has no tray.** Turn on the AppIndicator extension to get yoji's tray icon and its menu. Without a tray, closing the window minimizes it instead of hiding it, so yoji stays reachable.
- **X11.** While quick add is open, it shows its own button in the taskbar.

## Accounts

A deployment has one owner, and every device signs in to it the same way: with the deployment's URL and a code. There are no passwords or emails (Convex Auth).

- **First device, from a downloaded yoji.** Connecting with Convex, or setting the deployment up from a deploy key ([Get started](#get-started-with-a-downloaded-yoji)), makes that computer the owner and signs it in. yoji mints a claim code for itself, sends the deployment only its hash, and spends it at once, so there's no code to copy and no y to answer: holding a deploy key that can push code and set variables already proves the deployment is yours.
- **First device, from source.** The claim code that `pnpm run setup` prints creates the owner and signs that device in, so nobody who only knows the URL can claim the deployment. A claim code works once and lasts an hour, and the deployment keeps only its hash. Setup keeps running: when a device enters the code, setup shows the device's name, platform, time and a check number (the device shows the same number), and the device signs in only once you answer y. Someone who saw the code still can't use it without you. For a headless setup, `--no-confirm` lets the first device in without asking, within the hour.
- **New sign-in notice.** Whenever a device signs in, with a claim or a pairing code, every other signed-in device says so (a notification on the Mac, a push on the phone, and a banner in the app) with a link to Settings → Devices.
- **Every other device.** On a device that's signed in, open Settings → Devices → Pair a device (on a computer, yoji asks you to confirm in its own dialog first). It shows the server and an 8-character code that works once, for 10 minutes. On the new device, choose **Pair** in first run and type both. Only the app's own sign-in can start pairing: the deployment asks for the device's refresh token, which the desktop app keeps in its main process and never hands a window, so a page that only has the hour-long access token can't make a code. A code dies after 5 wrong guesses, and only a guess shaped like a code counts: 8 characters of the code's alphabet, ignoring case, spaces and dashes. A typo of another length, a letter codes never use, or a claim code typed after the owner exists is turned away without counting.
- **Every device lost.** In a downloaded yoji's first run, Connect with Convex with the Convex account the deployment is in, or paste a deploy key for it under **Use a server you already have**: yoji signs in as the owner the way it does on a first device. From source, `pnpm run setup -- --new-claim-code` (add `--prod` for production) mints a new claim code and asks you to confirm the sign-in the same way. Enter it like a pairing code. Then sign the lost devices out.

Settings → Devices lists every signed-in device with its own Sign out, plus Sign out all other devices.

## Settings

Press ⌘, or choose Settings from the yoji menu. Its sections:

- **Profile:** your photo, name and email, and the yoji accounts on this computer.
- **Preferences:** theme, language, the first day of the week, and launch at login, off on a new install, so the menu bar item is there after you log in. The last first-run step offers it too.
- **Notifications:** when a session starts, with Open and Snooze 10 min, and for Slack, Asana and chats. Pause them all for a while.
- **Shortcuts:** the quick add shortcut, ⌃Space by default. ⌃Space is also the macOS shortcut for switching input sources, so change one of them if they clash.
- **Devices:** the server yoji is connected to, your yoji account, every signed-in device, and Pair a device.
- **Tags**, **Agents** (Capy) and **Integrations** (Google Calendar, Slack, Asana, ElevenLabs): your tags and connected accounts.
- **Chats:** the model providers behind Chats, yoji Agent and AI task drafts, the default model, and web search.
- **yoji Agent:** its standing instructions and skills.
- **MCP servers:** tools yoji Agent can call.

## Shortcuts

Press ? in the app for the full list.

| Keys | Action |
| --- | --- |
| N / ⌃Space | New task in the app / from any app |
| ⌘K, ⌘J | Search and commands, yoji Agent |
| T, C, I, A, D | Tasks, Calendar, Inbox, Agents, Documents |
| J, K, ↵, Esc | Move, open, close |
| S, P, L | Status, priority, tags |
| H or ⇧D, ⇧E | Schedule, length |
| S then D, R, ⌘⌫, ⌘Z | Done, rename, delete, undo |
| U, Z, E, N | Inbox: read or unread, later, archive, make a task |
| T, ←/→, W, A | Calendar: today, previous/next, week or day, add tasks to a session |

## Develop

    pnpm typecheck   # main and preload, renderer, and Convex
    pnpm test        # Vitest: quick add parser, task rules, calendar layout, palette, menu bar, Convex functions
    pnpm build       # production build into out/
    pnpm dev:web     # the interface in a browser at http://localhost:5174, without the menu bar, global shortcut or notifications
    pnpm notices     # regenerate the package list in THIRD_PARTY_NOTICES.md

`pnpm dev:web` can't sign in, so it shows your data only on a local backend with `YOJI_DEV_OPEN=1`, which lets every caller in ([docs/self-hosting.md](docs/self-hosting.md#yoji_dev_open)). Use the desktop app (`pnpm dev`) for anything else.

`pnpm seed` wipes a development deployment and loads a sample week. It runs only on a local backend with `YOJI_DEV_OPEN=1`, so it can't wipe real data ([docs/self-hosting.md](docs/self-hosting.md#yoji_dev_open) explains the risk of that setting).

- `src/shared`: plain TypeScript used by every process and by Convex, including the quick add parser, the task rules, the calendar layout and the tag colors.
- `src/main`: the Electron main process, covering windows, the menu bar item, the global shortcut, notifications and settings.
- `src/preload`: the `window.yoji` bridge between the main process and the renderer.
- `src/renderer`: the React interface. The main window, the menu bar dropdown and the global quick add are routes of one renderer.
- `convex`: the schema and functions. Every public function checks for the owner's sign-in.
- `resources`: the app icon and the menu bar glyph.
- `scripts`: setup, the Mac build's signing, the sample data and the notices generator.

[CONTRIBUTING.md](CONTRIBUTING.md) covers pull requests, the DCO sign-off and the no-personal-data rule.

## Docs

- [docs/self-hosting.md](docs/self-hosting.md): Convex Cloud or self-hosted, every deployment variable, and usage
- [docs/google.md](docs/google.md), [docs/slack.md](docs/slack.md), [docs/asana.md](docs/asana.md): connecting each service
- [docs/agents.md](docs/agents.md): connecting Capy, and the adapter interface for contributors
- [docs/cards.md](docs/cards.md): the card protocol for agents
- [docs/README.md](docs/README.md): every doc

## License

yoji is licensed under the [Apache License 2.0](LICENSE). The licence doesn't cover the yoji name, logo, blossom or icons: a fork you publish needs its own name and icon, and [TRADEMARKS.md](TRADEMARKS.md) lists where they are. See [NOTICE](NOTICE) and [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) for the third-party software it includes. Please read the [Code of Conduct](CODE_OF_CONDUCT.md), and report security problems as [SECURITY.md](SECURITY.md) describes.
