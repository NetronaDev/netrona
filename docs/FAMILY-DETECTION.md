# Protocol family detection

Goal: a protocol deployed on Robinhood Chain becomes usable in a workflow without Netrona writing code for it, whenever it is a copy of a design Netrona already understands. Only designs that are truly new still need a hand-written adapter.

Status (2026-11-29): Phase A is built for Uniswap V2 and V3 factories and ERC-4626 vaults (`sdk/src/discovery/families.ts`, tests in `sdk/test/families.test.ts`, Explorer tab "Detected designs", `/api/v1/families`). Phases B and C are not built. Owner review is needed before Phase B, because it changes what the router may call.

### Phase A as built
- Factory scan: `PairCreated` and `PoolCreated` with no address filter, in 30,000-block windows, from `registry.familiesThrough` (first run `FAMILY_LOOKBACK`, default 1.2M blocks). Known factories are kept and checked again on every full pass.
- V2 checks: factory code, `allPairsLength()`, pair reads, `pair.factory() == factory`, `getPair(t0,t1) == pair`, pair not a proxy or clone. Always "compatible" at best: Netrona integrates no V2, so there is no reference code.
- V3 checks: factory code, `feeAmountTickSpacing()`, pool reads, `pool.factory() == factory`, `getPool(t0,t1,fee) == pool`, pool not a proxy. "Exact" when the factory code hash and the pool code hash (immutables masked) equal the integrated Uniswap V3.
- ERC-4626 checks on newly deployed vaults: `asset()` with decimals, `totalAssets`, `convertTo*`, `preview*`, `maxDeposit`. Label on the "Newly deployed contracts" row.
- Pools between listed tokens are read for each matched factory (`getPair` / `getPool` over every listed pair) with reserves or liquidity.
- Aave V3 style lending is not built: no `ReserveInitialized` event was seen in the 1.2M blocks before 2026-11-29.
- Not verified: whether any detected V2 factory is the one Uniswap Labs deployed. The site never says so; it says "Uniswap V2 compatible".

## Three layers

| Layer | What the system does | Who acts | Example today |
|---|---|---|---|
| 1. Discovered | Finds the contract, reads its interfaces, labels it (token, vault, pool, NFT, proxy) | Nobody, automatic | the "Newly deployed contracts" list |
| 2. Family match | Proves the contract behaves like a known family, then reuses that family's adapter | Automatic, with safety gates | none yet (planned below) |
| 3. Custom adapter | A person writes an adapter for a design no family covers | A developer, then the owner allowlists it | Morpho Blue |

A family is a shared contract design that many protocols copy: Uniswap V2 pairs, Uniswap V3 pools, Uniswap V4 hook-free pools, ERC-4626 vaults, Aave V3 style lending, Morpho Blue style markets. One adapter per family serves every copy.

## Phase A: detect and label (read only, low risk)

Extend `sdk/src/discovery/classify.ts` and `build.ts`.

1. Factory first. Most families are deployed through a factory. Scan factory events by topic, not by address, so unknown forks are found too:
   - V2: `PairCreated(address,address,address,uint256)`
   - V3: `PoolCreated(address,address,uint24,int24,address)`
   - V4: `Initialize(bytes32,...)` on any contract that also answers `extsload`
   - ERC-4626 factories differ per protocol, so vaults are found by interface instead (step 2).
2. Interface probes on each candidate, read only, `allowFailure`:
   - V2 pair: `getReserves()`, `token0()`, `token1()`, `factory()`, and `factory.getPair(t0,t1) == pair`
   - V3 pool: `slot0()`, `liquidity()`, `fee()`, `tickSpacing()`, and `factory.getPool(t0,t1,fee) == pool`
   - ERC-4626: `asset()`, `convertToShares(1e(dec))`, `previewDeposit`, `previewRedeem`, `maxDeposit(0x..)`
   - Aave V3 style: `getReserveData(asset)` returns an aToken that points back with `UNDERLYING_ASSET_ADDRESS()`
