import { parseAbi } from "viem";

export const erc20Abi = parseAbi([
  "function name() view returns (string)",
  "function symbol() view returns (string)",
  "function decimals() view returns (uint8)",
  "function totalSupply() view returns (uint256)",
  "function balanceOf(address) view returns (uint256)",
  "function allowance(address,address) view returns (uint256)",
  "function transfer(address,uint256) returns (bool)",
  "function approve(address,uint256) returns (bool)",
  "event Transfer(address indexed from, address indexed to, uint256 value)",
]);

export const wethAbi = parseAbi(["function deposit() payable", "function withdraw(uint256)"]);

export const erc4626Abi = parseAbi([
  "function asset() view returns (address)",
  "function totalAssets() view returns (uint256)",
  "function convertToAssets(uint256) view returns (uint256)",
  "function convertToShares(uint256) view returns (uint256)",
  "function previewDeposit(uint256) view returns (uint256)",
  "function previewRedeem(uint256) view returns (uint256)",
  "function deposit(uint256 assets, address receiver) returns (uint256)",
  "function redeem(uint256 shares, address receiver, address owner) returns (uint256)",
]);

export const erc165Abi = parseAbi(["function supportsInterface(bytes4) view returns (bool)"]);

export const uniV3FactoryAbi = parseAbi([
  "function getPool(address,address,uint24) view returns (address)",
  "event PoolCreated(address indexed token0, address indexed token1, uint24 indexed fee, int24 tickSpacing, address pool)",
]);

export const uniV3PoolAbi = parseAbi([
  "function token0() view returns (address)",
  "function token1() view returns (address)",
  "function fee() view returns (uint24)",
  "function liquidity() view returns (uint128)",
  "function slot0() view returns (uint160 sqrtPriceX96, int24 tick, uint16, uint16, uint16, uint8, bool)",
]);

/** Delta stake vaults (no verified source: functions read from bytecode selectors and checked by simulation, 2026-12-20). */
export const deltaVaultAbi = parseAbi([
  "event VaultCreated(address indexed pool, address indexed vault, address token0, address token1, uint24 fee)",
  "function vaultOf(address pool) view returns (address)",
  "function pool() view returns (address)",
  "function poolFee() view returns (uint24)",
  "function token0() view returns (address)",
  "function token1() view returns (address)",
  "function farm() view returns (address)",
  "function feeBps() view returns (uint16)",
  "function totalSupply() view returns (uint256)",
  "function totalLiquidity() view returns (uint128)",
  "function deposit(uint256 amount0Desired, uint256 amount1Desired, uint256 amount0Min, uint256 amount1Min, address to) returns (uint256 shares)",
  "function withdraw(uint256 shares, uint256 amount0Min, uint256 amount1Min, address to) returns (uint256 amount0, uint256 amount1)",
]);

/** TexelCredits (texel.run), Sourcify exact_match, checked 2026-12-22. Payments are plain USDG transfers. */
export const texelCreditsAbi = parseAbi(["function usdg() view returns (address)", "function operator() view returns (address)"]);

/** Priors CreditPoolV2 (priors.trade), Sourcify exact_match, checked 2026-12-21. Lender side only. */
const blendKey = "struct BlendPoolKey { address currency0; address currency1; uint24 fee; int24 tickSpacing; address hooks; }";
export const blendRouterAbi = parseAbi([
  blendKey,
  "function buy(BlendPoolKey key, address basket, uint256 amountIn, uint256 minShares, address to, uint256 deadline) payable returns (uint256)",
  "function sell(BlendPoolKey key, address basket, uint256 shares, uint256 minOut, address to, uint256 deadline) returns (uint256)",
]);
export const blendLensAbi = parseAbi([
  blendKey,
  "function quoteBuy(BlendPoolKey key, uint256 quoteIn) returns (uint256)",
  "function quoteSell(BlendPoolKey key, uint256 shares) returns (uint256)",
]);
export const blendHookAbi = parseAbi([blendKey, "function poolKeyFor(address vault, address quote) view returns (BlendPoolKey)"]);
export const blendVaultAbi = parseAbi([
  "function totalSupply() view returns (uint256)",
  "function paused() view returns (bool)",
  "function constituents() view returns (address[])",
]);
export const blendFactoryAbi = parseAbi(["function isBasket(address) view returns (bool)"]);

