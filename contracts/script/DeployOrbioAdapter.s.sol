// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Script, console2} from "forge-std/Script.sol";
import {OrbioExchangeAdapter, IOrbioExchange} from "../src/adapters/OrbioExchangeAdapter.sol";
import {Rh} from "./Addresses.sol";

/// Deploys OrbioExchangeAdapter next to the live NetronaRouter. It does not enable it: the router owner (the Safe)
/// calls `setAdapter(adapter, true)` after checking the verified source. Then add `"orbioExchangeAdapter"` to
/// sdk/data/deployment.4663.json and contracts/deployments/4663.json.
/// Env: ROUTER (the live NetronaRouter).
contract DeployOrbioAdapter is Script {
    /// Orbio's CREDIT exchange (ERC1967 proxy to OrbioExchange, Sourcify exact_match, checked 2026-12-20).
    address internal constant EXCHANGE = 0x6951fFd32630b05e06F50062AEA801625A58eBC0;
    address internal constant CREDIT = 0xE33322DA1380e61E5Ae5DfB21e7f62924c73004C;

    function run() external returns (OrbioExchangeAdapter a) {
        require(block.chainid == Rh.CHAIN_ID, "Robinhood Chain (4663) or its fork only");
        address router = vm.envAddress("ROUTER");
        require(router.code.length > 0 && EXCHANGE.code.length > 0 && CREDIT.code.length > 0, "code");
        vm.startBroadcast();
        a = new OrbioExchangeAdapter(router, IOrbioExchange(EXCHANGE), Rh.USDG, CREDIT);
        vm.stopBroadcast();
        console2.log("orbioExchangeAdapter", address(a));
        console2.log("Next, from the router owner: setAdapter(adapter, true) on", router);
    }
}
