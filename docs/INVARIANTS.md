# Money invariants

These hold for every code path. Each one has a test; the test name is in brackets.

## NetronaRouter (atomic mode)
1. **No custody.** After `execute` returns, the router's balance of every token it touched equals its balance before the call. Leftovers go to the caller (input token) or the recipient (everything else). [`testFuzz_conservation`, `test_partialAdapterRefundsUnspentInput`, `test_donatedDustIsNotPaidOut`]
2. **Allowlisted adapters only.** A step whose adapter is not on the allowlist reverts with `UnknownAdapter`. The router never calls an address taken from calldata otherwise. [`test_revert_unknownAdapter`, `test_revert_disabledAdapter`, `test_revert_adapterCalledDirectly`]
3. **Chain continuity.** Step *i*'s `tokenIn` equals step *i-1*'s `tokenOut`; the first step takes the plan's input (WETH for ETH). A terminal step (tokenOut = 0, e.g. Morpho supply) must be last. [`test_revert_brokenChain`, `test_revert_firstStepMustUsePlanInput`, `test_revert_terminalStepNotLast`, `test_revert_tooManySteps`]
4. **Output is measured, not trusted.** Each step's output is the router's balance delta, never the adapter's return value. A lying adapter cannot inflate it. [`test_revert_lyingAdapterCaughtByBalanceCheck`]
5. **Minimums.** Every step checks `out >= minOut` (`StepSlippage`), and the final output checks `minFinalOut` (`FinalSlippage`). [`test_revert_stepSlippage`, `test_revert_finalSlippage`]
6. **Deadline.** `block.timestamp > deadline` reverts `Expired`. [`test_revert_expired`]
7. **Exact input.** The router pulls exactly `amountIn` and checks the received delta; fee-on-transfer tokens revert `TransferAmountMismatch`. ETH input requires `msg.value == amountIn`. [`test_revert_feeOnTransferInput`, `test_revert_ethAmountMismatch`, `test_revert_ethWithWrongToken`]
8. **Fee.** `feeBps <= 50` (0.5%) is enforced in `setFee`. The fee is taken from the input before the first step and sent to `feeRecipient`; it is shown in the plan before signing. [`test_feeCap`, `test_swapThenDepositIntoVault`, `test_nativeEthInViaSwapToMorphoSupply`]
9. **Reentrancy.** `execute` is `nonReentrant`; an adapter re-entering reverts. [`test_revert_reentrancy`]
10. **Pause.** `pause()` stops `execute`; the planner then falls back to stepwise execution, which uses no Netrona contract. [`test_revert_paused`]
11. **Ownership.** Two-step transfer (`Ownable2Step`). Mainnet owner is a Safe multisig. [`test_ownershipTwoStep`, `test_onlyOwnerAdmin`]
12. **ETH.** `receive()` accepts ETH only from WETH (unwrap). [`test_revert_directEthTransfer`]

## Adapters
13. Each adapter only calls its protocol's official contracts (addresses fixed at deploy, checked for code in `Deploy.s.sol`) and refuses a market that does not fit. [`test_revert_noPool`, `test_revert_vaultAssetMismatch`, `test_revert_morphoLoanTokenMismatch`; fork: `test_fork_*`]
14. Approvals to the protocol are exact and cleared after the call (`_approveExact` / `_clearApproval`).
15. Outputs are sent to the router, never kept.

## Planner and site (stepwise mode)
16. Every swap transaction carries its own minimum (`amountOutMinimum`), derived from a fresh on-chain quote and the user's slippage.
17. Each later step spends only the previous step's guaranteed minimum, so no step can fail for lack of balance. Anything received above the minimum stays in the user's wallet.
18. Transactions are sent one at a time; the next is sent only after the previous receipt is `success` (checkpoint).
19. Approvals are exact amounts for that step.
20. The sign button stays off until the simulation of every transaction from the user's address passes and shows no transfer out of the wallet to an address the plan does not name. The only unnamed destination allowed is the zero address for the share token of a vault the plan withdraws from (the redeem burn). Tested in `sdk/test/simulate.test.ts`.
21. A quote older than 3 minutes must be refreshed before signing.
22. Markets with no liquidity at the indexed block are theoretical edges; the router never routes through them automatically.