export const priorsPoolAbi = parseAbi([
  "function usdg() view returns (address)",
  "function seeded() view returns (bool)",
  "function pausedUntil() view returns (uint64)",
  "function totalAssets() view returns (uint256)",
  "function totalShares() view returns (uint256)",
  "function poolLiquidity() view returns (uint256)",
  "function totalPrincipalOut() view returns (uint256)",
  "function convertToShares(uint256 assets) view returns (uint256)",
  "function convertToAssets(uint256 shares) view returns (uint256)",
  "function shares(address) view returns (uint256)",
  "function lastDepositAt(address) view returns (uint64)",
  "function MIN_HOLD() view returns (uint64)",
  "function EARLY_EXIT_BPS() view returns (uint256)",
  "function deposit(uint256 assets, address receiver, uint256 minShares) returns (uint256 minted)",
  "function withdraw(uint256 shares, address receiver) returns (uint256 out)",
]);

export const deltaFarmAbi = parseAbi([
  "function stake(uint256 amount)",
  "function stakeFor(address account, uint256 amount)",
  "function unstake(uint256 amount)",
  "function claim()",
  "function exit()",
  "function balances(address account) view returns (uint256)",
  "function totalStaked() view returns (uint256)",
  "function paused() view returns (bool)",
  // reward still owed to an account: balances * currentAccRewardPerShare / 1e18 - rewardDebt + rewards, less claimFeeBps
  // (read from bytecode; matches what claim() pays in a simulation, 2026-12-20)
  "function rewards(address account) view returns (uint256)",
  "function rewardDebt(address account) view returns (uint256)",
  "function currentAccRewardPerShare() view returns (uint256)",
  "function claimFeeBps() view returns (uint256)",
  "function rewardToken() view returns (address)",
]);

export const quoterV2Abi = parseAbi([
  "struct QuoteExactInputSingleParams { address tokenIn; address tokenOut; uint256 amountIn; uint24 fee; uint160 sqrtPriceLimitX96; }",
  "function quoteExactInputSingle(QuoteExactInputSingleParams params) returns (uint256 amountOut, uint160 sqrtPriceX96After, uint32 initializedTicksCrossed, uint256 gasEstimate)",
]);

export const swapRouter02Abi = parseAbi([
  "struct ExactInputSingleParams { address tokenIn; address tokenOut; uint24 fee; address recipient; uint256 amountIn; uint256 amountOutMinimum; uint160 sqrtPriceLimitX96; }",
  "function exactInputSingle(ExactInputSingleParams params) payable returns (uint256 amountOut)",
  "function multicall(uint256 deadline, bytes[] data) payable returns (bytes[])",
  "function unwrapWETH9(uint256 amountMinimum, address recipient) payable",
]);

export const morphoAbi = parseAbi([
  "struct MarketParams { address loanToken; address collateralToken; address oracle; address irm; uint256 lltv; }",
  "function idToMarketParams(bytes32 id) view returns (address loanToken, address collateralToken, address oracle, address irm, uint256 lltv)",
  "function market(bytes32 id) view returns (uint128 totalSupplyAssets, uint128 totalSupplyShares, uint128 totalBorrowAssets, uint128 totalBorrowShares, uint128 lastUpdate, uint128 fee)",
  "function position(bytes32 id, address user) view returns (uint256 supplyShares, uint128 borrowShares, uint128 collateral)",
  "function supply(MarketParams marketParams, uint256 assets, uint256 shares, address onBehalf, bytes data) returns (uint256, uint256)",
  "function withdraw(MarketParams marketParams, uint256 assets, uint256 shares, address onBehalf, address receiver) returns (uint256, uint256)",
  "function supplyCollateral(MarketParams marketParams, uint256 assets, address onBehalf, bytes data)",
  "function withdrawCollateral(MarketParams marketParams, uint256 assets, address onBehalf, address receiver)",
  "function borrow(MarketParams marketParams, uint256 assets, uint256 shares, address onBehalf, address receiver) returns (uint256, uint256)",
  "function repay(MarketParams marketParams, uint256 assets, uint256 shares, address onBehalf, bytes data) returns (uint256, uint256)",
  "event CreateMarket(bytes32 indexed id, MarketParams marketParams)",
]);

/** Morpho Blue oracle: price of 1 collateral unit in loan units, scaled by 1e36. */
export const morphoOracleAbi = parseAbi(["function price() view returns (uint256)"]);

export const vaultV2FactoryAbi = parseAbi([
  "event CreateVaultV2(address indexed owner, address indexed asset, bytes32 salt, address indexed newVaultV2)",
]);

