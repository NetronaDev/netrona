import { getAddress, isAddress, parseAbi, type Address } from "viem";

/**
 * Addresses of the post-launch feature contracts (Position Guard, Yield Rotator, Strategy Vaults and the on-chain curated
 * list). They do not need NetronaRouter, so they are read from the deployment file on their own. A feature whose contract
 * is missing stays off even when its flag is on.
 */
export type FeatureContracts = {
  curatedList?: Address;
  positionGuard?: Address;
  positionGuardBlock?: number;
  yieldRotator?: Address;
  yieldRotatorBlock?: number;
  strategyFactory?: Address;
  strategyFactoryBlock?: number;
};

export function parseFeatureContracts(raw: unknown): FeatureContracts {
  if (!raw || typeof raw !== "object") return {};
  const r = raw as Record<string, unknown>;
  const a = (k: string) => (typeof r[k] === "string" && isAddress(r[k] as string) && !/^0x0{40}$/i.test(r[k] as string) ? getAddress(r[k] as string) : undefined);
  const n = (k: string) => (r[k] !== undefined && Number.isFinite(Number(r[k])) ? Number(r[k]) : undefined);
  return {
    curatedList: a("curatedList"),
    positionGuard: a("positionGuard"),
    positionGuardBlock: n("positionGuardBlock"),
    yieldRotator: a("yieldRotator"),
    yieldRotatorBlock: n("yieldRotatorBlock"),
    strategyFactory: a("strategyFactory"),
    strategyFactoryBlock: n("strategyFactoryBlock"),
  };
}

export const positionGuardAbi = parseAbi([
  "struct GuardParams { bytes32 marketId; uint8 action; uint16 triggerLtvBps; uint16 targetLtvBps; uint32 cooldown; uint64 expiry; address feed; uint32 maxFeedAge; uint256 maxPerRun; uint256 budget; }",
  "function createGuard(GuardParams p) returns (uint256 id)",
  "function cancelGuard(uint256 id)",
  "function run(uint256 id) returns (uint256 amount)",
  "function preview(uint256 id) view returns (uint256 amount, uint256 ltvNowBps)",
  "function ltvBps(uint256 id) view returns (uint256)",
  "function guards(uint256 id) view returns (address owner, uint8 action, uint16 triggerLtvBps, uint16 targetLtvBps, uint32 cooldown, uint64 expiry, uint64 lastRun, bool active, address feed, uint32 maxFeedAge, bytes32 marketId, uint256 maxPerRun, uint256 budget, uint256 spent)",
  "function guardCount() view returns (uint256)",
  "event GuardCreated(uint256 indexed id, address indexed owner, bytes32 indexed marketId, GuardParams params)",
  "event GuardRun(uint256 indexed id, address indexed caller, uint256 ltvBeforeBps, uint256 ltvAfterBps, uint256 amount)",
  "event GuardCancelled(uint256 indexed id, address indexed owner)",
]);

export const yieldRotatorAbi = parseAbi([
  "function createRule(address current, uint16 minGapBps, uint16 maxLossBps, uint32 cooldown, uint64 expiry, uint256 maxGasPrice) returns (uint256 id)",
  "function cancelRule(uint256 id)",
  "function rotate(uint256 id, address to) returns (uint256 sharesOut)",
  "function checkpoint(address vault)",
  "function yieldBps(address vault) view returns (int256)",
  "function gapBps(uint256 id, address to) view returns (int256)",
  "function rules(uint256 id) view returns (address owner, uint16 minGapBps, uint16 maxLossBps, uint32 cooldown, uint64 expiry, address asset, uint64 lastRun, bool active, address current, uint256 maxGasPrice)",
  "function ruleCount() view returns (uint256)",
  "event RuleCreated(uint256 indexed id, address indexed owner, address indexed asset, address current, uint16 minGapBps, uint16 maxLossBps, uint32 cooldown, uint64 expiry, uint256 maxGasPrice)",
  "event Rotated(uint256 indexed id, address indexed caller, address indexed from, address to, uint256 assets, uint256 sharesIn, uint256 sharesOut, int256 gapBps)",
  "event RuleCancelled(uint256 indexed id, address indexed owner)",
]);

export const strategyFactoryAbi = parseAbi([
  "function create(uint256 workflowId, address asset, address[] targets, uint16[] weights, uint16 feeBps, string name, string symbol) returns (address vault)",
  "function vaultOfWorkflow(uint256 workflowId) view returns (address)",
  "function isStrategy(address vault) view returns (bool)",
  "event StrategyCreated(address indexed vault, uint256 indexed workflowId, address indexed creator, address asset, address[] targets, uint16[] weights, uint16 feeBps)",
]);

export const strategyVaultAbi = parseAbi([
  "function deposit(uint256 assets, address receiver) returns (uint256)",
  "function redeem(uint256 shares, address receiver, address owner) returns (uint256)",
  "function withdraw(uint256 assets, address receiver, address owner) returns (uint256)",
  "function totalAssets() view returns (uint256)",
  "function totalSupply() view returns (uint256)",
  "function balanceOf(address) view returns (uint256)",
  "function previewDeposit(uint256 assets) view returns (uint256)",
  "function previewRedeem(uint256 shares) view returns (uint256)",
  "function maxRedeem(address owner) view returns (uint256)",
  "function feeBps() view returns (uint16)",
  "function MAX_FEE_BPS() view returns (uint16)",
  "function creator() view returns (address)",
  "function workflowId() view returns (uint256)",
  "function highWaterMark() view returns (uint256)",
  "function sharePrice() view returns (uint256)",
  "function decimals() view returns (uint8)",
]);

/** Strategy vault fee cap, mirrored from NetronaStrategyVault.MAX_FEE_BPS (20% of gains). */
export const STRATEGY_MAX_FEE_BPS = 2_000;