## Borrow and repay (Morpho Blue, step by step only)
23. Borrow and repay never go through the router; the user calls Morpho directly, so no authorization is granted to any contract. The planner forces step-by-step mode when a workflow holds them.
24. Borrow: the collateral approval is exact and spent by `supplyCollateral`; the borrow amount is computed from the live oracle price, existing collateral and debt (`borrowFor`), at most the chosen share of the liquidation LTV (default 50%, warning above 80%), and never more than the market's free liquidity. [`borrowFor` tests in `sdk/test/core.test.ts`]
25. Repay in full repays by shares, so no dust debt is left; its approval is the debt plus 0.1% for interest that accrues before the block, and a final transaction sets the Morpho allowance back to zero. A partial repay repays by assets with an exact approval. Rehearsed on a mainnet fork 2026-11-28: borrow shares 0 and allowance 0 afterwards.

## NetronaAutomation
26. A run can only execute the route the owner signed: `run` checks the hash of the steps. [`test_rejectsAnyOtherRoute`, `test_createChecksTheRoute`]
27. The output always goes to the rule's owner; the caller gets nothing. [`test_runsOnScheduleAndPaysTheOwner`]
28. Each run pulls exactly `amountPerRun` from the owner, at most `maxRuns` times, never before `lastRun + interval` and never after `expiry`. [`test_runsOnScheduleAndPaysTheOwner`, `test_expiryStopsRuns`]
29. A route that returns a token must have a minimum per run; a run below it reverts. [`test_priceFloorBlocksABadRun`, `test_swapRouteRespectsTheFloor`]
30. After every run the automation contract holds nothing and its router approval is zero. [`testFuzz_runNeverLeavesFunds`]
31. The owner can cancel at any time, also while the contract is paused; the site also sets the remaining allowance back to zero. [`test_ownerCancelsEvenWhenPaused`]
32. The budget approval is exactly amount per run times runs. Without allowance or balance a run reverts and changes nothing. [`test_noAllowanceMeansNoRun`]

## NetronaRegistry
33. Listing is permissionless and grants no execution right; only the router allow-list does. Spec size and protocol id format are capped. Only the author withdraws a workflow; only the owner sets a tier. [`test_publishForkAndWithdraw`, `test_publishLimits`, `test_adapterTiers`, `test_adapterChecks`]
34. The site shows a published workflow only after it validates against the current registry; otherwise it is listed as hidden with the reason.

## Uniswap V4 adapter (atomic)
35. Only hook-free pools: a PoolKey with a hooks address reverts `HookedPool`; the pool must hold the router's token in the asked direction (`WrongPool`). The planner also skips pools with an LP fee above 1% or no liquidity (`v4Blocker`). [`test_fork_v4RefusesHookedPoolsAndOutsiders`]
36. `unlockCallback` accepts only the PoolManager; ETH is accepted only from WETH and the PoolManager. The adapter settles exactly the input, takes the output, wraps native ETH back to WETH and sends everything to the router; it ends with no balance. [`test_fork_usdgToAaplViaUniswapV4`]

## Liquidity (Uniswap V3 and V4, step by step only)
37. Adding liquidity never goes through the router; the position NFT is minted straight to the user. The planner forces step by step mode.
38. A zap swaps only the share the chosen range needs, on the same pool, with its own minimum; the mint spends the swap's minimum, not its quote, and carries minimum amounts (V3 `amount0Min`/`amount1Min`) or a minimum liquidity computed at the slippage bound (V4). Anything left over stays in the user's wallet.
39. Approvals are exact: to the Position Manager (V3), or to Permit2 plus a Permit2 allowance for one spender with a 30 minute expiry (V4, Universal Router). A leftover allowance can only be spent by a call the owner signs, because both managers pull from `msg.sender` only.
40. Collect, withdraw and close are built from a fresh read of the position, sent only by its owner, with minimum amounts from the user's slippage, and simulated from the owner before signing. Closing burns the NFT after taking everything.

