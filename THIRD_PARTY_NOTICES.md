# Third-party notices

yoji is licensed under the Apache License 2.0 (see [LICENSE](LICENSE) and [NOTICE](NOTICE)), except for its name, logo and icons ([TRADEMARKS.md](TRADEMARKS.md)). The Mac app includes the third-party software and assets below. Each one stays under its own license.

The package list at the end is generated, and so is [`licenses/THIRD_PARTY_LICENSES.txt`](licenses/THIRD_PARTY_LICENSES.txt), which holds each listed package's own licence and notice files. To refresh both after a dependency change, run `pnpm notices` after `pnpm install`; the tests fail while either is stale. Everything above the list is written by hand.

The Mac app ships this file, LICENSE, NOTICE, `THIRD_PARTY_LICENSES.txt`, the LGPL-3.0 and GPL-3.0 texts and both font licences in `yoji.app/Contents/Resources/licenses/`, and shows them under **yoji › Acknowledgements**.

Every download also ships `resources/backend`, the Convex functions and the packages yoji uses to set itself up on a Convex deployment from a deploy key. Those packages are listed under "Shipped in resources/backend" below. With esbuild comes its binary for the computer the app was built for, the `@esbuild/<platform>` package (for example `@esbuild/darwin-arm64` or `@esbuild/win32-x64`), Copyright (c) 2020 Evan Wallace, under the same MIT License as esbuild.

## Fonts

