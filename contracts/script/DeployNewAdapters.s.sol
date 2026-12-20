// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Script, console2} from "forge-std/Script.sol";
import {OrbioExchangeAdapter, IOrbioExchange} from "../src/adapters/OrbioExchangeAdapter.sol";
import {DeltaVaultAdapter, IDeltaVaultFactory} from "../src/adapters/DeltaVaultAdapter.sol";
import {UniswapV4HookAdapter} from "../src/adapters/UniswapV4HookAdapter.sol";
import {IWETH9, IPoolManager, ISwapRouter02} from "../src/interfaces/External.sol";
import {Rh} from "./Addresses.sol";

/// Deploys the four adapters that are built but not yet on the router, in one run so one broadcast file holds them:
/// Orbio CREDIT exchange, Delta vaults, and one Uniswap V4 hook adapter for each checked Pons hook. It enables
/// nothing: the router owner (the Safe) calls `setAdapter(adapter, true)` for each, from the batch that
/// `node scripts/adapter-batch.mjs batch` writes. Steps: docs/DEPLOY-ADAPTERS.md.
/// Env: ROUTER (the live NetronaRouter); DEPLOYER_PRIVATE_KEY only for a real broadcast.
contract DeployNewAdapters is Script {
    /// Orbio's CREDIT exchange (ERC1967 proxy to OrbioExchange, Sourcify exact_match, checked 2026-12-20).
    address internal constant ORBIO_EXCHANGE = 0x6951fFd32630b05e06F50062AEA801625A58eBC0;
    address internal constant CREDIT = 0xE33322DA1380e61E5Ae5DfB21e7f62924c73004C;
    /// Delta VaultFactory: no verified source, not a proxy; read from bytecode, logs and simulation on 2026-12-20.
    address internal constant DELTA_VAULT_FACTORY = 0x68EDc4948F60D21c4a7Dcbb8Ed4500cE6D0b153c;
    /// PonsV2MemeHook gen3: Sourcify exact_match, checked 2026-12-20.
    address internal constant PONS_HOOK = 0xB496109611aAFb4F4B3792fff19F7bc80e5D65Cc;
    /// PonsV2MemeHook v2: Sourcify match, checked 2026-12-20.
    address internal constant PONS_V2_HOOK = 0xE5e702641Ea86F4ae6cC3cDaeD2B886f976Be044;

    function run()
        external
        returns (
            OrbioExchangeAdapter orbio,
            DeltaVaultAdapter delta,
            UniswapV4HookAdapter pons,
            UniswapV4HookAdapter ponsV2
        )
    {
        require(block.chainid == Rh.CHAIN_ID, "Robinhood Chain (4663) or its fork only");
        address router = vm.envAddress("ROUTER");
        require(router.code.length > 0, "router code");
        require(ORBIO_EXCHANGE.code.length > 0 && CREDIT.code.length > 0, "orbio code");
        require(DELTA_VAULT_FACTORY.code.length > 0 && Rh.UNI_V3_SWAP_ROUTER02.code.length > 0, "delta code");
        require(
            PONS_HOOK.code.length > 0 && PONS_V2_HOOK.code.length > 0 && Rh.UNI_V4_POOL_MANAGER.code.length > 0,
            "pons code"
        );

        // The key comes through env from scripts/adapter-batch.mjs, never argv; without it this is a dry run (--sender).
        uint256 key = vm.envOr("DEPLOYER_PRIVATE_KEY", uint256(0));
        if (key == 0) vm.startBroadcast();
        else vm.startBroadcast(key);
        orbio = new OrbioExchangeAdapter(router, IOrbioExchange(ORBIO_EXCHANGE), Rh.USDG, CREDIT);
        delta = new DeltaVaultAdapter(
            router, IDeltaVaultFactory(DELTA_VAULT_FACTORY), ISwapRouter02(Rh.UNI_V3_SWAP_ROUTER02)
        );
        pons = new UniswapV4HookAdapter(router, IPoolManager(Rh.UNI_V4_POOL_MANAGER), IWETH9(Rh.WETH), PONS_HOOK);
        ponsV2 = new UniswapV4HookAdapter(router, IPoolManager(Rh.UNI_V4_POOL_MANAGER), IWETH9(Rh.WETH), PONS_V2_HOOK);
        vm.stopBroadcast();

        console2.log("orbioExchangeAdapter", address(orbio));
        console2.log("deltaVaultAdapter", address(delta));
        console2.log("uniswapV4PonsAdapter (Pons gen3)", address(pons));
        console2.log("uniswapV4PonsV2Adapter (Pons v2)", address(ponsV2));
        console2.log("Next: node scripts/adapter-batch.mjs batch, then the Safe signs setAdapter for each on", router);
    }
}