## Uniswap V4 hook adapter (Pons pools, atomic)
41. One hook per adapter: `UniswapV4HookAdapter.hook` is set at deploy; a PoolKey with any other hooks address, or none, reverts `OtherHook`; the pool must hold the router's token in the asked direction (`WrongPool`). [`test_fork_refusesOtherHooksAndOutsiders`]
42. The adapter settles what the PoolManager's delta asks, never more than the step's input (`Overcharged`); the hook's fee is part of that delta, so the router measures the output after it. Same callback and ETH rules as #36; the adapter ends with no balance. [`test_fork_ethToNtrAndBack`, `test_fork_usdgToOrbioAgentInOnePlan`, `test_fork_orbioAgentOnTheV2HookBothWays`]
43. Step and final minimums hold through a hooked pool. [`test_fork_minimumStillHolds`]
44. Until the owner allowlists an adapter, the planner's "auto" mode runs a plan that needs it step by step (straight to the protocol, no Netrona contract), both for a swap route through it and for any other step on it (a Delta deposit); a workflow that asked for atomic gets the error instead. When "auto" has an atomic plan but a swap could also use an adapter the router does not run, it plans both and takes step by step only if every branch gets at least as much and one gets over 1% more, and says so in a warning.

## Orbio CREDIT exchange adapter (atomic)
45. One direction and one book: `OrbioExchangeAdapter` takes USDG in and gives CREDIT out on the exchange fixed at deploy, whose `usdg()` and `credit()` must match (`WrongTokens`); any other pair reverts. [`test_fork_refusesOtherTokensAndOutsiders`]
46. The adapter approves exactly the step's USDG, clears the approval after `buy`, and sweeps every unspent USDG and all CREDIT to the router; it can never be charged more than the step's input (`Overcharged`). USDG the book cannot use returns to the user. [`test_fork_usdgToCredit`, `test_fork_ethToCreditInOnePlan`, `test_fork_budgetAboveTheBookIsRefunded`]
47. Step and final minimums hold; a paused exchange reverts the whole plan and the user keeps the input. [`test_fork_minimumStillHolds`, `test_fork_pausedBookReverts`]

## Delta stake vault adapter (atomic)
48. Only Delta vaults: `DeltaVaultAdapter` accepts a vault only if it has code and the factory fixed at deploy returns it from `vaultOf(vault.pool())`; the step's token must be the vault's token0 or token1, and a withdraw must name the vault it burns. Anything else reverts (`NotDeltaVault`, `NotVaultToken`). [`test_fork_refusesWhatIsNotADeltaVault`]
49. Nothing is left in the vault: Delta keeps whatever does not fit the pool ratio, so the adapter swaps part of the input in the vault's own pool and sizes both deposit amounts on chain from `slot0` at that moment (same rounding as `deltaRatioAmounts` in the SDK). What does not fit stays with the adapter and goes out in the same call: the step's token to the router, the pair's other token to the user, because the router refunds only tokens in the plan. [`test_fork_ethIntoDeltaStakedForTheUser`, `test_fork_nvdaIntoDelta`]
50. Shares are never held for the user: the adapter stakes every share it receives into the vault's farm with `stakeFor(onBehalf)`, approving the farm exactly that amount and clearing it; the user alone can unstake. A deposit is a terminal step (tokenOut zero), so its minimum is `minShares` in the step data, checked before staking. [`test_fork_minimumSharesHolds`]
51. Withdraw takes unstaked shares from the router, pays out both tokens pro rata and swaps the other one to the step's token; step and final minimums hold as for any swap. Exact approvals, cleared after use, and router and adapter end with no balance. [`test_fork_withdrawToWethAndToNvda`, `test_fork_usdgThroughWethIntoDelta`]
52. Taking a stake back (portfolio, `/api/v1/delta/prepare`) is built from a fresh read and sent only by the owner: `exit()` unstakes every share and pays the reward (`claim()` when only a reward is left), then `withdraw` burns all shares with both minimums 0.5% under what they pay at that block; the calls are simulated in order from the owner before the wallet sees them. The reward shown follows the farm's own sums (balances * currentAccRewardPerShare / 1e18 - rewardDebt + rewards, less the claim fee). [`delta.test.ts`, checked against claim() in a simulation]