| Font | Files | Copyright | License |
| --- | --- | --- | --- |
| Inter | `src/renderer/src/assets/fonts/InterVariable.woff2` | Copyright (c) 2016 The Inter Project Authors (<https://github.com/rsms/inter>) | SIL Open Font License 1.1. Full text in [`Inter-OFL.txt`](src/renderer/src/assets/fonts/Inter-OFL.txt) |
| Geist Mono | `src/renderer/src/assets/fonts/GeistMonoVariable.woff2` | Copyright 2024 The Geist Project Authors (<https://github.com/vercel/geist-font>) | SIL Open Font License 1.1. Full text in [`GeistMono-OFL.txt`](src/renderer/src/assets/fonts/GeistMono-OFL.txt) |

Both fonts are bundled unmodified.

## Icons: lucide-react

yoji draws its project icons and the Settings gear with [Lucide](https://lucide.dev) (`lucide-react`), Copyright (c) 2026 Lucide Icons and Contributors, under the ISC License. Its license text is in the package and at <https://github.com/lucide-icons/lucide/blob/main/LICENSE>.

## Third-party marks

The logos of the services and model companies yoji connects to are in `src/shared/brands`, unchanged from each company's published logo. They belong to their owners and aren't licensed under the Apache License 2.0. [TRADEMARKS.md](TRADEMARKS.md#third-party-marks) lists them and says how yoji uses them.

## Icons and images drawn for yoji

yoji's own marks, the app icon, the menu bar glyph and the blossom, were made for yoji and are Firecrawl's trademarks. They aren't licensed under the Apache License 2.0. [TRADEMARKS.md](TRADEMARKS.md) says what you may do with them and what a fork you publish replaces:

| What | Files |
| --- | --- |
| App icon (the blossom on the pink squircle) | `resources/icon.png`, `resources/icon.icns`, `resources/icon.ico`, `resources/icons/`, `src/renderer/src/assets/app-icon.png`, `src/renderer/src/assets/logo.png`, `mobile/assets/images/icon.png` |
| Menu bar glyph | `resources/trayGlyph.png`, `resources/trayGlyph@2x.png`, `docs/trayGlyph.svg` |
| yoji Agent's blossom mark | `src/shared/agentMark.ts`, `src/renderer/src/AgentMark.tsx`, `src/renderer/src/PetalLoader.tsx`, `convex/flower.ts`, `mobile/assets/agent-mark*.png` |

Everything else yoji draws was made for yoji and is part of yoji under the Apache License 2.0:

| What | Files |
| --- | --- |
| The Agents grid | `GridIcon` in `src/renderer/src/agentsUi.tsx` |
| The neutral agent glyph | `src/renderer/src/assets/agent-glyph.svg` |
| The line icons drawn inline in the app (status, priority, toolbar, Inbox, Documents, Captains, Settings and others) | `src/renderer/src/icons.tsx` and the components that draw them |
| Yoji Post sample media: the made-up people's avatars, the Orbit art, the app-icon contact sheet, the clip and the score | `post/public/media/`, generated for a fictional studio (provenance below) |

### Yoji Post sample media

Every file in `post/public/media/` was added on 2026-10-31 in commit `e5c3385c`, which introduced Yoji Post, and none has changed since. They were drawn with code by a one-off script that wasn't committed: none comes from a photo, a stock library or an image, video or music model.

| Files | Made with |
| --- | --- |
| `faces/dev.png`, `faces/ines.png`, `faces/lena.png`, `faces/mara.png`, `faces/sol.png`, `faces/theo.png` | SVG (an initial on a gradient, 256 x 256) rasterised in headless Chromium through Playwright. The PNGs carry no metadata. |
| `app-icons.png`, `orbit-keyart.png`, `orbit-moodboard.png`, `orbit-storyboard.png` | SVG (gradients, circles and rings, 1600 x 1000) rasterised in headless Chromium through Playwright. The PNGs carry no metadata. |
| `orbit-launch.mp4` | FFmpeg 6.1: a 6 s slow zoom on `orbit-keyart.png` under an animated gradient, encoded with libx264 (the file's encoder tags read Lavf60.16.100 and libx264). |
| `orbit-score-v1.m4a` | FFmpeg 6.1: 24 s of sine tones synthesised with `aevalsrc` (an A major chord pulsing at 92 BPM), encoded as AAC (encoder tag Lavf60.16.100). |

## PDF.js: pdfjs-dist

The document viewer uses [pdfjs-dist](https://github.com/mozilla/pdf.js), Mozilla's PDF.js, under the Apache License 2.0. Its license text is in the package and at <https://www.apache.org/licenses/LICENSE-2.0>.

## heic-to (LGPL-3.0)

yoji converts HEIC and HEIF photos you attach to JPEG with [heic-to](https://github.com/hoppergee/heic-to), © Hopper Gee, licensed under the GNU Lesser General Public License, version 3 or later. heic-to is a WebAssembly build of [libheif](https://github.com/strukturag/libheif) with the [libde265](https://github.com/strukturag/libde265) decoder, both also under LGPL-3.0.

How yoji uses it: `src/renderer/src/attachFiles.tsx` loads `heic-to/csp` with a dynamic `import()`. The build puts heic-to in a chunk of its own, `out/renderer/assets/heic-to-<hash>.js`, which loads only when you attach a HEIC or HEIF file. yoji does not modify heic-to.

What the LGPL asks of anyone who ships a yoji build, and how yoji meets it:

1. **Notice.** Say that the app uses heic-to and that heic-to is under the LGPL. This section does that, and it ships with the source.
2. **License texts.** Provide the LGPL-3.0 text and the GPL-3.0 text it builds on. Both are in this repository, [`licenses/LGPL-3.0.txt`](licenses/LGPL-3.0.txt) and [`licenses/GPL-3.0.txt`](licenses/GPL-3.0.txt) (also at <https://www.gnu.org/licenses/lgpl-3.0.txt> and <https://www.gnu.org/licenses/gpl-3.0.txt>), and the Mac app ships both in `Contents/Resources/licenses/` and shows them under yoji › Acknowledgements. The release workflow fails if either is missing from the app.
3. **Source of the library.** heic-to's source is at <https://github.com/hoppergee/heic-to> (the exact version is pinned in `package.json` and listed below). libheif's and libde265's sources are at the links above.
4. **Replacing the library.** You must be able to run yoji with a modified or different heic-to. yoji's complete source is in this repository, so you can:
   1. Point `heic-to` in `package.json` at your version (a version number, a git URL, or a local path such as `file:../heic-to`), or add an `overrides` entry for it in `pnpm-workspace.yaml`.
   2. Run `pnpm install`, then `pnpm build:mac` (see [Build the Mac app yourself](README.md#build-the-mac-app-yourself)).

   The new build loads your heic-to in place of the original. Your version needs to keep the `heicTo({ blob, type, quality })` function that `attachFiles.tsx` calls.

## Electron and Chromium

The Mac app runs on [Electron](https://github.com/electron/electron) (MIT), which includes Chromium and other open-source components. Their licenses come with every Electron build, in the `LICENSE` and `LICENSES.chromium.html` files of the Electron distribution.

## Packages

These packages ship in the Mac app. The first table is every production dependency. The second lists packages that `package.json` keeps under devDependencies because the build bundles them into the app.

<!-- notices:start -->

### Production dependencies (85)

| Package | Version | License | Source |
| --- | --- | --- | --- |
| @floating-ui/core | 1.8.0 | MIT | <https://github.com/floating-ui/floating-ui> |
| @floating-ui/dom | 1.8.0 | MIT | <https://github.com/floating-ui/floating-ui> |
| @floating-ui/utils | 0.2.12 | MIT | <https://github.com/floating-ui/floating-ui> |
| @tiptap/core | 3.35.1 | MIT | <https://github.com/ueberdosis/tiptap> |
| @tiptap/extension-blockquote | 3.35.1 | MIT | <https://github.com/ueberdosis/tiptap> |
| @tiptap/extension-bold | 3.35.1 | MIT | <https://github.com/ueberdosis/tiptap> |
| @tiptap/extension-bubble-menu | 3.35.1 | MIT | <https://github.com/ueberdosis/tiptap> |
| @tiptap/extension-bullet-list | 3.35.1 | MIT | <https://github.com/ueberdosis/tiptap> |
| @tiptap/extension-code | 3.35.1 | MIT | <https://github.com/ueberdosis/tiptap> |
| @tiptap/extension-code-block | 3.35.1 | MIT | <https://github.com/ueberdosis/tiptap> |
| @tiptap/extension-document | 3.35.1 | MIT | <https://github.com/ueberdosis/tiptap> |
| @tiptap/extension-dropcursor | 3.35.1 | MIT | <https://github.com/ueberdosis/tiptap> |
| @tiptap/extension-floating-menu | 3.35.1 | MIT | <https://github.com/ueberdosis/tiptap> |
| @tiptap/extension-gapcursor | 3.35.1 | MIT | <https://github.com/ueberdosis/tiptap> |
| @tiptap/extension-hard-break | 3.35.1 | MIT | <https://github.com/ueberdosis/tiptap> |
| @tiptap/extension-heading | 3.35.1 | MIT | <https://github.com/ueberdosis/tiptap> |
| @tiptap/extension-horizontal-rule | 3.35.1 | MIT | <https://github.com/ueberdosis/tiptap> |
| @tiptap/extension-image | 3.35.1 | MIT | <https://github.com/ueberdosis/tiptap> |
| @tiptap/extension-italic | 3.35.1 | MIT | <https://github.com/ueberdosis/tiptap> |
| @tiptap/extension-link | 3.35.1 | MIT | <https://github.com/ueberdosis/tiptap> |
| @tiptap/extension-list | 3.35.1 | MIT | <https://github.com/ueberdosis/tiptap> |
| @tiptap/extension-list-item | 3.35.1 | MIT | <https://github.com/ueberdosis/tiptap> |
| @tiptap/extension-list-keymap | 3.35.1 | MIT | <https://github.com/ueberdosis/tiptap> |
| @tiptap/extension-ordered-list | 3.35.1 | MIT | <https://github.com/ueberdosis/tiptap> |
| @tiptap/extension-paragraph | 3.35.1 | MIT | <https://github.com/ueberdosis/tiptap> |
| @tiptap/extension-placeholder | 3.35.1 | MIT | <https://github.com/ueberdosis/tiptap> |
| @tiptap/extension-strike | 3.35.1 | MIT | <https://github.com/ueberdosis/tiptap> |
| @tiptap/extension-table | 3.35.1 | MIT | <https://github.com/ueberdosis/tiptap> |
| @tiptap/extension-task-item | 3.35.1 | MIT | <https://github.com/ueberdosis/tiptap> |
| @tiptap/extension-task-list | 3.35.1 | MIT | <https://github.com/ueberdosis/tiptap> |
| @tiptap/extension-text | 3.35.1 | MIT | <https://github.com/ueberdosis/tiptap> |
| @tiptap/extension-underline | 3.35.1 | MIT | <https://github.com/ueberdosis/tiptap> |
| @tiptap/extensions | 3.35.1 | MIT | <https://github.com/ueberdosis/tiptap> |
| @tiptap/pm | 3.35.1 | MIT | <https://github.com/ueberdosis/tiptap> |
| @tiptap/react | 3.35.1 | MIT | <https://github.com/ueberdosis/tiptap> |
| @tiptap/starter-kit | 3.35.1 | MIT | <https://github.com/ueberdosis/tiptap> |
| @tiptap/suggestion | 3.35.1 | MIT | <https://github.com/ueberdosis/tiptap> |
| @types/react | 19.3.3 | MIT | <https://github.com/DefinitelyTyped/DefinitelyTyped> |
| @types/react-dom | 19.3.0 | MIT | <https://github.com/DefinitelyTyped/DefinitelyTyped> |
| @types/use-sync-external-store | 0.0.6 | MIT | <https://github.com/DefinitelyTyped/DefinitelyTyped> |
| argparse | 2.0.1 | Python-2.0 | <https://github.com/nodeca/argparse> |
| builder-util-runtime | 9.7.0 | MIT | <https://github.com/electron-userland/electron-builder> |
| csstype | 3.2.3 | MIT | <https://github.com/frenic/csstype> |
| debug | 4.4.3 | MIT | <https://github.com/debug-js/debug> |
| electron-updater | 6.8.11 | MIT | <https://github.com/electron-userland/electron-builder> |
| fast-equals | 5.4.4 | MIT | <https://github.com/planttheidea/fast-equals> |
| fs-extra | 10.1.0 | MIT | <https://github.com/jprichardson/node-fs-extra> |
| graceful-fs | 4.2.11 | ISC | <https://github.com/isaacs/node-graceful-fs> |
| has-flag | 4.0.0 | MIT | <https://github.com/sindresorhus/has-flag> |
| heic-to | 1.6.7 | LGPL-3.0 | <https://github.com/hoppergee/heic-to> |
| js-yaml | 4.3.2 | MIT | <https://github.com/nodeca/js-yaml> |
| jsonfile | 6.2.1 | MIT | <https://github.com/jprichardson/node-jsonfile> |
| lazy-val | 1.0.5 | MIT | <https://github.com/develar/lazy-val> |
| linkifyjs | 4.3.3 | MIT | <https://github.com/nfrasser/linkifyjs> |
| lodash.escaperegexp | 4.1.2 | MIT | <https://github.com/lodash/lodash> |
| lodash.isequal | 4.5.0 | MIT | <https://github.com/lodash/lodash> |
| lucide-react | 1.86.0 | ISC | <https://github.com/lucide-icons/lucide> |
| marked | 18.4.0 | MIT | <https://github.com/markedjs/marked> |
| ms | 2.1.3 | MIT | <https://github.com/vercel/ms> |
| orderedmap | 2.1.1 | MIT | <https://github.com/marijnh/orderedmap> |
| pdfjs-dist | 6.5.438 | Apache-2.0 | <https://github.com/mozilla/pdf.js> |
| prosemirror-changeset | 2.4.4 | MIT | <https://code.haverbeke.berlin/prosemirror/prosemirror-changeset> |
| prosemirror-commands | 1.7.2 | MIT | <https://code.haverbeke.berlin/prosemirror/prosemirror-commands> |
| prosemirror-dropcursor | 1.8.4 | MIT | <https://code.haverbeke.berlin/prosemirror/prosemirror-dropcursor> |
| prosemirror-gapcursor | 1.4.1 | MIT | <https://github.com/prosemirror/prosemirror-gapcursor> |
| prosemirror-history | 1.5.1 | MIT | <https://code.haverbeke.berlin/prosemirror/prosemirror-history> |
| prosemirror-inputrules | 1.5.1 | MIT | <https://github.com/prosemirror/prosemirror-inputrules> |
| prosemirror-keymap | 1.2.3 | MIT | <https://github.com/prosemirror/prosemirror-keymap> |
| prosemirror-model | 1.25.12 | MIT | <https://code.haverbeke.berlin/prosemirror/prosemirror-model> |
| prosemirror-schema-list | 1.5.1 | MIT | <https://github.com/prosemirror/prosemirror-schema-list> |
| prosemirror-state | 1.4.4 | MIT | <https://github.com/prosemirror/prosemirror-state> |
| prosemirror-tables | 1.8.5 | MIT | <https://github.com/ProseMirror/prosemirror-tables> |
| prosemirror-transform | 1.12.2 | MIT | <https://code.haverbeke.berlin/prosemirror/prosemirror-transform> |
| prosemirror-view | 1.42.6 | MIT | <https://code.haverbeke.berlin/prosemirror/prosemirror-view> |
| react | 19.3.1 | MIT | <https://github.com/react/react> |
| react-dom | 19.3.1 | MIT | <https://github.com/react/react> |
| rope-sequence | 1.3.4 | MIT | <https://github.com/marijnh/rope-sequence> |
| sax | 1.6.1 | BlueOak-1.0.0 | <https://github.com/isaacs/sax-js> |
| scheduler | 0.28.0 | MIT | <https://github.com/react/react> |
| semver | 7.7.4 | ISC | <https://github.com/npm/node-semver> |
| supports-color | 7.2.0 | MIT | <https://github.com/chalk/supports-color> |
| tiny-typed-emitter | 2.1.0 | MIT | <https://github.com/binier/tiny-typed-emitter> |
| universalify | 2.0.1 | MIT | <https://github.com/RyanZim/universalify> |
| use-sync-external-store | 1.7.0 | MIT | <https://github.com/react/react> |
| w3c-keyname | 2.2.8 | MIT | <https://github.com/marijnh/w3c-keyname> |

### Bundled from devDependencies (4)

| Package | Version | License | Source |
| --- | --- | --- | --- |
| convex | 1.51.0 | Apache-2.0 | <https://github.com/convex/convex-backend> |
| react | 19.3.1 | MIT | <https://github.com/react/react> |
| react-dom | 19.3.1 | MIT | <https://github.com/react/react> |
| scheduler | 0.28.0 | MIT | <https://github.com/react/react> |

### Shipped in resources/backend (22)

| Package | Version | License | Source |
| --- | --- | --- | --- |
| @auth/core | 0.41.3 | ISC | <https://github.com/nextauthjs/next-auth> |
| @convex-dev/auth | 0.0.98 | Apache-2.0 | <https://github.com/convex/convex-auth> |
| @oslojs/asn1 | 1.0.0 | MIT | <https://github.com/oslo-project/asn1> |
| @oslojs/binary | 1.0.0 | MIT | <https://github.com/oslo-project/binary> |
| @oslojs/crypto | 1.0.1 | MIT | <https://github.com/oslo-project/crypto> |
| @oslojs/encoding | 1.1.0 | MIT | <https://github.com/oslo-project/encoding> |
| @panva/hkdf | 1.2.1 | MIT | <https://github.com/panva/hkdf> |
| convex | 1.51.0 | Apache-2.0 | <https://github.com/convex/convex-backend> |
| cookie | 1.1.1 | MIT | <https://github.com/jshttp/cookie> |
| esbuild | 0.27.0 | MIT | <https://github.com/evanw/esbuild> |
| is-network-error | 1.3.2 | MIT | <https://github.com/sindresorhus/is-network-error> |
| jose | 5.10.0 | MIT | <https://github.com/panva/jose> |
| jwt-decode | 4.0.0 | MIT | <https://github.com/auth0/jwt-decode> |
| lucia | 3.2.2 | MIT | <https://github.com/pilcrowOnPaper/lucia> |
| oauth4webapi | 3.8.8 | MIT | <https://github.com/panva/oauth4webapi> |
| path-to-regexp | 6.3.0 | MIT | <https://github.com/pillarjs/path-to-regexp> |
| preact | 10.24.3 | MIT | <https://github.com/preactjs/preact> |
| preact-render-to-string | 6.5.11 | MIT | <https://github.com/preactjs/preact-render-to-string> |
| prettier | 3.9.9 | MIT | <https://github.com/prettier/prettier> |
| server-only | 0.0.1 | MIT | <https://reactjs.org/> |
| unpdf | 3.0.0 | MIT | <https://github.com/unjs/unpdf> |
| ws | 8.23.1 | MIT | <https://github.com/websockets/ws> |

<!-- notices:end -->
