/**
 * Who runs a detected factory on Robinhood Chain (4663), for its logo and name on /explorer/families.
 * Each entry comes from the factory's verified contract name on Blockscout, its deployer's other contracts, and the
 * protocol's listing for Robinhood Chain on DefiLlama (checked 2026-12-19). Factories not listed here show the logo of
 * the design they copy, greyed, and keep their design label.
 */
export type FactoryProject = { name: string; logo: string };

const P = {
  uniswapV2: { name: "Uniswap V2", logo: "/protocols/uniswap.svg" },
  uniswapV3: { name: "Uniswap V3", logo: "/protocols/uniswap.svg" },
  sushiV3: { name: "SushiSwap V3", logo: "/protocols/sushi.png" },
  pancakeV2: { name: "PancakeSwap V2", logo: "/protocols/pancakeswap.png" },
  pancakeV3: { name: "PancakeSwap V3", logo: "/protocols/pancakeswap.png" },
  rubicon: { name: "Rubicon V3", logo: "/protocols/rubicon.png" },
  giga: { name: "GIGA V3", logo: "/protocols/giga.png" },
  synthra: { name: "Synthra V3", logo: "/protocols/synthra.png" },
  peddle: { name: "PeddleSwap V2", logo: "/protocols/peddleswap.png" },
  ramsesLegacy: { name: "Ramses Legacy", logo: "/protocols/ramses.png" },
  ramsesCl: { name: "Ramses CL", logo: "/protocols/ramses.png" },
  abyss: { name: "Abyss", logo: "/protocols/abyss.png" },
} satisfies Record<string, FactoryProject>;

const BY_FACTORY: Record<string, FactoryProject> = {
  "0x1f7d7550b1b028f7571e69a784071f0205fd2efa": P.uniswapV3,
  "0x8bceaa40b9acdfaedf85adf4ff01f5ad6517937f": P.uniswapV2,
  "0xe51960f1b45f1c9fb6d166e6a884f866fc70433b": P.sushiV3,
  "0x02a84c1b3bbd7401a5f7fa98a384ebc70bb5749e": P.pancakeV2,
  "0x0bfbcf9fa4f9c56b0f40a671ad40e0805a091865": P.pancakeV3,
  "0x0841f30f311376bdb35ed36bb6a67ce42360b291": P.rubicon,
  "0x221a6239e40709792b0d4bdc140fa36158cd41c7": P.giga,
  "0x649fee51b30dce68eed7b356f5ec6185e3982adf": P.giga,
  "0x8f419898da502d3f49ef379775507210de2bfe3a": P.synthra,
  "0x5612aeae68a31f5dd1fb995e2d47b795fede8779": P.peddle,
  "0x43b2bf9f33036a02fc7a00935571c2a6b0108e66": P.ramsesLegacy,
  "0xe0c4ceb92d08ca985bb70fe0a22feb121a9854a8": P.ramsesCl,
  "0xe7fef2bc860b25bbdeb6f6ab96d88baaa77ddad7": P.abyss,
};

export const factoryProject = (address: string): FactoryProject | null => BY_FACTORY[address.toLowerCase()] ?? null;

/** Logo of the design a factory copies, for factories with no known operator. */
export const DESIGN_LOGO = "/protocols/uniswap.svg";
