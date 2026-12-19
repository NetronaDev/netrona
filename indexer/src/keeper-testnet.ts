export {};
// Selects Robinhood Chain Testnet before the SDK reads the network.
process.env.NETRONA_NETWORK = "testnet";
await import("./keeper.js");
