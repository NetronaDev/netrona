// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Test, console2} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {NetronaRouter} from "../src/NetronaRouter.sol";
import {PoolKey} from "../src/interfaces/External.sol";
import {DeployNtr} from "../script/DeployNtr.s.sol";
import {NetronaLock} from "../src/ntr/NetronaLock.sol";
import {NetronaWorkflowPay} from "../src/ntr/NetronaWorkflowPay.sol";
import {NetronaFeeBurner} from "../src/ntr/NetronaFeeBurner.sol";
import {Rh} from "../script/Addresses.sol";

/// The NTR contracts against the live token, router and registry, on a fork. Runs only with FORK_URL set.
contract ForkNtrTest is Test {
    address constant NTR = 0x50A35D87Ab0f24482eE0A09A9eC95896AAD9FD58;
    address constant PONS_HOOK = 0xB496109611aAFb4F4B3792fff19F7bc80e5D65Cc;
    address payable constant ROUTER = payable(0xA3b33Ce03A2A1c06FCf3D008C6f2893Beeb35A03);
    address constant REGISTRY = 0x2FE0bEE0A2e32350a04FecB61Ba5FedAd625d633;
    address constant PONS_ADAPTER = 0x27771Db519a767c70fFc3a991e9C0e7a60fdD932;

    NetronaRouter router = NetronaRouter(ROUTER);
    NetronaLock lock;
    NetronaWorkflowPay pay;
    NetronaFeeBurner burner;
    address user = address(0xC0FFEE);
    address operator = address(0x0BE);
    bool live;

    function setUp() public {
        string memory url = vm.envOr("FORK_URL", string(""));
        if (bytes(url).length == 0) return;
        vm.createSelectFork(url);
        live = true;
        DeployNtr.Out memory o = new DeployNtr().deployAll(NTR, ROUTER, REGISTRY, router.owner(), operator);
        (lock, pay, burner) = (o.lock, o.pay, o.burner);
        vm.deal(user, 1 ether);
        vm.prank(user);
        router.execute{value: 0.01 ether}(NetronaRouter.Plan(Rh.WETH, 0.01 ether, _route(Rh.WETH, NTR), user, 1, block.timestamp, false));
    }

    function _route(address tin, address tout) internal pure returns (NetronaRouter.Step[] memory s) {
        s = new NetronaRouter.Step[](1);
        s[0] = NetronaRouter.Step(PONS_ADAPTER, tin, tout, 0, abi.encode(PoolKey(address(0), NTR, 0, 200, PONS_HOOK)));
    }

    function test_fork_routerFeesBuyAndBurnNtr() public {
        if (!live) return;
        address safe = router.owner();
        vm.prank(safe);
        router.setFee(10, address(burner));
        vm.prank(user);
        router.execute{value: 0.5 ether}(NetronaRouter.Plan(Rh.WETH, 0.5 ether, _route(Rh.WETH, NTR), user, 1, block.timestamp, false));
        uint256 fee = IERC20(Rh.WETH).balanceOf(address(burner));
        assertEq(fee, 0.0005 ether);
        uint256 supply = IERC20(NTR).totalSupply();
        vm.prank(operator);
        uint256 burned = burner.buyAndBurn(Rh.WETH, fee, _route(Rh.WETH, NTR), 1);
        console2.log("NTR burned from 0.0005 WETH of fees", burned);
        assertGt(burned, 0);
        assertEq(IERC20(NTR).totalSupply(), supply - burned, "the live token's supply went down");
        assertEq(IERC20(NTR).balanceOf(address(burner)), 0);
        assertEq(IERC20(Rh.WETH).allowance(address(burner), address(router)), 0);
        // a fee paid in NTR is burned by anyone
        vm.startPrank(user);
        IERC20(NTR).approve(address(router), 1_000e18);
        router.execute(NetronaRouter.Plan(NTR, 1_000e18, _route(NTR, Rh.WETH), user, 1, block.timestamp, false));
        vm.stopPrank();
        assertEq(burner.burnHeld(), 1e18);
    }

    function test_fork_lockAndLeave() public {
        if (!live) return;
        uint256 bal = IERC20(NTR).balanceOf(user);
        vm.startPrank(user);
        IERC20(NTR).approve(address(lock), bal);
        lock.lock(address(0xC014), bal);
        assertEq(lock.activeOf(address(0xC014)), bal);
        lock.requestUnlock(address(0xC014), bal);
        vm.warp(block.timestamp + 7 days);
        lock.withdraw(address(0xC014));
        vm.stopPrank();
        assertEq(IERC20(NTR).balanceOf(user), bal);
    }

    function test_fork_tipAndBuyFromTheLiveRegistry() public {
        if (!live) return;
        (address author,, bool withdrawn,) = pay.registry().workflows(1);
        assertFalse(withdrawn);
        uint256 had = IERC20(NTR).balanceOf(author);
        vm.prank(author);
        pay.setPrice(1, 500e18);
        vm.startPrank(user);
        IERC20(NTR).approve(address(pay), 600e18);
        pay.tip(1, 100e18);
        pay.buy(1, 500e18);
        vm.stopPrank();
        assertEq(IERC20(NTR).balanceOf(author) - had, 600e18);
        assertTrue(pay.hasBought(1, user));
    }
}
