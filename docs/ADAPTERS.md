# Adapters

An adapter is how Netrona understands one protocol. Adding a protocol means adding an adapter; the graph, planner, composer, API and MCP server pick it up without a core change.

## Two halves
| Half | File | Job |
|---|---|---|
| Off-chain spec | `sdk/src/adapters/<name>.ts` implementing `AdapterSpec` | which markets it supports, the edges they add, quotes, router calldata, direct transactions, constraints, plain descriptions |
| On-chain adapter (atomic mode only) | `contracts/src/adapters/<Name>Adapter.sol` extending `AdapterBase` | `execute(tokenIn, tokenOut, amountIn, data, onBehalf)` against the protocol's official contract, exact approval, output swept to the router |

Stepwise mode needs only the off-chain half: `buildDirect` returns the transaction the user sends straight to the protocol.

## Checklist for a new adapter
1. Verify the protocol's contracts on chain (`eth_getCode`, a read call) and note them with date and source.
2. Discovery: add the factory scan to `sdk/src/discovery/build.ts` so its markets land in the registry with `kind`, `tokens`, `params`, `state`.
3. Spec: implement `AdapterSpec`; `edges()` returns one edge per direction; `quote()` must be a read-only call (`eth_call` / `simulateContract`).
4. `noLiquidity()` in `sdk/src/graph.ts`: say when a market of this kind is empty.
5. Register: `REGISTRY` in `sdk/src/adapters/index.ts` (tier `community` until tested), or `registerAdapter()` at runtime.
6. Tests: unit test with mocks in `contracts/test`, fork test against live state in `contracts/test/Fork.t.sol`. Passing fork tests moves the adapter to `tested`.
7. Atomic: deploy the on-chain adapter, the owner allowlists it with `setAdapter`, `sync-deployment.mjs` adds it to the SDK deployment.

## On-chain registry and tiers
`NetronaRegistry` lists adapters publicly. Anyone can submit one (`submitAdapter(adapter, protocolId, metadata)`, on the Developers page or with `submitAdapterTx` from the SDK); it starts as **Community**. Passing fork tests moves it to **Tested**; adapters Netrona keeps current are **Maintained**. Only the registry owner sets tiers. A listing never makes an adapter executable: atomic execution still needs the router owner's `setAdapter`.

## Detected designs
Before writing an adapter, check Explorer "Detected designs" (`/api/v1/families`): a protocol that copies Uniswap V2 or V3 is already found and checked there (`sdk/src/discovery/families.ts`). Using such pools in workflows is Phase B of `docs/FAMILY-DETECTION.md`, not built yet.

## Rules
- Only the protocol's official contracts. No call target taken from user input.
- Exact approvals, cleared after use.
- Respect the protocol's own access rules (allowlists, caps, pauses). If the protocol refuses, the simulation shows it; never route around it.
- Descriptions are factual. No scores.

## Current adapters
| id | Protocol | Actions | Tier |
|---|---|---|---|
| `uniswap-v3` | Uniswap V3 (SwapRouter02, QuoterV2, NonfungiblePositionManager) | swap; addLiquidity (step by step only) | maintained |
| `uniswap-v4` | Uniswap V4 (PoolManager, V4Quoter, StateView, Universal Router, PositionManager, Permit2) | swap (hook-free pools, LP fee at most 1%); addLiquidity (step by step only) | maintained |
| `uniswap-v4-pons`, `uniswap-v4-pons-v2` | Uniswap V4 pools on the Pons gen3 and v2 hooks (PoolManager, V4Quoter, Universal Router; on chain `UniswapV4HookAdapter`, one instance per hook) | swap (NTR, Orbio agent tokens); the plan shows the Pons fee read from the hook's `launches(poolId)` | maintained |
| `orbio-exchange` (`orbio`) | Orbio CREDIT exchange (OrbioExchange ask book, CREDIT token; on chain `OrbioExchangeAdapter`) | swap, USDG to CREDIT only (selling CREDIT is a resting order on Orbio) | maintained |
| `erc4626` (`morpho-vaults`) | Morpho Vault V2 and any ERC-4626 vault | deposit, withdraw | maintained |
| `morpho-blue` | Morpho Blue markets | supply; borrow, repay (step by step only, `stepwiseOnly`) | maintained |
| `delta` | Delta stake vaults (deltaliquidity.app VaultFactory, one full-range Uniswap V3 position per vault, WETH farm per vault; on chain `DeltaVaultAdapter`) | deposit with either token of the pair (part swapped in the vault's own pool, shares staked for the user with `stakeFor`), withdraw to either token; only vaults the factory names whose two tokens Netrona lists. No verified source: the interface is read from bytecode, logs and simulation (DECISIONS, Made) | tested |
| `priors` | Priors credit pool (priors.trade CreditPoolV2 `0x2812…DE21`, USDG lent to ERC-8004 agents backed 1:1 by sponsor stakes; on chain `PriorsPoolAdapter`, not deployed yet) | deposit USDG only, terminal step: shares credited to the user with `minShares` (they cannot be transferred); withdraw of all shares from Positions through `POST /api/v1/priors/prepare` (0.5% within 7 days, paid only from the USDG the pool holds). Verified source (Sourcify exact_match) | tested |
| `texel` | Texel credits (texel.run `TexelCredits` `0x0F9C…45f0`) | deposit USDG only, terminal and step by step only (`stepwiseOnly`, no on-chain adapter): one plain USDG transfer from the user's wallet, 5 to 1,000 USDG, because Texel books credits to the sender. Refunds are asked for on texel.run. Verified source (Sourcify exact_match) | tested |

Read only (indexed, no execution yet): Uniswap V4 pools with other hooks or fees above 1%, tokenized stock registry.

`nativeActions` lists actions that take native ETH as `msg.value` (Uniswap V4 swaps out of an ETH pool). `stepwiseOnly` lists actions the router never runs; the planner switches the workflow to step by step.

Positions (collect, withdraw, close) are not workflow steps: `readLpPositions` and `lpActionTxs` in `sdk/src/lp.ts` read and act on the owner's own position NFTs.
