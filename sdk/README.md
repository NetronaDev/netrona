# @netrona/sdk

TypeScript SDK for Netrona on Robinhood Chain (4663), built on viem.

```ts
import { createNetronaClient, buildGraph, findPaths, validateWorkflow, planWorkflow, simulatePlan, readPositions, parseIntent, intentToWorkflow } from "@netrona/sdk";
import registry from "@netrona/sdk/registry";
```

| Module | What it does |
|---|---|
| `chain`, `tokens`, `abis` | Robinhood Chain definition, verified addresses, listed tokens (ETH, WETH, USDG, stock tokens), ABIs |
| `adapters` | `AdapterSpec` for Uniswap V3 and V4, ERC-4626 vaults, Morpho Blue; `registerAdapter()` for your own |
| `discovery` | `buildRegistry()` scans factories and recent deployments into a `Registry` (used by `pnpm discover`) |
| `graph` | `buildGraph()` (token nodes, executable and theoretical action edges), `findPaths()`, `reachable()`, `noLiquidity()` |
| `workflow` | `netrona.workflow/1` schema (zod), `validateWorkflow()`, `encodeShare()` / `decodeShare()` |
| `planner` | `planWorkflow()` turns a workflow into quotes, minimums, fees, exact approvals and transactions (atomic or stepwise) |
| `simulate` | `simulatePlan()` runs every transaction with `eth_simulateV1` from the user's address and reports balance changes, unexpected transfers and gas |
| `positions` | `readPositions()` reads wallet, vault and Morpho positions of an address |
| `intent` | `parseIntent()` and `intentToWorkflow()` for goals such as "convert 100 USDG to TSLA" |

| `discovery/births` | `scanBirths()` and `classifyBirths()` find contracts no factory announces (first owner or first initializer events) |
| `adapters/morphoBlue` | also borrow (collateral in, loan token out, at a share of the liquidation LTV) and repay; step by step only |
| `marketplace` | `readListings()`, `publishWorkflowTx()`, `withdrawWorkflowTx()`, `submitAdapterTx()`, `readAdapters()` for NetronaRegistry |
| `automation` | `ruleStepsFromPlan()`, `createRuleTxs()`, `runRuleTx()`, `cancelRuleTxs()`, `readRules()`, `isDue()` for NetronaAutomation |

## Install and build

```sh
npm i @netrona/sdk viem
```

Inside this repo the package resolves to `src`. `pnpm --filter @netrona/sdk build` writes `dist/index.js` and `dist/index.d.ts` (tsup); the published `package.json` points at `dist` through `publishConfig`, and `prepublishOnly` builds and tests first. Testnet (46630) is selected with `NETRONA_NETWORK=testnet` or `NEXT_PUBLIC_NETRONA_NETWORK=testnet`.

Nothing in the SDK signs or sends a transaction. Plans return `{ to, data, value }` for the user's wallet.

Tests: `pnpm test` (vitest).
