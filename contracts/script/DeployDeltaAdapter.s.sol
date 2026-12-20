// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Script, console2} from "forge-std/Script.sol";
import {DeltaVaultAdapter, IDeltaVaultFactory} from "../src/adapters/DeltaVaultAdapter.sol";
import {ISwapRouter02} from "../src/interfaces/External.sol";
import {Rh} from "./Addresses.sol";

/// Deploys DeltaVaultAdapter next to the live NetronaRouter. It does not enable it: the router owner (the Safe) calls
/// `setAdapter(adapter, true)` after checking the verified source of the adapter. Then add `"deltaVaultAdapter"` to
/// sdk/data/deployment.4663.json and contracts/deployments/4663.json.
/// Env: ROUTER (the live NetronaRouter).
contract DeployDeltaAdapter is Script {
    /// Delta VaultFactory: no verified source, not a proxy; read from bytecode, logs and simulation on 2026-12-20.
    address internal constant DELTA_VAULT_FACTORY = 0x68EDc4948F60D21c4a7Dcbb8Ed4500cE6D0b153c;

    function run() external returns (DeltaVaultAdapter a) {
        require(block.chainid == Rh.CHAIN_ID, "Robinhood Chain (4663) or its fork only");
        address router = vm.envAddress("ROUTER");
        require(
            router.code.length > 0 && DELTA_VAULT_FACTORY.code.length > 0 && Rh.UNI_V3_SWAP_ROUTER02.code.length > 0,
            "code"
        );
        vm.startBroadcast();
        a = new DeltaVaultAdapter(router, IDeltaVaultFactory(DELTA_VAULT_FACTORY), ISwapRouter02(Rh.UNI_V3_SWAP_ROUTER02));
        vm.stopBroadcast();
        console2.log("deltaVaultAdapter", address(a));
        console2.log("Next, from the router owner: setAdapter(adapter, true) on", router);
    }
}
