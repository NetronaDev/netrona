# Netrona

<a href="https://netrona.me"><img src="assets/netrona-banner.png" alt="Netrona. Wire Robinhood Chain into one plan." width="100%"></a>

Protocol wiring for Robinhood Chain (4663). Netrona discovers protocols from their factory contracts, links their
markets into one graph, and turns a chain of actions (swap, deposit, withdraw, supply) into a plan that is quoted,
rehearsed on the newest block and then signed in the user's own wallet.

Live at [netrona.me](https://netrona.me). The deployed sources are also published on their own in
[NetronaDev/contracts](https://github.com/NetronaDev/contracts), and [NetronaDev/verify](https://github.com/NetronaDev/verify)
checks the live deployment from the chain.

## Layout

| Path | Contents |
| --- | --- |
| `contracts/` | Foundry project. `NetronaRouter` (atomic execution through allowlisted adapters, fee capped at 50 bps), adapters for Uniswap V3, Uniswap V4, ERC-4626 vaults and Morpho Blue, `NetronaRegistry`, `NetronaAutomation`, the NTR contracts in `src/ntr`, unit and fork tests. |
| `sdk/` | `@netrona/sdk`: chain config, tokens, ABIs, adapters, discovery, graph, workflow spec, planner, simulation, positions. `data/registry.4663.json` is the indexed snapshot. |
| `indexer/` | `discover` rebuilds the registry from chain; `watch` keeps it current. |
| `mcp/` | MCP stdio server that prepares transactions and never signs. |
| `web/` | Next.js site, public API (`/api/v1/*`) and a read-only RPC proxy (`/api/rpc`). |

## Mainnet deployment

`contracts/deployments/4663.json` lists every address. Each contract is source verified on Sourcify (exact match).

| Contract | Address |
| --- | --- |
| NetronaRouter | [`0xA3b33Ce03A2A1c06FCf3D008C6f2893Beeb35A03`](https://robinhoodchain.blockscout.com/address/0xA3b33Ce03A2A1c06FCf3D008C6f2893Beeb35A03) |
| UniswapV3Adapter | [`0x902b1702b9DfB22D4F12c7248Dde1C3039F3F955`](https://robinhoodchain.blockscout.com/address/0x902b1702b9DfB22D4F12c7248Dde1C3039F3F955) |
| UniswapV4Adapter | [`0xa889c07832E52F64Afa6C9f5d45dA14cFC0D9A42`](https://robinhoodchain.blockscout.com/address/0xa889c07832E52F64Afa6C9f5d45dA14cFC0D9A42) |
| ERC4626Adapter | [`0xe23B3EaD8d652be0954C7A32a1caAcEC1cb6c23e`](https://robinhoodchain.blockscout.com/address/0xe23B3EaD8d652be0954C7A32a1caAcEC1cb6c23e) |
| MorphoBlueAdapter | [`0xfd6ea91019c7c8e36694d018FBD78cD00af9b371`](https://robinhoodchain.blockscout.com/address/0xfd6ea91019c7c8e36694d018FBD78cD00af9b371) |
| NetronaRegistry | [`0x2FE0bEE0A2e32350a04FecB61Ba5FedAd625d633`](https://robinhoodchain.blockscout.com/address/0x2FE0bEE0A2e32350a04FecB61Ba5FedAd625d633) |
| NetronaAutomation | [`0x16b3CeD62C79CFb1AB8C231e8A246f15028944AE`](https://robinhoodchain.blockscout.com/address/0x16b3CeD62C79CFb1AB8C231e8A246f15028944AE) |
| NetronaLock | [`0x7c9E3492dfED336261285EA6463a760E445BF94c`](https://robinhoodchain.blockscout.com/address/0x7c9E3492dfED336261285EA6463a760E445BF94c) |
| NetronaWorkflowPay | [`0x5ce0619D832a62c56C5dFd05f88c2eaE7C73b786`](https://robinhoodchain.blockscout.com/address/0x5ce0619D832a62c56C5dFd05f88c2eaE7C73b786) |
| NetronaFeeBurner | [`0x1cf6c6A852015aDbB49Bfa9896600BC19497eE20`](https://robinhoodchain.blockscout.com/address/0x1cf6c6A852015aDbB49Bfa9896600BC19497eE20) |

The router fee is 10 bps of the amount in and appears in the plan before signing.

## Rules the code keeps

- Approvals are always exact amounts, and the router holds no tokens between transactions.
- The router only calls allowlisted adapters; each adapter only calls its own protocol's contracts.
- Every number shown comes from the chain or the indexed registry. A failed read shows an error, never stale numbers.

`docs/INVARIANTS.md` lists the money rules in full, and `docs/ADAPTERS.md` explains how to add a protocol without
touching the core.

## Build and test

Requires Node 20 or newer, pnpm 10 and Foundry.

```sh
pnpm install
pnpm --filter @netrona/sdk test
pnpm --filter web test
cd contracts && forge test
```

Fork tests run against live mainnet state:

```sh
cd contracts && FORK_URL=https://rpc.mainnet.chain.robinhood.com forge test --match-contract ForkTest
```

Run the site locally with `pnpm dev` (http://localhost:3210) and the MCP server with `pnpm mcp`.

## License

MIT. See [LICENSE](LICENSE).
