// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Script, console2} from "forge-std/Script.sol";
import {PriorsPoolAdapter, IPriorsCreditPool} from "../src/adapters/PriorsPoolAdapter.sol";
import {Rh} from "./Addresses.sol";

/// Deploys PriorsPoolAdapter next to the live NetronaRouter. It does not enable it: the router owner (the Safe) calls
/// `setAdapter(adapter, true)` after checking the verified source. Then add `"priorsPoolAdapter"` to
/// contracts/deployments/4663.json and run `node scripts/sync-deployment.mjs`.
/// Env: ROUTER (the live NetronaRouter); DEPLOYER_PRIVATE_KEY only for a real broadcast.
contract DeployPriorsAdapter is Script {
    /// Priors CreditPoolV2 (Sourcify exact_match, not a proxy, checked 2026-12-21).
    address internal constant PRIORS_POOL = 0x281210097f0de7A8FB6F87310AF0f089c9C8DE21;

    function run() external returns (PriorsPoolAdapter a) {
        require(block.chainid == Rh.CHAIN_ID, "Robinhood Chain (4663) or its fork only");
        address router = vm.envAddress("ROUTER");
        require(router.code.length > 0 && PRIORS_POOL.code.length > 0, "code");
        require(IPriorsCreditPool(PRIORS_POOL).usdg() == Rh.USDG, "pool asset");
        uint256 key = vm.envOr("DEPLOYER_PRIVATE_KEY", uint256(0));
        if (key == 0) vm.startBroadcast();
        else vm.startBroadcast(key);
        a = new PriorsPoolAdapter(router, IPriorsCreditPool(PRIORS_POOL));
        vm.stopBroadcast();
        console2.log("priorsPoolAdapter", address(a));
        console2.log("Next, from the router owner: setAdapter(adapter, true) on", router);
    }
}