export const netronaRouterAbi = parseAbi([
  "struct Step { address adapter; address tokenIn; address tokenOut; uint256 minOut; bytes data; }",
  "struct Plan { address tokenIn; uint256 amountIn; Step[] steps; address recipient; uint256 minFinalOut; uint256 deadline; bool unwrapEth; }",
  "function execute(Plan p) payable returns (uint256 finalOut)",
  "function feeBps() view returns (uint16)",
  "function feeFor(uint256) view returns (uint256)",
  "function feeRecipient() view returns (address)",
  "function isAdapter(address) view returns (bool)",
  "function paused() view returns (bool)",
  "event Executed(address indexed user, address indexed tokenIn, uint256 amountIn, address tokenOut, uint256 amountOut, uint256 fee, uint256 steps)",
]);

export const netronaRegistryAbi = parseAbi([
  "function publishWorkflow(string spec, uint256 forkOf) returns (uint256)",
  "function withdrawWorkflow(uint256 id)",
  "function submitAdapter(address adapter, string protocolId, string metadata)",
  "function workflows(uint256) view returns (address author, uint64 publishedAt, bool withdrawn, bytes32 specHash)",
  "function adapters(address) view returns (address submitter, uint64 submittedAt, uint8 tier, string protocolId)",
  "function workflowCount() view returns (uint256)",
  "function adapterCount() view returns (uint256)",
  "event WorkflowPublished(uint256 indexed id, address indexed author, uint256 indexed forkOf, bytes32 specHash, string spec)",
  "event WorkflowWithdrawn(uint256 indexed id, address indexed author)",
  "event AdapterSubmitted(address indexed adapter, address indexed submitter, string protocolId, string metadata)",
  "event AdapterTierSet(address indexed adapter, uint8 tier)",
]);

export const netronaAutomationAbi = parseAbi([
  "struct Step { address adapter; address tokenIn; address tokenOut; uint256 minOut; bytes data; }",
  "struct RuleParams { address tokenIn; uint256 amountPerRun; uint256 minOutPerRun; uint32 maxRuns; uint32 interval; uint64 start; uint64 expiry; bool unwrapEth; }",
  "function createRule(RuleParams p, Step[] steps) returns (uint256)",
  "function cancelRule(uint256 id)",
  "function run(uint256 id, Step[] steps) returns (uint256)",
  "function dueAt(uint256 id) view returns (uint256)",
  "function ruleCount() view returns (uint256)",
  "function paused() view returns (bool)",
  "function rules(uint256) view returns (address owner, uint32 maxRuns, uint32 runs, uint32 interval, address tokenIn, uint64 start, uint64 expiry, uint64 lastRun, address tokenOut, bool active, bool unwrapEth, uint256 amountPerRun, uint256 minOutPerRun, bytes32 stepsHash)",
  "event RuleCreated(uint256 indexed id, address indexed owner, address indexed tokenIn, RuleParams params, address tokenOut, bytes steps)",
  "event RuleRun(uint256 indexed id, address indexed caller, uint32 run, uint256 amountIn, uint256 amountOut)",
  "event RuleCancelled(uint256 indexed id, address indexed owner)",
]);

// ------------------------------------------------------------ Uniswap V4, Universal Router, Permit2, LP managers
const POOL_KEY = "(address currency0, address currency1, uint24 fee, int24 tickSpacing, address hooks)";

/** Orbio's CREDIT exchange (OrbioExchange): buying from the ask book and reading it. */
export const orbioExchangeAbi = parseAbi([
  "function buy(uint256 usdgIn, uint256 minCreditOut, address recipient, uint256 maxFills) returns (uint256 creditOut, uint256 usdgSpent)",
  "function getQuote(uint256 usdgIn, uint256 maxFills) view returns ((uint256 creditOut, uint256 usdgSpent, uint256 feeAtoms, uint256 fills, uint8 reason))",
  "function depth() view returns (uint256 creditAtoms, uint256 usdgAtoms, uint256 levels)",
  "function bestPrice() view returns (uint32)",
  "function feeBps() view returns (uint16)",
  "function paused() view returns (bool)",
]);

