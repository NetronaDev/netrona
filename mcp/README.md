# @netrona/mcp

MCP server (stdio) for Netrona on Robinhood Chain (4663). Agents get protocol discovery, route quotes, workflow planning with `eth_simulateV1` simulation and unsigned transactions. It holds no key and signs nothing: a person signs in their own wallet.

## Run it from the repository

```sh
git clone https://github.com/NetronaDev/netrona
cd netrona
pnpm install
```

```json
{ "mcpServers": { "netrona": { "command": "pnpm", "args": ["--silent", "--dir", "/full/path/to/netrona", "mcp"] } } }
```

`--silent` keeps pnpm's own lines off stdout, which carries the protocol.

## Environment

| Variable | Use |
|---|---|
| `RPC_URLS` | Your own RPC endpoints, comma separated. Without it the server reads through Netrona's relay. |
| `NETRONA_KEY` | Access key: the relay uses your wallet's limits. |
| `NETRONA_DEPLOYMENT_FILE` | Another deployment JSON. |

Build: `pnpm --filter @netrona/mcp build` writes `dist/server.js`, the `netrona-mcp` command.
