# Cards: yoji:ship, yoji:ask and yoji:value

An agent can ask you for a decision by putting a card marker in its message. yoji draws a card with buttons for each marker, and a button sends a fixed reply back into the agent's chat as your message. The agent reads that reply like any other message and acts on it.

This page is the spec for agents and for people who write agent prompts. The code that reads markers is `src/shared/ship.ts` and `src/shared/ask.ts`; the card states are in `src/shared/cards.ts`.

**Where cards work.** yoji reads markers in messages from Capy Captains (see [agents.md](agents.md)).

## Markers

A marker is an HTML comment that holds one JSON object:

    <!-- yoji:ship {"repo":"acme/widgets","number":244,"title":"Speaker and seek bar","sha":"abc1234","summary":"Adds a speaker toggle and a seek bar to the player."} -->

    <!-- yoji:ask {"id":"orbit-post","title":"Publish the Orbit post","summary":"The draft is final and the images are in.","options":[{"label":"Publish","reply":"go on orbit-post"},{"label":"Hold","reply":"no on orbit-post"}]} -->

Rules for both kinds:

- The marker starts with `<!--`, then `yoji:ship` or `yoji:ask`, then the JSON, then `-->`. Spaces and line breaks around the JSON are fine.
- Markdown renderers hide HTML comments, so the rest of the message reads normally in other clients. yoji removes the markers from the text it shows, and its Captain chat on the Mac and phone hides any other HTML comment outside code too. The message keeps them, so an app that reads the chat through `capy:view` still finds them.
- A message can hold several markers of both kinds. yoji shows them in order.
- Whitespace inside string fields is collapsed to single spaces, except in a decision's `context`, which keeps its line breaks.
- yoji skips a marker it can't read. When that leaves an agent that is waiting on you with no card, the chat shows the reply box instead, and the deployment's logs (`npx convex logs`) carry a warning with the reason. Check your JSON when a card doesn't appear.

## When a card is open

A card stays open until you answer it, the agent asks it again, or the agent closes it with a marker. A ship card also closes once its pull request lands (see below). yoji reads markers in any message from the agent, a final one included. To have Capy show that it's waiting too, pair the marker with a Capy decision request (see [Capy decision requests](#capy-decision-requests)).

