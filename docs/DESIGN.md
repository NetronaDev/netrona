# Design

**Direction.** Infrastructure product for builders and DeFi users on Robinhood Chain, feeling precise, technical and calm, built from a light paper surface with ink-dark bands, memorable for the live protocol graph drawn from the registry. Reference for density and tone: omnitide.trade (light, data-dense, mono eyebrows), with its own palette and type so the two never look alike.

## Tokens (`web/app/globals.css`, the only place for colours)
| Token | Value | Use |
|---|---|---|
| `--bg` / `--bg-deep` | `#f4f5f7` / `#eceef2` | page / table heads |
| `--card` / `--raised` | `#ffffff` / `#e9ecf1` | surfaces / chips |
| `--text`, `--text-2`, `--text-3` | `#0d1220`, `#4a5163`, `#5d6475` | body, secondary, meta (all ≥ 4.5:1 on bg) |
| `--line`, `--line-strong` | ink at 9% / 17% | borders |
| `--ink`, `--ink-2`, `--ink-3` | `#0a0e17`, `#121826`, `#1b2232` | dark bands, primary dark buttons |
| `--accent`, `--accent-ink`, `--accent-bright`, `--accent-tint` | `#c2410c`, `#9a3412`, `#ff6b2c`, `#fff0e8` | primary actions, live route, focus |
| `--up`, `--down`, `--warn`, `--info` | green, red, amber, blue | states only, never decoration |

Protocol colours in graphs: the `/graph` stage uses the `--graph-*` tints (see Graph below); the hero graph keeps line-strong lines with accent routes.

**Type.** Geist (UI), Geist Mono (numbers, addresses, eyebrows), Saira Condensed uppercase (`.display`) for headings. Numbers use `.num` (tabular).
**Radius.** 6 to 8px controls, 12px cards, 16px bands.

**Motion** (tokens in `globals.css`: `--ease-out`, `--ease-spring` soft overshoot, `--dur-fast` 180ms, `--dur-enter` 420ms, `--dur-reveal` 700ms, `--rise` 16px, `--reveal-rise` 40px). Owner asked for motion that is clearly felt (2026-11-29); it still never touches numbers:
- Page entrance: `app/template.tsx` wraps every page in `.page-enter` (16px rise + fade). Its fill mode must stay `backwards`: a filled animation keeps a stacking context and traps fixed dialogs under the sticky header.
- `.stagger`: children rise 24px one after another (70ms apart). Used on the hero copy, stat strips, entry cards, the explorer list, portfolio groups, the templates dialog.
- `.reveal` (one block) and `.reveal-stagger` (children ripple in, each later in the scroll) use CSS scroll timelines; browsers without them show content at once. `.reveal-stagger` children fill `backwards`, so a child's own hover transform works once revealed. Never put `.reveal` on an element with a hover transform.
- Dialogs `.dialog-in` (20px, scale from 0.95), drawers `.drawer-in` (64px from the right), menus `.menu-drop` (12px).
- Signature: the hero graph draws itself from the registry (1.4s `.draw-in` lines, `.pop-in` nodes with a spring from 0.4), then the flagship route keeps flowing (`.flow-dash`). It is the real registry, not decoration.
- Feedback: `.btn` press 0.96, primary and dark buttons lift 1px on hover, `.card-link` lifts 5px with a spring and a large shadow, `.arrow` nudges 5px; result swaps use `.fade-in` keyed by input.
- Never animate numbers, balances or quotes. Everything above is off with `prefers-reduced-motion`.

**Buttons.** `.btn` + `.btn-primary` (accent, one per view), `.btn-secondary` (card + line), `.btn-dark` (ink); `.btn-sm` for 36px. Main mobile actions keep 44px.

