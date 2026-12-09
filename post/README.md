# Yoji Post

Still and animatable yoji screens on fixed sample data, for videos and launch posts. Nothing here talks to Convex,
Slack, Asana, Google or an agent server.

- **Mac screens** (`index.html`) are the real renderer: `App` and its CSS from `src/renderer`, booted the way
  `src/renderer/src/main.tsx` boots it. `vite.post.config.ts` resolves `convex/react` to `fakeConvex.ts`, which
  answers every query, mutation and action from `fixtures.ts`, and swaps the sidebar's profile picture for a made-up
  face. `clock.ts` freezes the time at Wednesday 4 November 2026, 10:40, and `seed.ts` writes the tabs and display
  settings the app restores, so each screen opens on the right page.
- **Phone screens** (`phone.html`; the phone app isn't part of the open-source release) are hand-built replicas of the phone app's look (glass tab bar, frosted chat bar,
  composer) on `src/shared/tokens.ts`. react-native-web can't draw NativeTabs, the glass bars, SF Symbols or the native
  segmented control, so only the content uses the app's own shared logic (`agentLists`, `captainLine`, `relativeTime`).
- **Sample data** (`fixtures.ts`, `public/media`) is a fictional studio: made-up people, Captains, agent chats, tasks,
  events, art, a short clip and a synth score.

```sh
pnpm post            # dev server on :5175
pnpm post:build      # static bundle in out/post
pnpm typecheck:post
```

Open `?screen=<id>` on `index.html` (Mac, rendered at 1600×1000) or `phone.html` (390×844; no id draws every phone side by side):

| id | screen |
| --- | --- |
| mac-agents | Agents list with an agent chat (image, video, audio outputs) |
| mac-captain | Captain chat with image, video and audio attachments and the audio player |
| mac-inbox | Inbox with a Slack thread open |
| mac-board | Task board |
| mac-calendar | Calendar week |
| mac-flight | In flight panel beside a Captain chat |
| phone-agents | Agents list |
| phone-captain | Captain chat with attachments, audio player and composer |
| phone-canvas | Agent chat with outputs |
| phone-inbox | Inbox |
| phone-tasks | Tasks |
| phone-project-tasks | Orbit launch's tasks, grouped by status, with subtasks |
| phone-calendar | Calendar |

A working agent is caught mid-animation, the same frame on every screen: `working.ts` holds the Mac renderer's own
matrix and shimmer CSS animations at a fixed point of their loops, and the phone replicas draw the app's grid and
letter shimmer at that point. `working.test.ts` fails if the Mac changes those animations, and the phone app's own parity suite does the same for it.

Renders use a headless browser at 2× (Mac) and 3× (phone). The frozen clock and the sample events are local times, so the
screens come out the same in any time zone.