- Once a card completes, its buttons are gone for good, on every device, and it folds to one line: what you chose, **Answered** with a short note of what you said (**Changes requested** on a ship card), **Replaced** when the agent asked it again (**Superseded** when a ship card came back at a new head), or **Closed by** the agent. A ship card whose pull request landed shows **Shipped**, and one closed on GitHub without landing shows **Closed**.
- Only the card's own reply answers it: `ship it on …` or `no on …` for a ship request, one of the options' replies for a decision, or `<ref>: …` naming the decision (from "Other…" or typed). Batch forms also count, and approve every ship request still open above them: a message that starts with "Ship it all", "ship all" or "approve all" (or ends with "and ship all"), or one that approves, ships or merges "them", "these", "those", "both", "all" or "everything" and says it's about the cards or pull requests ("All of the cards you sent, I approve of them"). A question, or "not", "don't", "hold" or "wait" anywhere in it, approves nothing.
- An approval you type answers a ship card too, and it folds to **Approved**. A message that is only an approval ("ship it", "approve", "ok, merge it", "lgtm, ship it") approves the one ship card you haven't written since, when there is exactly one; with two or more open it approves nothing. One that names its pull requests as well ("ship 623", "ship it on #623", "approve owner/name#623 and #624") approves exactly those. Anything more ("ship it after the copy fix") isn't an approval.
- A later message of yours that names a card answers it in your own words, and it folds to **Answered**: its pull request (`owner/name#123`, `#123`, or the PR's link), a decision's `id`, a token in its title that mixes letters and digits (like a Savee ref, `rUCCgF7`), or its title's lead, the words before any "(", ":" or dash, written out in full. The lead's first two words count too when no other open card shares them, so "heat melt looks great" answers "Heat Melt Type primitive (…)". Names are matched without case. A message that names no card ("yes", "looks good") closes nothing, and only your own messages name a card.
- Typed feedback on a ship card answers it too, without naming it, and it folds to **Changes requested** with a short note of what you said. A message counts as feedback on a ship card when it is your first message since that card was asked, and its title and summary share at least two topic words with what you wrote (words of three letters or more, leaving out common ones such as "the", "should" or "ask", and plural endings), strictly more than any other ship card you haven't written since. So "the model selector should sit on the bottom row like Capy" closes "Agents panel beta (Capy model picker)" and leaves a counter fix asked just before it open. A second message in a row, a message about something else, one that shares a single word by chance, or one that fits two cards equally closes nothing. Decision cards don't take feedback this way: name them, or answer `<id>: …`.
- The agent can close a card itself when it got its answer some other way, with a `yoji:close` marker in a later message of its own (see below). The card folds to **Closed by** that agent. Nothing else the agent does closes a card: not a later message about something else, not a final message, and not Capy no longer saying it needs you.
- A message of yours about something else, or an answer to a sibling card, doesn't close a card.
- If the agent asks the same decision again in a later message (the same `id`, or the same pull request), the older card folds to **Replaced** and the newer one is the live one. A ship card asked again with a different `sha` folds to **Superseded**, with "New head <sha> below". An answer you gave before the re-ask stays on the older card, so feedback that led to the new head still shows **Changes requested** there.
- A ship card follows its pull request on GitHub. Once GitHub says it merged, or its squash commit (a first line ending in `(#<number>)`) is on its base branch while GitHub still shows it open or closed, the card shows **Shipped**, whatever was said about it; a merge through the API can land the commit and fail before it marks the pull request merged, and this still catches it. A pull request closed without landing shows **Closed** if the card was still waiting on you or approved. yoji's backend checks only the ship cards a chat shows, when it reads the chat: at most 8 pull requests a read, each again after 2 minutes until it lands, and never once it has. Private repositories need `GITHUB_TOKEN` on the deployment ([self-hosting.md](self-hosting.md#deployment-environment)); public ones work without it. A pull request yoji can't read leaves its card as it is.
- The reply box for Capy's own ask shows only when the agent's newest message carries no card. When it carries one, open or already answered, the cards are the answer, and you can still write in the composer.

## Capy decision requests

Capy's API gives yoji a decision request's key and title, but not its context or options. yoji draws it as a card under the agent's newest message:

- When a `yoji:ask` card has the request's key as its `id` or `key`, yoji shows only that card. Put the request's own JSON in the marker to show it in full (see [yoji:ask](#yojiask)).
- When a ship card in the chat asks for the same pull request, yoji shows only the ship card. They match when the marker's `key` is the request's key, when the request's title names the pull request as `owner/name#244`, or when its title or key names it by repository name and number (`site#244`, `ship-site-244`).
- Otherwise, when the agent's first message after the request lists two to six options, each a list item that opens with a bold label (`1. **Go, personal token** (my pick): only your Captains can use it`), yoji shows those as the request's options. What follows each label is what it does, and the one marked "(my pick)" or "(recommended)" is the recommended one. Each sends `<label> on <key>`. A message from you or another agent between the request and that message turns this off.
- Otherwise a request whose title names one pull request as `owner/name#244` gets Approve and Deny, which send `ship it on owner/name#244` and `no on owner/name#244`, like a ship card. A title that starts with a go word (Ship, Merge, Sync, Deploy, Release, Publish, Approve, Land, Roll out, Run, Start, Launch, Install, Enable) gets Approve and Deny that send `go on <key>` and `no on <key>`. Any other request takes a written answer.
- Open in Capy is a secondary link on every decision card.

Capy's API has no way to answer a decision request, so a tap in yoji sends the reply as your message. The agent then acts on it and withdraws its request in Capy. Every press on one card goes out under the same message key, so a double click or a second press sends one answer.

## yoji:ship

Asks you to approve or deny shipping one pull request.

| Field | Type | Required | Meaning |
| --- | --- | --- | --- |
| `repo` | string | Unless `pr` or `url` names it | The repository as `owner/name`. A GitHub URL to the repository also works. |
| `number` | positive integer | One of `number`, `pr`, `url` | The pull request number. |
| `pr` | number or string | One of `number`, `pr`, `url` | `244`, `"#244"` or `"owner/name#244"`. |
| `url` | string | One of `number`, `pr`, `url` | The pull request's GitHub link, `https://github.com/owner/name/pull/244`. |
| `title` | string | No | The card's title. Defaults to `owner/name#244`. |
| `summary` | string | No | One sentence on what the pull request does. |
| `sha` | string | No | The head commit you're asking about, 7 to 40 hex characters. The card shows the first 7. |
| `key` (or `id`) | string | No | The key of the Capy decision request that asks the same thing, so yoji shows one card for both. |

The marker is skipped when it isn't a JSON object, names no pull request, has a `repo` that isn't `owner/name`, or has fields that name different pull requests. A second marker for the same pull request in one message is ignored.

**What comes back.** Approve sends `ship it on owner/name#244`. Deny sends `no on owner/name#244`. yoji also counts a message you type yourself that starts with either phrase as the answer. Approve means approved, not shipped: the agent still does the merge, and should check that the head commit still matches `sha` first. Once the pull request lands, the card shows **Shipped** by itself, so the agent doesn't need to close it.

## yoji:ask

Asks you to approve something or to choose between options.

| Field | Type | Required | Meaning |
| --- | --- | --- | --- |
| `id` (or `key`) | string | `id` or `title` | A short name for the decision. Default replies name it, so keep it unique within the message. |
| `title` | string | `id` or `title` | The card's title. Defaults to `id`. |
| `summary` | string | No | One or two sentences of context, on one line. |
| `context` | string | No | The decision's context as Markdown, up to 4000 characters. Shown under the options, folded to its opening line or two. A quiet **More** opens all of it, with line breaks, lists and bold as written. Shown instead of `summary`. |
| `options` | array | No | Up to 6 choices. Later ones are dropped. Each is an object, or a bare label string. |
| `options[].label` | string | Yes, per option | The button text. |
| `options[].does` | string | No | What picking this option does, shown on one line under its label. Hovering over it, or touching and holding it on a phone, shows all of it. |
| `options[].reply` | string | No | The exact message the button sends. Defaults to `<label> on <ref>`. |
| `recommended` | number | No | The index of the option the agent recommends. It's shown first, with a Recommended tag. |
| `options[].primary` | boolean | No | Marks the main choice, shown first. Defaults to the first option. `recommended` wins over it. |
| `link` | object | No | For a task done outside yoji, with no `options`: `{"label","url"}`, an `https://` link the card opens. |
| `watching` | string | No | For a task with no `options`: what the agent watches to see it done. The card shows it and offers no Done. |
| `other` | boolean | No | `true` adds an "Other…" choice where you type your own answer. |
| `images` | array | No | Pictures of what's being decided, shown as thumbnails above the options. Up to 6; later ones are dropped. Each is `{"src","alt"}` or a bare `src` string. |
| `options[].image` | object or string | No | A picture of what this option picks, `{"src","alt"}` or a bare `src`. It shows with the option's label under it. |
| `images[].region`, `options[].image.region` | array | No | Shows only part of the picture: `[x, y, w, h]`, fractions of its width and height from its top left. One contact sheet can then stand in for each option's own frame. Values are kept inside the picture; anything else shows the whole picture. |
| `step` | string | No | A short name for the decision's step when it's asked together with others (see below), up to 48 characters. Defaults to `title`. |
| `group` | string | No | Splits the decisions in one message into separate cards: those with the same `group` share a card. Defaults to one card for the whole message. |

`<ref>` is the `id`, or the `title` when there is no `id`.

**Pictures.** A picture only loads from a link yoji can get, so `src` takes one of three forms:

| `src` form | Example | Loads when |
| --- | --- | --- |
| `https://` URL | `https://example.com/cover.png` | Always, straight from the URL. |
| Capy Drive file, `drive://<location>/<path>` (`~/.capy/drive/<location>/<path>` also works) | `drive://user-juniper/renders/launch/cover.png` | The agent attaches **that drive file** to the same message, by its drive path. yoji matches it to the attachment with the same drive location and path (from the message's drive references, else the drive path the file was attached from), else the only one with that path, else the only attachment with that file name. |
| Path of a file attached to the same message | `/home/user/.capy/work/cover-v3.png` or `~/.capy/work/cover-v3.png` | The agent attaches the file from exactly that path in the same message. `~` and the home folder count as the same. Use this for a file that isn't in Drive. |

yoji then loads the picture through Capy's link to that attachment. Those attachments don't show again as files under the message. A copy attached under another name doesn't match: if the marker names `drive://…/cover.png` and the message attaches `~/.capy/work/cover-v3.png`, the picture can't load, so attach the drive file itself, or point `src` at the path you attached. `alt` says what the picture shows; it defaults to the file name.

A picture yoji can't load (a drive file or path with no matching attachment, a dead link) shows a broken-picture mark with its `alt` text, and the card works as usual. A `src` in any other form (`http://`, `data:`, `file://`, a relative path) is left out of the card. A bad picture never makes the marker unreadable. Clicking a thumbnail opens it full size, with the option's name as the caption: on the Mac the arrow keys move between the card's pictures and Esc closes; on the phone you swipe between them and swipe down to close.

Without `options`, the card offers **Approve**, which sends `go on <ref>`, and **Deny**, which sends `no on <ref>`.

A marker with no `options` but a `link` or `watching` is a task: something you do outside yoji. The card shows the link and the watching line. Without `watching` it offers **Done**, which sends `done on <ref>`. With `watching` it offers nothing to press, and the agent closes it once it sees the task done.

When any option has `does`, or one is `recommended`, the card lists the options one per row, each with what it does under its label. The card leads with the title and the options; the context follows them, folded, and the decision's key isn't shown.

**Several decisions in one message.** Two or more `yoji:ask` markers in one message are asked as one card, with a step for each in marker order, so each decision's context and pictures sit right above its options instead of the whole message being read first:

- The card shows how many decisions it holds and how many are answered, then a line for each step: its number and its `step` (else its `title`).
- The current step is open under its line. It shows the `title` when the step has its own name, then its `context` in full, its first picture across the step (a click opens it full size), any other pictures as thumbnails, and its options, each with its own picture small in its row.
- A press sends that option's reply, as on a card of its own. Once it has gone out, the step folds to its line, a check and what you chose, and the next step that waits on you opens.
- A click on any line opens that step: you can answer a later one first, or see what you chose on a decided one, with its context and options. A second click closes it.
- On the Mac, with focus in the card, 1 to 6 pick the open step's options and the left and right arrow keys move between steps.
- Once every step is answered, the card is just their lines.

Markers with different `group` values make separate cards, and a group of one is a card of its own, as before. A message with a single marker shows exactly the card it always did. The prose before the markers is the message's shared introduction; keep each decision's own paragraph in its marker's `context` and its picture in `images`, so they travel with its step.

    Frames for the next three beats are in. Pick one per beat.

    <!-- yoji:ask {"key":"beat-2","step":"Beat 2 · Transcripts","title":"Beat 2: pick a frame","context":"My pick is **3**: a quote lifts out of the waveform.","images":[{"src":"drive://renders/beat-2/sheet.png","alt":"Beat 2, all 10 frames"}],"options":[{"label":"3 Out of the audio","does":"Quote lifts out of the waveform","image":{"src":"drive://renders/beat-2/sheet.png","region":[0.4,0.1,0.2,0.45]}},{"label":"1 Skip to Q&A","does":"Scrubber jumps to the Q&A","image":{"src":"drive://renders/beat-2/sheet.png","region":[0,0.1,0.2,0.45]}}],"recommended":0} -->
    <!-- yoji:ask {"key":"beat-3","step":"Beat 3 · Short interest","title":"Beat 3: pick a frame","context":"My pick is **3**: two tabs of one product.","images":[{"src":"drive://renders/beat-3/sheet.png","alt":"Beat 3, all 10 frames"}],"options":[{"label":"3 Dark-pool tab","does":"Two tabs, one product"},{"label":"8 Back to 2017","does":"The longer history"}],"recommended":0} -->

Older builds of yoji ignore `step`, `group` and `region`, and draw each marker as a card of its own.

**A Capy decision request as a marker.** The fields above match a Capy decision request's own, so an agent can paste the same JSON it gives the request into the marker, with `key`, `title`, `context`, `options` (`label` and `does`), `recommended`, `link` and `watching`:

    <!-- yoji:ask {"key":"orbit-render","title":"Start the Orbit 4K render?","context":"Takes about 40 minutes.\n\n- **Start:** renders tonight\n- **Wait:** renders after the copy fix","options":[{"label":"Start","does":"Renders tonight"},{"label":"Wait","does":"Renders after the copy fix"}],"recommended":0} -->

yoji then shows the whole request on one card, and the request's own card, which has only its title, drops (see [Capy decision requests](#capy-decision-requests)).

The marker is skipped when it isn't a JSON object, has neither `id` nor `title`, has `options` that isn't a list, or lists options none of which has a `label`. Options that repeat an earlier label or reply are dropped. A second marker with the same `id` (or the same title, when there is no `id`) in one message is ignored.

**What comes back.** The chosen option's `reply`, sent as your message. Under "Other…", yoji sends `<ref>: <what you typed>`, and a message you type yourself in that form answers the card too, with or without `other`. A reply that starts with `no on ` shows the card as declined, and any other reply shows it as chosen. yoji matches replies case-insensitively and ignores extra spaces, so a reply you type yourself counts too.

## yoji:value

Asks you for a secret or a one-off value, such as an API token or a key, without the value ever passing through the agent's chat.

    <!-- yoji:value {"id":"orbit-key","title":"Orbit API key","name":"ORBIT_API_KEY","summary":"For the nightly sync.","store":true} -->
    <!-- yoji:value {"id":"agent-reader","title":"New token for the orders feed","name":"ORDERS_FEED_TOKEN","generate":true,"route":"orders-feed"} -->

| Field | Type | Required | Meaning |
| --- | --- | --- | --- |
| `name` | string | Yes | The variable name the value is kept under: a letter or `_`, then letters, digits and `_`. |
| `id` (or `key`) | string | No | A short name for the request. Defaults to `name` as a slug. Replies name it. |
| `title` | string | No | The card's title. Defaults to `name`. |
| `summary` | string | No | One line on what the value is for. |
| `generate` | boolean | No | `true` adds **Generate**, which makes a new random value (32 random bytes, base64url) on the Mac instead of you pasting one. |
| `store` | boolean | No | Save the value in the secret store this build of yoji has. Defaults to `true`. |
| `route` | string | No | Also set the value as the access token of one of the deployment's HTTP routes, by the route token's name (lowercase letters, digits and dashes). Only the value's SHA-256 is sent to the deployment. |

The marker is skipped when it isn't a JSON object, has no valid `name`, has a `route` that isn't a route token name, or names nowhere to put the value (`"store": false` and no `route`). A second marker with the same `id` in one message is ignored.

**Where you answer it.** On the Mac. The card has a masked field (or Generate), says where the value will go, and has **Save** and **Not now**. What you type goes from the field to the Mac app's own process and from there only to the places the card lists: the build's secret store, signed in as you, and, for a `route`, the token's SHA-256 on your deployment. It never goes to the agent, your deployment's database, a log or the chat, and the field is never kept as a draft. The phone shows the card with "Finish this on your Mac" and Not now. A build without a secret store shows that on the card, and can still set route tokens.

The first save to a secret store asks you to sign in to it in your browser, and to say where it saves (its project, environment and path, say). **Change** on the card edits that later. Those settings are kept on the Mac and aren't secret.

**What comes back.** Once the value is placed, the card sends `set on <ref>: saved <name> to <store> and set it as the <route> route token.`, naming where it went and never the value. **Not now** sends `no on <ref>`. Under `<ref>: …` you can answer in your own words. The card folds to **Set**, **Not now** or **Answered**.

The agent doesn't get the value. It gets the note that the value is set, and reads it from wherever its own access lets it (the store, with its own scoped credential), or it never needs the value at all, as with a route token, where the value is only for the callers it was made for.

**With an environment request.** When the agent also asks for the value with a Capy environment request, give the marker the request's key as its `id`. yoji then shows only the value card. Capy's API can't fill in an environment request, so the agent withdraws its request once it reads the reply.

**Route tokens.** A deployment keeps one token per route name in its `routeTokens` table, as a SHA-256 only. Setting one replaces the last. No query a client can call reads them back; only the route's own handler compares a caller's token against it.

## yoji:close

Closes an open card the agent got its answer to some other way, for example when you answered in words that don't name the card. Put it in a later message of the agent's own:

```
<!-- yoji:close {"id":"tasks-width"} -->
<!-- yoji:close {"repo":"lumen/site","number":244} -->
```

`id` names a decision (its `id`, or its title when it had none); `repo` and `number` name a ship request. The card folds to **Closed by** the agent, with when. A marker names one card; use one per card. It closes only cards asked in earlier messages, and never one you already answered. yoji doesn't show the marker, and a message that is only close markers doesn't show at all.

## Writing good cards

- One decision per card. Use `yoji:ask` with options rather than asking several questions in one card.
- Make replies unambiguous to the agent. A fixed reply like `go on orbit-post` is easier for the agent to act on than free text.
- Keep the readable part of the message complete without the cards, so it still makes sense in clients that don't draw them.