3. Bytecode fingerprint as a second signal: hash the runtime code with the immutables masked. Equal hashes to a known pool or pair mean "same code". The factory check alone can be faked; code plus factory plus behaviour cannot easily be faked.
4. Each match gets a `family` field and a `confidence` of `exact` (same code hash) or `compatible` (interfaces and behaviour match, code differs). The registry stores which checks passed.
5. Site: Explorer shows "Detected as Uniswap V3 compatible" with the checks listed. It stays Read only in this phase.

Done when: `pnpm discover` labels every pool or vault of the five families that exists on chain, the label shows on Explorer and the API, and a unit test feeds fake contracts that pass some checks but not all and confirms they are not labelled.

## Phase B: execute step by step (user signs each transaction)

The family adapter already knows how to build a direct transaction (`buildDirect`). For a detected contract it calls the contract itself, not the official Uniswap or Morpho address. That is a new rule, so it gets strict gates. A detected market becomes executable only when all of these pass, and they are checked again before every quote:

1. Quote sanity: the quote comes from a read-only call and stays within a set tolerance of the price on an official market for the same pair, when one exists. If none exists, the market only shows a quote with a "No reference price" note.
2. Simulation: the full workflow is simulated with the user's real balances (already done for every workflow). The output token and amount must match the plan.
3. Exact approval to the detected contract only, for the exact amount, cleared after use.
4. Token checks: both tokens are plain ERC-20 (no fee on transfer, checked by simulating a transfer), and neither is on the discovery block list.
5. Minimum liquidity, so a freshly made pool with a tiny reserve is not offered.

The UI says which gates passed. The words stay factual: "Detected as Uniswap V2 compatible. Quote checked against Uniswap V3. Simulated."

Done when: a detected V2 or V3 fork can be used as a step by step swap in the composer, every gate has a test that fails it on purpose, and `docs/INVARIANTS.md` lists the new rule.

## Phase C: atomic execution through the router (owner decision)

The router only calls allowlisted adapters, and an adapter only calls its protocol's official contracts. Atomic use of a detected market breaks the second rule, so it needs one of:

- Option 1: keep the rule. Detected markets stay step by step only. Atomic stays for allowlisted protocols. Safest, and recommended for v1.
- Option 2: a per-market allowlist. The family adapter holds an owner-set list of approved pools and refuses all others. Each new pool is one owner transaction after the gates pass.
- Option 3: factory-bound adapters. The adapter accepts any pool whose `factory.getPool()` returns it, for an owner-approved factory. One transaction per fork, not per pool.

Not decided yet, and none of this is built.

## Logos for detected protocols

1. Token logos: the token list of the protocol if it publishes one, otherwise the issuer's brand mark for tokens Netrona already knows (`web/public/tokens`).
2. Protocol logos: the protocol's own site icon or brand kit, downloaded once, checked for scripts and external links, stored in `web/public/protocols`.
3. Fallback: the lettered tile. Never a remote image loaded at run time, and never a logo guessed from the name alone.

## What stays manual

- Protocols with a new design (bin-based AMMs, a new AMM curve, a perp DEX): a custom adapter, as in `docs/ADAPTERS.md`.
- Anything that needs a signature beyond an approval and the call (permits to third parties, off-chain orders).
- Protocols with an access list or KYC: the simulation shows the refusal; Netrona never routes around it.

## Order of work

1. Phase A for V3 pools (factory events already scanned for official Uniswap; widen to any factory), then V2 pairs. There is no V2 adapter yet, so V2 needs one family adapter written once.
2. Phase A for ERC-4626 vaults (the adapter already accepts any vault; add the interface checks and label).
3. Phase A for Aave V3 style lending.
4. Phase B for V2 and V3 forks, behind a feature flag.
5. Owner decision on Phase C.
