// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Script, console2} from "forge-std/Script.sol";
import {NetronaRouter} from "../src/NetronaRouter.sol";
import {UniswapV3Adapter} from "../src/adapters/UniswapV3Adapter.sol";
import {ERC4626Adapter} from "../src/adapters/ERC4626Adapter.sol";
import {MorphoBlueAdapter} from "../src/adapters/MorphoBlueAdapter.sol";
import {UniswapV4Adapter} from "../src/adapters/UniswapV4Adapter.sol";
import {NetronaRegistry} from "../src/NetronaRegistry.sol";
import {NetronaAutomation} from "../src/NetronaAutomation.sol";
import {IWETH9, ISwapRouter02, IUniswapV3Factory, IMorphoBlue, IPoolManager} from "../src/interfaces/External.sol";
import {Rh} from "./Addresses.sol";

/// Deploys NetronaRouter and the five adapters on Robinhood Chain (or a fork of it), enables the adapters, deploys
/// NetronaRegistry (lists the five adapters as Maintained) and NetronaAutomation, then starts the ownership transfer of
/// router, registry and automation to OWNER (a Safe on mainnet; it must call acceptOwnership on each).
/// Env: OWNER (final owner), FEE_RECIPIENT, FEE_BPS (default 10). Writes deployments/<chainId>.json.
contract Deploy is Script {
    struct Out {
        NetronaRouter router;
        UniswapV3Adapter uniswapV3;
        ERC4626Adapter erc4626;
        MorphoBlueAdapter morphoBlue;
        UniswapV4Adapter uniswapV4;
        NetronaRegistry registry;
        NetronaAutomation automation;
    }

    function run() external returns (Out memory o) {
        require(block.chainid == Rh.CHAIN_ID, "Robinhood Chain (4663) or its fork only");
        _checkCode();
        address finalOwner = vm.envAddress("OWNER");
        address feeTo = vm.envAddress("FEE_RECIPIENT");
        uint16 feeBps = uint16(vm.envOr("FEE_BPS", uint256(10)));

        vm.startBroadcast();
        o = deployAll(msg.sender, feeBps, feeTo);
        if (finalOwner != msg.sender) {
            o.router.transferOwnership(finalOwner);
            o.registry.transferOwnership(finalOwner);
            o.automation.transferOwnership(finalOwner);
        }
        vm.stopBroadcast();

        string memory k = "deploy";
        vm.serializeUint(k, "chainId", block.chainid);
        // no startBlock: on Robinhood Chain (Arbitrum Orbit) block.number inside the EVM is the L1 block number
        vm.serializeAddress(k, "router", address(o.router));
        vm.serializeAddress(k, "uniswapV3Adapter", address(o.uniswapV3));
        vm.serializeAddress(k, "erc4626Adapter", address(o.erc4626));
        vm.serializeAddress(k, "morphoBlueAdapter", address(o.morphoBlue));
        vm.serializeAddress(k, "uniswapV4Adapter", address(o.uniswapV4));
        vm.serializeAddress(k, "registry", address(o.registry));
        string memory json = vm.serializeAddress(k, "automation", address(o.automation));
        // Fork rehearsals set DEPLOY_OUT (e.g. ./deployments/4663-fork.json) so they never overwrite the mainnet file.
        string memory outFile = vm.envOr("DEPLOY_OUT", string.concat("./deployments/", vm.toString(block.chainid), ".json"));
        vm.writeJson(json, outFile);
        console2.log("router", address(o.router));
    }

    function deployAll(address owner, uint16 feeBps, address feeTo) public returns (Out memory o) {
        o.router = new NetronaRouter(owner, IWETH9(Rh.WETH), feeBps, feeTo);
        o.uniswapV3 = new UniswapV3Adapter(
            address(o.router), ISwapRouter02(Rh.UNI_V3_SWAP_ROUTER02), IUniswapV3Factory(Rh.UNI_V3_FACTORY)
        );
        o.erc4626 = new ERC4626Adapter(address(o.router));
        o.morphoBlue = new MorphoBlueAdapter(address(o.router), IMorphoBlue(Rh.MORPHO_BLUE));
        o.router.setAdapter(address(o.uniswapV3), true);
        o.router.setAdapter(address(o.erc4626), true);
        o.uniswapV4 = new UniswapV4Adapter(address(o.router), IPoolManager(Rh.UNI_V4_POOL_MANAGER), IWETH9(Rh.WETH));
        o.router.setAdapter(address(o.morphoBlue), true);
        o.router.setAdapter(address(o.uniswapV4), true);
        o.registry = new NetronaRegistry(owner);
        o.automation = new NetronaAutomation(owner, o.router);
        _list(o.registry, address(o.uniswapV3), "uniswap-v3");
        _list(o.registry, address(o.erc4626), "erc4626");
        _list(o.registry, address(o.morphoBlue), "morpho-blue");
        _list(o.registry, address(o.uniswapV4), "uniswap-v4");
    }

    function _list(NetronaRegistry r, address adapter, string memory id) internal {
        r.submitAdapter(adapter, id, "Netrona adapter. Source: github.com/NetronaDev/netrona, contracts/src/adapters");
        r.setTier(adapter, NetronaRegistry.Tier.Maintained);
    }

    function _checkCode() internal view {
        address[6] memory a = [
            Rh.WETH, Rh.USDG, Rh.UNI_V3_FACTORY, Rh.UNI_V3_SWAP_ROUTER02, Rh.MORPHO_BLUE, Rh.UNI_V4_POOL_MANAGER
        ];
        for (uint256 i; i < a.length; ++i) {
            require(a[i].code.length > 0, "external contract missing");
        }
    }
}
