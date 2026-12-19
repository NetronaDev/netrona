// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Script, console2} from "forge-std/Script.sol";
import {NetronaCuratedList} from "../src/features/NetronaCuratedList.sol";
import {NetronaPositionGuard} from "../src/features/NetronaPositionGuard.sol";
import {NetronaYieldRotator} from "../src/features/NetronaYieldRotator.sol";
import {NetronaStrategyFactory} from "../src/features/NetronaStrategyFactory.sol";
import {IMorphoGuardView, INetronaRegistryView, ICuratedList} from "../src/features/IFeatureExternal.sol";
import {Rh} from "./Addresses.sol";

/// Deploys the post-launch feature contracts on Robinhood Chain (or a fork of it): NetronaCuratedList with the four
/// curated vaults of sdk/data/curated-vaults.4663.json, NetronaPositionGuard (Morpho Blue), NetronaYieldRotator and,
/// when REGISTRY is set (a deployed NetronaRegistry), NetronaStrategyFactory. Ownable contracts start their two-step
/// transfer to OWNER (the Safe calls acceptOwnership). The factory has no owner.
/// Env: OWNER, optional REGISTRY, optional DEPLOY_OUT (default ./deployments/<chainId>-features.json).
contract DeployFeatures is Script {
    function curatedVaults() internal pure returns (address[] memory v) {
        v = new address[](4);
        v[0] = 0xBeEff033F34C046626B8D0A041844C5d1A5409dd; // Steakhouse USDG
        v[1] = 0xd0dACE70434fF7567b108B5a8c2a36C150C830FE; // Galaxy USDG RH Stock Tokens
        v[2] = 0x8c258F25fc6fBe3f01ccC828E2C3840A46a4a9A2; // Yearn Stonk USDG
        v[3] = 0x9e3a02c5b5AF0844E3DcD62c388db6cb89E7aACE; // MEV Capital USDG
    }

    function run() external {
        require(block.chainid == Rh.CHAIN_ID, "Robinhood Chain (4663) or its fork only");
        require(Rh.MORPHO_BLUE.code.length > 0, "Morpho Blue missing");
        address finalOwner = vm.envAddress("OWNER");
        address registry = vm.envOr("REGISTRY", address(0));
        address[] memory vaults = curatedVaults();
        for (uint256 i; i < vaults.length; i++) require(vaults[i].code.length > 0, "curated vault missing");

        vm.startBroadcast();
        NetronaCuratedList curated = new NetronaCuratedList(msg.sender, vaults);
        NetronaPositionGuard guard = new NetronaPositionGuard(msg.sender, IMorphoGuardView(Rh.MORPHO_BLUE));
        NetronaYieldRotator rotator = new NetronaYieldRotator(msg.sender, ICuratedList(address(curated)));
        NetronaStrategyFactory factory;
        if (registry != address(0)) factory = new NetronaStrategyFactory(INetronaRegistryView(registry), ICuratedList(address(curated)));
        if (finalOwner != msg.sender) {
            curated.transferOwnership(finalOwner);
            guard.transferOwnership(finalOwner);
            rotator.transferOwnership(finalOwner);
        }
        vm.stopBroadcast();

        string memory k = "features";
        vm.serializeUint(k, "chainId", block.chainid);
        // the *Block keys (first L2 block to scan) are filled from the receipts by hand: block.number here is the L1 block
        vm.serializeAddress(k, "curatedList", address(curated));
        vm.serializeAddress(k, "positionGuard", address(guard));
        vm.serializeAddress(k, "strategyFactory", address(factory));
        string memory json = vm.serializeAddress(k, "yieldRotator", address(rotator));
        string memory outFile = vm.envOr("DEPLOY_OUT", string.concat("./deployments/", vm.toString(block.chainid), "-features.json"));
        vm.writeJson(json, outFile);
        console2.log("curatedList", address(curated));
        console2.log("positionGuard", address(guard));
        console2.log("yieldRotator", address(rotator));
        console2.log("strategyFactory", address(factory));
    }
}
