// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Test, console2} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {NetronaRouter} from "../src/NetronaRouter.sol";
import {PoolKey, IPoolManager, IWETH9} from "../src/interfaces/External.sol";
import {UniswapV4HookAdapter} from "../src/adapters/UniswapV4HookAdapter.sol";
import {Deploy} from "../script/Deploy.s.sol";
import {Rh} from "../script/Addresses.sol";

/// Uniswap V4 pools with the Pons gen3 hook, on a fork of Robinhood Chain. Runs only with FORK_URL set.
/// NTR trades against native ETH; Orbio's agent tokens trade against ORBIO. Nothing is broadcast.
contract ForkPonsTest is Test {
    address constant PONS_HOOK = 0xB496109611aAFb4F4B3792fff19F7bc80e5D65Cc; // PonsV2MemeHook gen3, Sourcify exact_match
    address constant PONS_V2_HOOK = 0xE5e702641Ea86F4ae6cC3cDaeD2B886f976Be044; // older Pons hook, not this adapter's
    address constant NTR = 0x50A35D87Ab0f24482eE0A09A9eC95896AAD9FD58;
    address constant ORBIO = 0xAa07A0e9209e16aC99708C3EC70159c6eF3128A3;
    address constant HEYROBIN = 0xc804bdC7E9Cb5258bE335e56e113906fc7BD97e8; // an Orbio agent on the gen3 hook
    address constant KIVO = 0x4E74eaA2D6006d0d5195A870037d0FBF0E33b928; // an Orbio agent on the older hook

    NetronaRouter router;
    UniswapV4HookAdapter pons;
    UniswapV4HookAdapter ponsV2;
    Deploy d;
    Deploy.Out o;
    address user = address(0xC0FFEE);
    bool live;

    function setUp() public {
        string memory url = vm.envOr("FORK_URL", string(""));
        if (bytes(url).length == 0) return;
        vm.createSelectFork(url);
        live = true;
        d = new Deploy();
        o = d.deployAll(address(d), 10, address(0xFEE));
        router = o.router;
        pons = new UniswapV4HookAdapter(address(router), IPoolManager(Rh.UNI_V4_POOL_MANAGER), IWETH9(Rh.WETH), PONS_HOOK);
        ponsV2 = new UniswapV4HookAdapter(address(router), IPoolManager(Rh.UNI_V4_POOL_MANAGER), IWETH9(Rh.WETH), PONS_V2_HOOK);
        vm.startPrank(address(d));
        router.setAdapter(address(pons), true);
        router.setAdapter(address(ponsV2), true);
        vm.stopPrank();
        vm.deal(user, 10 ether);
    }

    function _plan(address tin, uint256 amt, NetronaRouter.Step[] memory s, uint256 minOut)
        internal
        view
        returns (NetronaRouter.Plan memory)
    {
        return NetronaRouter.Plan(tin, amt, s, user, minOut, block.timestamp + 600, false);
    }

    function _ntrKey() internal pure returns (PoolKey memory) {
        return PoolKey(address(0), NTR, 0, 200, PONS_HOOK);
    }

    function _empty(address token) internal view {
        assertEq(IERC20(token).balanceOf(address(router)), 0, "router keeps nothing");
        assertEq(IERC20(token).balanceOf(address(pons)), 0, "adapter keeps nothing");
    }

    function test_fork_ethToNtrAndBack() public {
        if (!live) return;
        NetronaRouter.Step[] memory s = new NetronaRouter.Step[](1);
        s[0] = NetronaRouter.Step(address(pons), Rh.WETH, NTR, 1, abi.encode(_ntrKey()));
        vm.prank(user);
        uint256 got = router.execute{value: 0.002 ether}(_plan(Rh.WETH, 0.002 ether, s, 1));
        console2.log("NTR for 0.002 ETH through the Pons pool", got);
        assertGt(got, 0);
        assertEq(IERC20(NTR).balanceOf(user), got);
        _empty(NTR);
        _empty(Rh.WETH);
        assertEq(address(pons).balance, 0);

        // sell half back to WETH
        uint256 half = got / 2;
        s[0] = NetronaRouter.Step(address(pons), NTR, Rh.WETH, 1, abi.encode(_ntrKey()));
        vm.startPrank(user);
        IERC20(NTR).approve(address(router), half);
        uint256 eth = router.execute(_plan(NTR, half, s, 1));
        vm.stopPrank();
        console2.log("WETH back for half of it", eth);
        assertGt(eth, 0);
        assertLt(eth, 0.001 ether, "the round trip pays the pool's trade fees");
        assertEq(IERC20(NTR).balanceOf(user), got - half);
        _empty(NTR);
        _empty(Rh.WETH);
    }

    function test_fork_usdgToOrbioAgentInOnePlan() public {
        if (!live) return;
        deal(Rh.USDG, user, 20e6);
        NetronaRouter.Step[] memory s = new NetronaRouter.Step[](2);
        s[0] = NetronaRouter.Step(address(o.uniswapV3), Rh.USDG, ORBIO, 1, abi.encode(uint24(10_000)));
        s[1] = NetronaRouter.Step(address(pons), ORBIO, HEYROBIN, 1, abi.encode(PoolKey(ORBIO, HEYROBIN, 0, 200, PONS_HOOK)));
        vm.startPrank(user);
        IERC20(Rh.USDG).approve(address(router), 10e6);
        uint256 got = router.execute(_plan(Rh.USDG, 10e6, s, 1));
        vm.stopPrank();
        console2.log("HEYROBIN for 10 USDG (USDG > ORBIO on V3, ORBIO > HEYROBIN on the Pons pool)", got);
        assertGt(got, 0);
        assertEq(IERC20(HEYROBIN).balanceOf(user), got);
        _empty(Rh.USDG);
        _empty(ORBIO);
        _empty(HEYROBIN);
    }

    function test_fork_orbioAgentOnTheV2HookBothWays() public {
        if (!live) return;
        deal(Rh.USDG, user, 20e6);
        PoolKey memory key = PoolKey(KIVO, ORBIO, 0, 200, PONS_V2_HOOK); // KIVO sorts first
        NetronaRouter.Step[] memory s = new NetronaRouter.Step[](2);
        s[0] = NetronaRouter.Step(address(o.uniswapV3), Rh.USDG, ORBIO, 1, abi.encode(uint24(10_000)));
        s[1] = NetronaRouter.Step(address(ponsV2), ORBIO, KIVO, 1, abi.encode(key));
        vm.startPrank(user);
        IERC20(Rh.USDG).approve(address(router), 10e6);
        uint256 got = router.execute(_plan(Rh.USDG, 10e6, s, 1));
        console2.log("KIVO for 10 USDG (Pons v2 hook)", got);
        assertGt(got, 0);
        // and back to ORBIO
        NetronaRouter.Step[] memory b = new NetronaRouter.Step[](1);
        b[0] = NetronaRouter.Step(address(ponsV2), KIVO, ORBIO, 1, abi.encode(key));
        IERC20(KIVO).approve(address(router), got);
        uint256 orbio = router.execute(_plan(KIVO, got, b, 1));
        vm.stopPrank();
        console2.log("ORBIO back for all of it", orbio);
        assertGt(orbio, 0);
        assertEq(IERC20(KIVO).balanceOf(user), 0);
        assertEq(IERC20(ORBIO).balanceOf(address(router)), 0);
        assertEq(IERC20(ORBIO).balanceOf(address(ponsV2)), 0);
        assertEq(IERC20(KIVO).balanceOf(address(router)), 0);
        assertEq(IERC20(KIVO).balanceOf(address(ponsV2)), 0);
    }

    function test_fork_minimumStillHolds() public {
        if (!live) return;
        NetronaRouter.Step[] memory s = new NetronaRouter.Step[](1);
        s[0] = NetronaRouter.Step(address(pons), Rh.WETH, NTR, 1, abi.encode(_ntrKey()));
        vm.prank(user);
        vm.expectRevert();
        router.execute{value: 0.001 ether}(_plan(Rh.WETH, 0.001 ether, s, type(uint128).max));
    }

    function test_fork_refusesOtherHooksAndOutsiders() public {
        if (!live) return;
        NetronaRouter.Step[] memory s = new NetronaRouter.Step[](1);
        // a pool on the older Pons hook
        s[0] = NetronaRouter.Step(address(pons), ORBIO, KIVO, 1, abi.encode(PoolKey(ORBIO, KIVO, 0, 200, PONS_V2_HOOK)));
        deal(ORBIO, user, 1e18);
        vm.startPrank(user);
        IERC20(ORBIO).approve(address(router), 1e18);
        vm.expectRevert(UniswapV4HookAdapter.OtherHook.selector);
        router.execute(_plan(ORBIO, 1e18, s, 1));
        // a hook-free pool
        s[0] = NetronaRouter.Step(address(pons), ORBIO, KIVO, 1, abi.encode(PoolKey(ORBIO, KIVO, 3000, 60, address(0))));
        vm.expectRevert(UniswapV4HookAdapter.OtherHook.selector);
        router.execute(_plan(ORBIO, 1e18, s, 1));
        // the right hook but tokens that are not the pool's
        s[0] = NetronaRouter.Step(address(pons), ORBIO, NTR, 1, abi.encode(_ntrKey()));
        vm.expectRevert(UniswapV4HookAdapter.WrongPool.selector);
        router.execute(_plan(ORBIO, 1e18, s, 1));
        vm.stopPrank();
        // only the PoolManager enters the callback, only the router calls execute, ETH only from WETH or the manager
        vm.expectRevert(UniswapV4HookAdapter.NotPoolManager.selector);
        pons.unlockCallback(abi.encode(_ntrKey(), true, uint256(1)));
        vm.expectRevert();
        pons.execute(Rh.WETH, NTR, 1, abi.encode(_ntrKey()), user);
        vm.deal(address(this), 1 ether);
        (bool ok,) = address(pons).call{value: 1}("");
        assertFalse(ok);
    }
}
