// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Script, console2} from "forge-std/Script.sol";
import {NetronaRouter} from "../src/NetronaRouter.sol";
import {ERC4626Adapter} from "../src/adapters/ERC4626Adapter.sol";
import {IWETH9} from "../src/interfaces/External.sol";
import {TestDollar, TestVault} from "../src/testkit/TestKit.sol";

/// Robinhood Chain Testnet (46630) only. None of the mainnet protocols exist there, so this deploys:
/// TestDollar (symbol USDG, open faucet), TestVault (ERC-4626 on it), NetronaRouter on the official testnet WETH,
/// and the ERC-4626 adapter, enabled. Env: DEPLOYER_PRIVATE_KEY (read here, never on the command line),
/// FEE_RECIPIENT (default: deployer), FEE_BPS (default 10).
/// Writes deployments/46630.json.
contract DeployTestnet is Script {
    uint256 internal constant TESTNET = 46630;
    /// Official testnet WETH (docs.robinhood.com/chain/protocol-contracts, checked with eth_getCode 2026-11-28).
    address internal constant WETH = 0x7943e237c7F95DA44E0301572D358911207852Fa;

    function run() external {
        require(block.chainid == TESTNET, "Robinhood Chain Testnet (46630) only");
        require(WETH.code.length > 0, "testnet WETH missing");
        uint256 pk = vm.envUint("DEPLOYER_PRIVATE_KEY");
        address deployer = vm.addr(pk);
        address feeTo = vm.envOr("FEE_RECIPIENT", deployer);
        uint16 feeBps = uint16(vm.envOr("FEE_BPS", uint256(10)));

        vm.startBroadcast(pk);
        TestDollar usd = new TestDollar();
        TestVault vault = new TestVault(usd);
        NetronaRouter router = new NetronaRouter(deployer, IWETH9(WETH), feeBps, feeTo);
        ERC4626Adapter erc4626 = new ERC4626Adapter(address(router));
        router.setAdapter(address(erc4626), true);
        // Seed the vault so its share price is live from the first page view.
        usd.faucet();
        usd.approve(address(vault), 100e6);
        vault.deposit(100e6, deployer);
        vm.stopBroadcast();

        string memory k = "deploy";
        vm.serializeUint(k, "chainId", block.chainid);
        vm.serializeAddress(k, "weth", WETH);
        vm.serializeAddress(k, "owner", deployer);
        vm.serializeAddress(k, "feeRecipient", feeTo);
        vm.serializeAddress(k, "testDollar", address(usd));
        vm.serializeAddress(k, "testVault", address(vault));
        vm.serializeAddress(k, "router", address(router));
        string memory json = vm.serializeAddress(k, "erc4626Adapter", address(erc4626));
        vm.writeJson(json, vm.envOr("DEPLOY_OUT", string("./deployments/46630.json")));
        console2.log("router", address(router));
        console2.log("testDollar", address(usd));
        console2.log("testVault", address(vault));
    }
}