## Components
- `PageHeader`, `StatusPill` (Executable / Read only / Discovered · unsupported / Not live), `ComingSoon` (`web/components/ui.tsx`).
- `TokenIcon`, `ProtocolIcon` (real logos where present, lettered tile otherwise, never a broken image).
- `HeroGraph` (server SVG from the registry) with `LiveLayer` on top: real events of the last minute from `/api/v1/activity`, replayed in block order as a pulse travelling token in, protocol, token out (at most 12 per 10 s poll, sampled evenly; a ring on the protocol). `LiveTicker` under the hero buttons: head block, event count and real seconds of the window, count per protocol with its logo, and the event the graph is showing (amounts only when the token's decimals are known), linked to the explorer. The line changes at most every 2.5 s. One shared poll every 10 s, only while the tab is visible; no pulses with reduced motion.
- `HeroExplorer` + `RouteLayer` ("Try a route · no wallet"): graph tokens with known decimals are buttons (tap or Enter). First pick is From, second is To, a third starts over; From/To selects and an amount field under the graph do the same. The best executable route from `/api/v1/routes` is drawn along the graph (glow, flowing dash, a dot travelling the path; no dot with reduced motion), the flagship route hides and live pulses dim. Result: amount out, venues with the middle token, "best of N", quote block, "Build this" to the composer. Protocol pills ignore pointer events so they never cover a token.
- `RouteProbe` (live quote, no wallet), `GraphView` (React Flow + path finder), `LiveMarkets` (client live state with retry).
- Composer is a workspace, not a page: no footer (`FooterGate`), and from 1024px it fills the window under the nav (`100dvh - 57px`); the page never scrolls, only the side panels do (`panel-scroll`, thin bar, `overscroll-behavior: contain`). From 1280px: left panel (steps to add with their hints, then "This workflow", every step in order with an error or warning dot, one click selects it and centres it on the canvas), canvas edge to edge, right panel (a "Fix before simulating" list when there are errors, the inspector, Checks). 1024 to 1279px: the add strip sits above the canvas. Phones: toolbar, add strip, canvas (62dvh), inspector, stacked; the status shows as an icon. Every issue is a button that opens its step. The toolbar status ("Fix 1 issue to simulate") opens the first issue. React Flow keeps its own node copy so a dragged block follows the pointer.
- Review drawer (Simulate): header with an X (Escape or a click outside closes it, never while sending); outcome card first ("You put in" big amount with logo, "You receive at least" per branch with expected beside it, or "A Morpho Blue lending position"), then status chips (Simulation passed / failed / Connect to simulate, steps and transactions, quote block or "quote expired"); "How it runs": one row per step in plain words ("Swap on Uniswap V3", "Deposit into vault") with its protocol logo and amount in and out, the pool, minimum, protocol fee and full description behind a Details toggle; "Costs and limits" as a 2 by 2 grid plus exact approvals; "What you sign": numbered transactions with simulated gas or the live status and tx link, balance changes. The action (Connect, Switch network, Quote again, "Confirm in your wallet" when the wallet batches calls (EIP-5792), else Sign N transactions) sits in a footer that never scrolls away, with the quote countdown.
- `ConnectButton` (EIP-6963, picker when several wallets, network switch).
- No network chip in the header or mobile menu: the chain name is in the title. `ConnectButton` shows "Switch to Robinhood Chain" only while the connected wallet is on another chain.
- `CopyButton`: small copy control for addresses ("Copied" / "Select and copy").
- `CodeBlock`: dark sample with a Copy button ("Copied", or "Select and copy" when the clipboard is blocked).
- Nav: active link has an accent underline and `aria-current`; mobile menu drops in, closes on Escape and on navigation, ends with chain status and "Open the composer"; skip link to `#main`.

- Basket picker (`components/features/basket-view.tsx`): token toggle tiles (max 4), amount field, whole-percent split that must total 100, then the composer's review drawer. Says plainly how many transactions it takes.

- Say it (`components/features/{say-view,say-plan}.tsx`): one centred column. A single sentence box (Enter sends, Shift+Enter breaks the line), three example cards that fill and send in one tap, then three steps. The answer replaces the examples: an editable amount, a split bar, one card per branch, Review and simulate (the composer link carries the amount). Under the amount: the connected wallet's balance read in the browser (`use-say-balance.ts`) with Max, which keeps gas aside for ETH; a failed read says so. A refusal offers to change the sentence or build by hand.

- Wallet tools (`components/features/{ladder,allowances,earnings}-view.tsx`): `ConnectFirst` before a wallet, rows in one bordered card. Slow chain reads say what is being read and show results as they arrive; a figure that cannot be explained reads "Not computed", never zero.

## States
| Surface | Loading | Empty | Error | Stale |
|---|---|---|---|---|
| Route probe / path finder | skeleton | "No executable path…" | "The chain could not be read." | block number shown with every quote |
| Protocol markets | skeleton per cell | "No markets indexed" | banner + retry ×3 | live block shown |
| Composer review | "Quoting every step on chain…" | n/a | issues list + Try again | quote > 3 min: "Quote again" with a one-line reason replaces Sign; a "Quote valid for m:ss" countdown under Sign; never during an execution |
| Transactions | waiting · confirm in wallet · pending · confirmed · failed · not sent | | rejected / reverted in plain words | |
| Portfolio | skeleton | "Nothing found…" + composer link | message | block shown |
| Try a route (Home) | two skeleton lines | "No route returned a quote right now." or the API reason | "The chain could not be read. Try again." | quote block shown |
| Live ticker (Home) | two skeleton lines, height reserved | counts of 0 are not listed | "Live activity could not be read. Retrying." (retry every 5 s, counts cleared) | head block and window seconds shown |

## Copy glossary
- **Workflow**: a saved chain of steps. **Branch**: one share of the input. **Step / block**: one action.
- **Executable** (an adapter can build it and the market is funded), **Read only**, **Discovered**, **Theoretical / Not live**.
- **Step by step** (stepwise) vs **One transaction** (atomic). **Minimum** (never "guaranteed"). **Simulation** (never "guarantee").
- **Rule** (an automation), **Run** (one execution of it), **Minimum per run** (never "price guarantee"), **Budget** (amount per run times runs), **Run now**, **Cancel and clear the allowance**.
- **Publish**, **Fork**, **Withdraw** (marketplace). **Community**, **Tested**, **Maintained** (adapter tiers). **Executes on the router** (on the allow-list).
- **Borrow** against **collateral**, **Repay**, **liquidation LTV** (never "safe LTV").
- **Add liquidity**, **Range** (full range or plus/minus a percent of the current price), **In range, earning fees** / **Out of range, not earning**, **Fees to collect**, **Collect fees**, **Withdraw** (a share), **Close and withdraw** (all, burns the position).
- No em or en dashes, no "testnet", no "unaudited", no admin-power lists.

## Assets
- Logo: code-drawn mark (`brand.tsx`), favicon `web/public/icon.svg`.
- Token logos: `web/public/tokens/*`. Each is a finished round badge (brand colour circle, white mark): ETH, TSLA, NVDA, AAPL, GOOGL, META, PLTR, QCOM, COIN, AMD, INTC, MSTR, SPCX from simple-icons 16.39.0 (CC0) with their brand hex; AMZN and MSFT full-colour marks on white; USDG png from globaldollar.com. No mark found for SPY, QQQ, MU, ORCL, GME: lettered tile. CREDIT keeps its lettered tile: Orbio publishes no CREDIT mark, and the Orbio orb would make CREDIT look like ORBIO. Lettered tiles take a fixed tint per token (`--tile-N-*`). Orbio agent tokens KIVO, ORBANCY, MVA, OCTIO use the image each launch shows on its Pons page (ponsfamily.com/launchpad/<address>; IPFS, Pons logo store, Orbio agent-images), scaled to 128 px PNG on 2026-12-20. OCAT has none (Pons draws a generated pattern) and YASHMODE's image is a photo of a person, so it keeps the lettered tile too.
- Protocol logos: `web/public/protocols/*`, rounded tiles. Uniswap (Uniswap/brand-assets on GitHub), Morpho (brand.morpho.org symbol), Wrapped Ether (ETH mark), All Robinhood Projects (Robinhood feather on its lime). Delta (the pixel delta from deltaliquidity.app/icon.svg, on Delta's own #0a0b0b; the light-scheme variant dropped because the tile is always dark). Every downloaded SVG was checked for scripts, handlers and external links before use. `ProtocolIcon` matches by name; unknown protocols get the lettered tile.
- OG image: `web/app/opengraph-image.tsx` (generated).
- Icons: one set, Lucide (`lucide-react`, ISC licence), stroke 1.75 (`STROKE` in `web/components/icons.tsx`). Icons name an action or a tool; logos name a token, protocol or chain. Never mix the two for the same thing.
  - Actions (`ACTION_ICON`, `ActionIcon` tile): swap ArrowLeftRight, deposit Vault, withdraw ArrowUpFromLine, supply HandCoins, borrow ArrowDownToLine, repay Undo2, add liquidity Droplets, condition Split, monitor Eye, notify Bell. Used in composer step blocks, the empty-canvas card and step nodes.
  - Workflow steps on Home (`STEP_ICON`): Discover Radar, Compose Blocks, Simulate FlaskConical, Sign PenLine, with the step number as a small badge.
  - UI: ArrowRight (`Arrow`), ArrowUpRight (`ExternalIcon`), Menu/X, ChevronDown; Developers entries Braces (API), Package (SDK), Bot (MCP), Plug (adapter); portfolio wallet group Wallet; any ERC-4626 vault Vault on ink.
- Chain mark: Robinhood feather (`CHAIN_LOGO`, same file as the stock tokens) in the chain status pill (with the live dot on its corner) and the footer "Built on Robinhood Chain".
- Logos in place of text: hero graph token circles and protocol pills, composer step nodes (the protocol a step acts on, or for a best-route swap the token it ends in).
- Wallet icons come from each wallet itself (EIP-6963 `info.icon`); none are bundled.
- Placeholders: lettered tiles for protocols and tokens without a mark.

## Redesign, page by page (started 2026-11-29)
Same brand, palette, type and logo. Goal: tidier screens, clear next steps, state-change motion. One page per stage, owner reviews each.
1. Done: shell (nav, chain status, buttons, page entrance) and Home.
2. Done: Composer.
   - Toolbar: name, then Templates, File menu (save, duplicate, share link, export, import, publish, automate), status text, and Simulate as the one primary action. When Simulate is disabled the reason is next to it ("Fix 1 issue to simulate"; on phones a line under the toolbar links to Checks).
   - Layout: palette is a chip strip above the canvas below 1280px and a column at 1280px+; from 1024px the inspector and Checks sit beside the canvas (sticky). On phones the inspector follows the canvas and the page scrolls to it after adding or picking a step.
   - Canvas: left to right on wide screens, top to bottom under 640px (one column per branch); it re-fits smoothly when steps are added or removed; skeleton until the starting workflow is ready (no "Untitled workflow" flash); blank workflow shows a "Start with a step" card with three steps and a link to templates.
   - Templates gallery (dialog): registry-built templates, blank workflow, and workflows saved in this browser. Opens from the toolbar, the empty card, or `/composer?templates=1` (footer link). `/composer?template=<id>` opens one directly.
   - Review drawer slides in from the right. Toasts appear at the bottom centre.
3. Done: Graph (redesigned 2026-11-30).
   - Page: compact header with four live stats from the registry (tokens, protocols, links, executable links; 2x2 on phones), then a dark stage (`.gv-stage`: ink with a soft accent glow and the ink grid) beside a 360px side panel. The stage fills the window height on wide screens (68dvh on phones).
   - Stage: tokens are logo orbs with the symbol under them; ETH, WETH and USDG are larger hubs with a glow in the middle of the swap view. Dashed guide rings move with the graph. Lines use the graph tints (`--graph-v3` orange, `--graph-v4` pink, `--graph-vaults` green, `--graph-blue` blue, `--graph-weth` violet, `--graph-other` grey); a pair served by several protocols is light grey; dashed is read only. Overlays: Swaps/Positions switch and protocol filters on top (one scrolling row), a readout of the hovered or picked token (links, protocols) or the legend at the bottom left, zoom and reset at the bottom right. The fit leaves room for the overlays (more on phones).
   - Views: Swaps (stocks on a ring, hubs in the middle) and Positions (all tokens on the ring, liquidity, vault and lending positions in the middle). Switching moves the same nodes, so they glide to their new place.
   - Hover or tap a node: its lines light up with a flowing dash, the rest dims. Hover, focus and the route reach the nodes through React context; the node list React Flow holds only changes when positions do. Rebuilding nodes on hover made React Flow measure them again and hid every node for a frame (the blink the owner saw), and replacing them before the first measure lost the line anchors.
   - Find a path: swap-card style (amount and token on top, a flip button, "You receive" below with the best quote). The first quote waits for "Find paths"; after that every change quotes again after a short pause. Paths show token logos, the venue with its fee tier, and Best; the picked one is drawn on the stage with a glow and a dot moving in the route's direction (no dot with reduced motion). "Build this in the composer" links the same tokens and amount.
   - Inspect: token chips (hubs first) when nothing is picked; a picked token shows its logo, link and protocol counts, "Find paths from X", and every link with protocol, action, market count and read only, each linked to the explorer. Escape or the X clears it.
   - 2026-12-20 update: a pair served by several protocols is drawn as parallel lanes, one per protocol in its `--graph-*` tint (most markets first, 3.6 px apart, 1.15 px each), so colours never blend to grey; a single-protocol line is 1.1 to 2.4 px by market count. Base line opacity 0.62.
   - Tap a line: it glows (state `picked`), its two tokens stay lit and the side panel shows every market behind it from `GET /api/v1/graph/pair?a=&b=` (pools first, then Morpho markets, then vaults; ready to run first, largest first): protocol dot, read only tag, contract link, and facts read at the newest indexed block (pool fee, price, tokens held within 2% of price; Morpho LLTV, supplied, borrowed, utilisation; vault assets), plus "Find paths A to B". A wide transparent stroke (`.gv-hit`, 16 px) makes thin lines easy to hit. "Markets" on each row of a picked token opens the same panel.
   - Live layer: `/api/v1/activity` every 10 s while the tab is visible; each poll's events (up to 14) are replayed over 9.5 s as a small light running along their line in the trade direction. The legend opens with "Live · N events in Xs" (green dot), a skeleton while the first read runs, "Live feed paused, retrying" on failure. No dots with reduced motion.
   - Labels keep at least 10.5 px on screen at any zoom (`labelPx`, up to 2.4x their base), so phones read every symbol. Position nodes are 184 x 60 with 14 / 12 px text, 135 apart.
   - A route only dims the map in the Swaps view; switching view clears a picked line. The stage is `100dvh - 250px` (min 540) on desktop so the whole map fits a laptop screen with the header.
   - Freshness: the page is cached (ISR 60 s); `RefreshIfStale` asks for the rebuilt page when its block is older than 5 minutes, so a first visitor after a quiet spell lands on current numbers. Header stats read "Linked pairs" and "Ready to run".
4. Done: Explorer.
   - List rows are one link each (grid, not a table), executable first; actions use `actionLabel` (`lib/format.ts`); a funded share bar under the market count.
   - Newly deployed contracts: type chips with counts, search, pages of 50.
   - Protocol page: stat tiles with a hint line, copy buttons (`CopyButton`), markets filter All / Funded / Executable; on phones the status sits under the market name.
   - Removed: every "not an endorsement / no partnership" line. Footer, protocol pages, docs and Ground rules say only "Protocols are integrated from their public contracts."
5. Done: Portfolio.
   - Lookup card with inline validation; empty page shows the three kinds of positions a lookup reads.
   - Summary tiles, groups with icon, count, protocol link and a composer next step; "Read again" keeps the previous list with its block.
   - LP rows: `RangeBar` (range plus half its width each side, price marker), "Full range" at limit ticks, 5 shown then "Show all".
6. Done: Developers and Docs.
   - Developers: entry cards, grouped endpoint rows with Try links, copyable samples, tier cards.
   - Docs: `DocsToc` marks the section being read (list at 1024px+, chip strip on phones; a clicked item stays marked while the page jumps). Grid columns use `minmax(0,1fr)` so the chip strip never widens the page.
7. Automation and Marketplace: on Production they are "Coming soon" pages linked from the nav, though the features are switched off (pending owner decision: hide until the flags are on).

## Known issues
- React Flow canvases need a pointer; on phones the composer is usable but tight (palette moves under the canvas).
