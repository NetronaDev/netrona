// Sets the network before the SDK loads (its chain profile is read once at import), then runs discovery.
export {};
process.env.NETRONA_NETWORK = "testnet";
await import("./discover.js");