/** Pons v2 meme hook: the same record with the protocol fee recipient in it. */
export const ponsV2HookAbi = parseAbi([
  "function launches(bytes32 poolId) view returns (bool registered, bool memecoinIsCurrency0, address memecoin, address quoteToken, address creator, address buybackCreatorRecipient, address protocolFeeRecipient, uint16 creatorTaxBps, uint16 protocolFeeShareBps, uint16 buybackBurnBps, uint16 hookFeeBps, uint16 maxInternalPriceImpactBps, bool buybackEnabled)",
]);

/** Pons gen3 meme hook: the launch record of a pool (fees it charges on every swap, in basis points). */
export const ponsHookAbi = parseAbi([
  "function launches(bytes32 poolId) view returns (bool registered, bool memecoinIsCurrency0, address memecoin, address quoteToken, address creator, address buybackCreatorRecipient, uint16 creatorTaxBps, uint16 protocolFeeShareBps, uint16 buybackBurnBps, uint16 hookFeeBps, uint16 maxInternalPriceImpactBps, bool buybackEnabled, uint64 buybackVestingSeconds)",
]);

export const indexHookAbi = parseAbi(["function FEE_BPS() view returns (uint256)"]);

export const v4QuoterAbi = parseAbi([
  `function quoteExactInputSingle((${POOL_KEY} poolKey, bool zeroForOne, uint128 exactAmount, bytes hookData) params) returns (uint256 amountOut, uint256 gasEstimate)`,
]);

export const v4StateViewAbi = parseAbi([
  "function getSlot0(bytes32 poolId) view returns (uint160 sqrtPriceX96, int24 tick, uint24 protocolFee, uint24 lpFee)",
  "function getLiquidity(bytes32 poolId) view returns (uint128)",
  "function getFeeGrowthInside(bytes32 poolId, int24 tickLower, int24 tickUpper) view returns (uint256 feeGrowthInside0X128, uint256 feeGrowthInside1X128)",
  "function getPositionInfo(bytes32 poolId, address owner, int24 tickLower, int24 tickUpper, bytes32 salt) view returns (uint128 liquidity, uint256 feeGrowthInside0LastX128, uint256 feeGrowthInside1LastX128)",
]);

export const universalRouterAbi = parseAbi(["function execute(bytes commands, bytes[] inputs, uint256 deadline) payable"]);

export const permit2Abi = parseAbi([
  "function approve(address token, address spender, uint160 amount, uint48 expiration)",
  "function allowance(address user, address token, address spender) view returns (uint160 amount, uint48 expiration, uint48 nonce)",
]);

export const v3PositionManagerAbi = parseAbi([
  "function balanceOf(address owner) view returns (uint256)",
  "function tokenOfOwnerByIndex(address owner, uint256 index) view returns (uint256)",
  "function positions(uint256 tokenId) view returns (uint96 nonce, address operator, address token0, address token1, uint24 fee, int24 tickLower, int24 tickUpper, uint128 liquidity, uint256 feeGrowthInside0LastX128, uint256 feeGrowthInside1LastX128, uint128 tokensOwed0, uint128 tokensOwed1)",
  "function mint((address token0, address token1, uint24 fee, int24 tickLower, int24 tickUpper, uint256 amount0Desired, uint256 amount1Desired, uint256 amount0Min, uint256 amount1Min, address recipient, uint256 deadline) params) payable returns (uint256 tokenId, uint128 liquidity, uint256 amount0, uint256 amount1)",
  "function decreaseLiquidity((uint256 tokenId, uint128 liquidity, uint256 amount0Min, uint256 amount1Min, uint256 deadline) params) payable returns (uint256 amount0, uint256 amount1)",
  "function collect((uint256 tokenId, address recipient, uint128 amount0Max, uint128 amount1Max) params) payable returns (uint256 amount0, uint256 amount1)",
  "function burn(uint256 tokenId) payable",
  "function multicall(bytes[] data) payable returns (bytes[] results)",
  "event IncreaseLiquidity(uint256 indexed tokenId, uint128 liquidity, uint256 amount0, uint256 amount1)",
]);

export const v4PositionManagerAbi = parseAbi([
  "function modifyLiquidities(bytes unlockData, uint256 deadline) payable",
  "function ownerOf(uint256 tokenId) view returns (address)",
  "function nextTokenId() view returns (uint256)",
  `function getPoolAndPositionInfo(uint256 tokenId) view returns (${POOL_KEY} poolKey, uint256 info)`,
  "function getPositionLiquidity(uint256 tokenId) view returns (uint128 liquidity)",
  "event Transfer(address indexed from, address indexed to, uint256 indexed id)",
]);
