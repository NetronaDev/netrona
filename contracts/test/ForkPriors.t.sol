// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Test, console2} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {NetronaRouter} from "../src/NetronaRouter.sol";
import {PriorsPoolAdapter, IPriorsCreditPool} from "../src/adapters/PriorsPoolAdapter.sol";
import {AdapterBase} from "../src/adapters/AdapterBase.sol";
import {Deploy} from "../script/Deploy.s.sol";
import {Rh} from "../script/Addresses.sol";

interface IPriorsPoolView {
    function shares(address) external view returns (uint256);
    function convertToShares(uint256 assets) external view returns (uint256);
    function convertToAssets(uint256 shares) external view returns (uint256);
    function guardian() external view returns (address);
    function pause() external;
    function withdraw(uint256 shares, address receiver) external returns (uint256 out);
    function poolLiquidity() external view returns (uint256);
}

/// Priors' credit pool on a fork of Robinhood Chain. Runs only with FORK_URL set. Nothing is broadcast.
contract ForkPriorsTest is Test {
    address constant POOL = 0x281210097f0de7A8FB6F87310AF0f089c9C8DE21; // CreditPoolV2, Sourcify exact_match

    NetronaRouter router;
    PriorsPoolAdapter priors;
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
        priors = new PriorsPoolAdapter(address(router), IPriorsCreditPool(POOL));
        vm.prank(address(d));
        router.setAdapter(address(priors), true);
        vm.deal(user, 10 ether);
    }

    function _plan(address tin, uint256 amt, NetronaRouter.Step[] memory s)
        internal
        view
        returns (NetronaRouter.Plan memory)
    {
        return NetronaRouter.Plan(tin, amt, s, user, 0, block.timestamp + 600, false);
    }

    function _step(uint256 minShares) internal view returns (NetronaRouter.Step memory) {
        return NetronaRouter.Step(address(priors), Rh.USDG, address(0), 0, abi.encode(minShares));
    }

    function _empty() internal view {
        assertEq(IERC20(Rh.USDG).balanceOf(address(router)), 0, "router keeps nothing");
        assertEq(IERC20(Rh.USDG).balanceOf(address(priors)), 0, "adapter keeps nothing");
        assertEq(IERC20(Rh.USDG).allowance(address(priors), POOL), 0, "approval cleared");
        assertEq(IPriorsPoolView(POOL).shares(address(router)), 0, "router holds no pool shares");
        assertEq(IPriorsPoolView(POOL).shares(address(priors)), 0, "adapter holds no pool shares");
    }

    function test_fork_depositCreditsUser() public {
        if (!live) return;
        uint256 amount = 25e6;
        deal(Rh.USDG, user, amount);
        // the router takes its 10 bps fee from the input first
        uint256 expect = IPriorsPoolView(POOL).convertToShares(amount * 9_990 / 10_000);
        NetronaRouter.Step[] memory s = new NetronaRouter.Step[](1);
        s[0] = _step(expect);
        vm.startPrank(user);
        IERC20(Rh.USDG).approve(address(router), amount);
        router.execute(_plan(Rh.USDG, amount, s));
        vm.stopPrank();
        uint256 got = IPriorsPoolView(POOL).shares(user);
        console2.log("pool shares for 25 USDG", got);
        assertGe(got, expect, "the pool credited the user directly");
        assertEq(IERC20(Rh.USDG).balanceOf(user), 0);
        // the pool pays about 25 USDG back (less the 0.5% fee inside 7 days, router fee 10 bps)
        uint256 worth = IPriorsPoolView(POOL).convertToAssets(got);
        assertGe(worth, amount * 9_980 / 10_000, "shares are worth what went in, less the router fee");
        _empty();

        // only the user can take them out, from their own wallet; early exit costs 0.5%
        vm.prank(user);
        uint256 out = IPriorsPoolView(POOL).withdraw(got, user);
        assertEq(IERC20(Rh.USDG).balanceOf(user), out);
        assertGe(out, worth * 9_950 / 10_000 - 1);
    }

    function test_fork_ethToPriorsInOnePlan() public {
        if (!live) return;
        NetronaRouter.Step[] memory s = new NetronaRouter.Step[](2);
        s[0] = NetronaRouter.Step(address(o.uniswapV3), Rh.WETH, Rh.USDG, 1, abi.encode(uint24(500)));
        s[1] = _step(1);
        vm.prank(user);
        router.execute{value: 0.005 ether}(_plan(Rh.WETH, 0.005 ether, s));
        uint256 got = IPriorsPoolView(POOL).shares(user);
        console2.log("pool shares for 0.005 ETH (ETH > USDG on V3, then Priors)", got);
        assertGt(got, 0);
        _empty();
        assertEq(IERC20(Rh.WETH).balanceOf(address(router)), 0);
    }

    function test_fork_minSharesHolds() public {
        if (!live) return;
        deal(Rh.USDG, user, 10e6);
        NetronaRouter.Step[] memory s = new NetronaRouter.Step[](1);
        s[0] = _step(IPriorsPoolView(POOL).convertToShares(10e6) * 2);
        vm.startPrank(user);
        IERC20(Rh.USDG).approve(address(router), 10e6);
        vm.expectRevert();
        router.execute(_plan(Rh.USDG, 10e6, s));
        vm.stopPrank();
        assertEq(IERC20(Rh.USDG).balanceOf(user), 10e6);
        assertEq(IPriorsPoolView(POOL).shares(user), 0);
    }

    function test_fork_pausedPoolReverts() public {
        if (!live) return;
        vm.prank(IPriorsPoolView(POOL).guardian());
        IPriorsPoolView(POOL).pause();
        deal(Rh.USDG, user, 10e6);
        NetronaRouter.Step[] memory s = new NetronaRouter.Step[](1);
        s[0] = _step(1);
        vm.startPrank(user);
        IERC20(Rh.USDG).approve(address(router), 10e6);
        vm.expectRevert();
        router.execute(_plan(Rh.USDG, 10e6, s));
        vm.stopPrank();
        assertEq(IERC20(Rh.USDG).balanceOf(user), 10e6);
    }

    function test_fork_refusesOtherTokensAndOutsiders() public {
        if (!live) return;
        // only USDG in, only as a terminal step
        vm.prank(address(router));
        vm.expectRevert(PriorsPoolAdapter.WrongToken.selector);
        priors.execute(Rh.WETH, address(0), 1, abi.encode(uint256(0)), user);
        vm.prank(address(router));
        vm.expectRevert(PriorsPoolAdapter.WrongToken.selector);
        priors.execute(Rh.USDG, Rh.WETH, 1, abi.encode(uint256(0)), user);
        // only the router
        vm.expectRevert(AdapterBase.OnlyRouter.selector);
        priors.execute(Rh.USDG, address(0), 1, abi.encode(uint256(0)), user);
        assertEq(priors.usdg(), Rh.USDG);
        assertEq(address(priors.pool()), POOL);
    }
}