## Priors credit pool adapter (atomic)
53. One pool, one token: `PriorsPoolAdapter` deposits only into the pool fixed at deploy and only USDG (the pool's `usdg()`, checked in the constructor); any other token, a non-zero tokenOut, or a call not from the router reverts. [`test_fork_refusesOtherTokensAndOutsiders`]
54. Shares go to the user, never to Netrona: the adapter calls `deposit(amountIn, onBehalf, minShares)`, so the pool credits `onBehalf` directly; it approves exactly `amountIn`, clears the approval and ends with no USDG. A deposit is a terminal step (tokenOut zero); its minimum is `minShares` in the step data, which the pool enforces (`SlippageShares`). [`test_fork_depositCreditsUser`, `test_fork_minSharesHolds`]
55. A paused pool reverts the whole plan and the user keeps the input. Withdraws are never routed: the user sends `withdraw` from Positions, which shows the 7 day early exit fee and the idle USDG the pool can pay before signing. [`test_fork_pausedPoolReverts`]

## Texel credits (wallet only)
56. A Texel payment is one `transfer` of USDG from the user's wallet to the credits contract fixed in the SDK, 5 to 1,000 USDG, with no approval. It never goes through the router, in "atomic" mode either, because Texel credits the sender; automation refuses it for the same reason. [`sdk/test/texel.test.ts`]

## NTR lock, payments and fee burner
57. A lock belongs to the account that made it: only that account can start or cancel its notice and withdraw, and it gets back exactly what it locked. There is no owner. [`test_nobodyTouchesAnotherLock`, `testFuzz_roundTripReturnsEverything`]
58. NTR under notice stops counting for its subject at once and cannot leave before 7 days; a second request restarts the notice for the whole leaving amount. [`test_leavingTakesTheFullNotice`, `test_secondRequestRestartsTheNotice`]
59. `NetronaWorkflowPay` never holds a balance: a tip or a price goes from payer to author in one transfer, all of it. [`testFuzz_tipsGoStraightThrough`, `test_buyPaysTheAuthorAndLeavesAReceipt`]
60. A buyer never pays more than the `maxPrice` they signed, and pays once per plan. A receipt outlives the listing. [`test_aRaisedPriceIsNotCharged`, `test_receiptOutlivesTheListing`]
61. NTR leaves `NetronaFeeBurner` only by burning. The operator can only call a route that ends in NTR with a minimum above zero, and everything bought is burned in the same transaction. [`test_theOperatorCanOnlyReachNtr`, `test_minimumsHold`, `testFuzz_everythingBoughtIsBurned`]
62. The owner of the burner can move out other tokens, never NTR. [`test_ownerMovesOutOtherTokensNeverNtr`]
63. The burner cannot stop the router: the router only transfers its fee to the address, it never calls it. [`test_aBrokenBurnerNeverStopsTheRouter`]
64. Every NTR approval the site asks for is the exact amount of that call. Approvals for orders are the sum of what the wallet's open orders may still spend; cancelling one lowers it to the rest. [`sdk/test/ntr.test.ts`, mainnet simulation 2026-12-22]
65. A failed balance read gives the free limits, never more, and is tried again on the next request. Holding NTR is never needed to cancel an order, leave a lock or withdraw.
66. The full text of a paid plan is served only to its author or to a wallet the chain says has bought it, and only when it matches the hash on chain. [`web/test/ntr-routes.test.ts`]
67. Netrona Pass opens at exactly 1,000,000 NTR read from the chain. One unit less, or a balance that cannot be read, gives no Pass. [`sdk/test/ntr.test.ts`, `web/test/ntr-routes.test.ts`]
68. The Pass changes only how often the keeper checks an order. The order's price, budget, end date and slot limit are the same, an order is not sent twice, and orders without the Pass keep their 60 second check. [`sdk/test/ntr.test.ts`, mainnet fork run 2026-12-23]

## Blend baskets (wallet only)
69. A basket is bought and sold by the user's own wallet calling BlendRouter, with an exact approval, the step's minimum and a deadline; Netrona has no contract in the path, so a plan with a basket step always runs step by step and cannot be automated. Workflows take only the baskets listed in `sdk/src/adapters/blend.ts`, because anyone can create one. The router pays the Uniswap V4 PoolManager straight from the wallet, so the PoolManager is a named destination for these plans. [`sdk/test/blend.test.ts`, mainnet simulation 2026-12-26]
