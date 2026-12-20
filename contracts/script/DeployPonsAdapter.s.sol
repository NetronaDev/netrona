// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Script, console2} from "forge-std/Script.sol";
import {UniswapV4HookAdapter} from "../src/adapters/UniswapV4HookAdapter.sol";
import {IWETH9, IPoolManager} from "../src/interfaces/External.sol";
import {Rh} from "./Addresses.sol";

/// Deploys two UniswapV4HookAdapter instances next to the live NetronaRouter, one fixed to each checked Pons hook. It
/// does not enable them: the router owner (the Safe) calls `setAdapter(adapter, true)` for each after checking the
/// verified source. Then add `"uniswapV4PonsAdapter"` (gen3) and `"uniswapV4PonsV2Adapter"` (v2) to
/// sdk/data/deployment.4663.json and contracts/deployments/4663.json.
/// Env: ROUTER (the live NetronaRouter).
contract DeployPonsAdapter is Script {
    /// PonsV2MemeHook gen3: Sourcify exact_match, checked 2026-12-20.
    address internal constant PONS_HOOK = 0xB496109611aAFb4F4B3792fff19F7bc80e5D65Cc;
    /// PonsV2MemeHook v2: Sourcify match, checked 2026-12-20.
    address internal constant PONS_V2_HOOK = 0xE5e702641Ea86F4ae6cC3cDaeD2B886f976Be044;

    function run() external returns (UniswapV4HookAdapter a, UniswapV4HookAdapter b) {
        require(block.chainid == Rh.CHAIN_ID, "Robinhood Chain (4663) or its fork only");
        address router = vm.envAddress("ROUTER");
        require(router.code.length > 0 && PONS_HOOK.code.length > 0 && PONS_V2_HOOK.code.length > 0 && Rh.UNI_V4_POOL_MANAGER.code.length > 0, "code");
        vm.startBroadcast();
        a = new UniswapV4HookAdapter(router, IPoolManager(Rh.UNI_V4_POOL_MANAGER), IWETH9(Rh.WETH), PONS_HOOK);
        b = new UniswapV4HookAdapter(router, IPoolManager(Rh.UNI_V4_POOL_MANAGER), IWETH9(Rh.WETH), PONS_V2_HOOK);
        vm.stopBroadcast();
        console2.log("uniswapV4PonsAdapter (Pons gen3)", address(a));
        console2.log("uniswapV4PonsV2Adapter (Pons v2)", address(b));
        console2.log("Next, from the router owner: setAdapter(adapter, true) on", router);
    }
}
