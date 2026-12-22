// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Script, console2} from "forge-std/Script.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {NetronaLock} from "../src/ntr/NetronaLock.sol";
import {NetronaWorkflowPay} from "../src/ntr/NetronaWorkflowPay.sol";
import {NetronaFeeBurner} from "../src/ntr/NetronaFeeBurner.sol";
import {INtr, IRouterExecute, IWorkflowRegistry} from "../src/ntr/INtr.sol";

/// Deploys the NTR utility contracts: NetronaLock (coin activation and author bonds), NetronaWorkflowPay (tips and
/// paid workflows) and NetronaFeeBurner (router fees into burned NTR). The first two have no owner. The burner is owned
/// by OWNER from its constructor, so no acceptance step follows. Nothing changes for the router until its owner calls
/// `setFee(feeBps, feeBurner)`.
/// Env: NTR, ROUTER, REGISTRY, OWNER (the Safe), OPERATOR (the keeper wallet), optional DEPLOYER_PRIVATE_KEY and DEPLOY_OUT.
contract DeployNtr is Script {
    struct Out {
        NetronaLock lock;
        NetronaWorkflowPay pay;
        NetronaFeeBurner burner;
    }

    function deployAll(address ntr, address router, address registry, address owner, address operator) public returns (Out memory o) {
        require(ntr.code.length > 0 && router.code.length > 0 && registry.code.length > 0, "NTR, router or registry missing");
        o.lock = new NetronaLock(IERC20(ntr));
        o.pay = new NetronaWorkflowPay(IERC20(ntr), IWorkflowRegistry(registry));
        o.burner = new NetronaFeeBurner(owner, INtr(ntr), IRouterExecute(router), operator);
    }

    function run() external {
        address ntr = vm.envAddress("NTR");
        // the release script passes the key through the environment, so it never shows in a process list
        uint256 key = vm.envOr("DEPLOYER_PRIVATE_KEY", uint256(0));
        if (key == 0) vm.startBroadcast();
        else vm.startBroadcast(key);
        Out memory o = deployAll(ntr, vm.envAddress("ROUTER"), vm.envAddress("REGISTRY"), vm.envAddress("OWNER"), vm.envAddress("OPERATOR"));
        vm.stopBroadcast();

        string memory k = "ntr";
        vm.serializeUint(k, "chainId", block.chainid);
        // the *Block keys (first L2 block to scan) are filled from the receipts by hand: block.number here is the L1 block
        vm.serializeAddress(k, "ntr", ntr);
        vm.serializeAddress(k, "ntrLock", address(o.lock));
        vm.serializeAddress(k, "feeBurner", address(o.burner));
        string memory json = vm.serializeAddress(k, "workflowPay", address(o.pay));
        vm.writeJson(json, vm.envOr("DEPLOY_OUT", string.concat("./deployments/", vm.toString(block.chainid), "-ntr.json")));
        console2.log("ntrLock", address(o.lock));
        console2.log("workflowPay", address(o.pay));
        console2.log("feeBurner", address(o.burner));
    }
}
