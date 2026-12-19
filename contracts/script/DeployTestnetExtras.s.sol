// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Script, console2} from "forge-std/Script.sol";
import {NetronaRouter} from "../src/NetronaRouter.sol";
import {NetronaRegistry} from "../src/NetronaRegistry.sol";
import {NetronaAutomation} from "../src/NetronaAutomation.sol";

/// Robinhood Chain Testnet (46630) only. Adds NetronaRegistry and NetronaAutomation next to the router that
/// DeployTestnet.s.sol deployed, and lists the testnet ERC-4626 adapter as Maintained.
/// Env: DEPLOYER_PRIVATE_KEY, ROUTER, ERC4626_ADAPTER. Writes deployments/46630-extras.json, which is
/// then merged into deployments/46630.json.
contract DeployTestnetExtras is Script {
    function run() external {
        require(block.chainid == 46630, "Robinhood Chain Testnet (46630) only");
        uint256 pk = vm.envUint("DEPLOYER_PRIVATE_KEY");
        address deployer = vm.addr(pk);
        NetronaRouter router = NetronaRouter(payable(vm.envAddress("ROUTER")));
        address erc4626 = vm.envAddress("ERC4626_ADAPTER");
        require(router.isAdapter(erc4626), "adapter not enabled on the router");

        vm.startBroadcast(pk);
        NetronaRegistry registry = new NetronaRegistry(deployer);
        NetronaAutomation automation = new NetronaAutomation(deployer, router);
        registry.submitAdapter(erc4626, "erc4626", "Netrona adapter. Source: github.com/NetronaDev/netrona, contracts/src/adapters");
        registry.setTier(erc4626, NetronaRegistry.Tier.Maintained);
        vm.stopBroadcast();

        string memory k = "extras";
        vm.serializeAddress(k, "registry", address(registry));
        string memory json = vm.serializeAddress(k, "automation", address(automation));
        vm.writeJson(json, vm.envOr("DEPLOY_OUT", string("./deployments/46630-extras.json")));
        console2.log("registry", address(registry));
        console2.log("automation", address(automation));
    }
}
