// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Test, console2} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {NetronaRouter} from "../src/NetronaRouter.sol";
import {OrbioExchangeAdapter, IOrbioExchange} from "../src/adapters/OrbioExchangeAdapter.sol";
import {AdapterBase} from "../src/adapters/AdapterBase.sol";
import {Deploy} from "../script/Deploy.s.sol";
import {Rh} from "../script/Addresses.sol";

interface IPausable {
    function pause() external;
    function depth() external view returns (uint256 creditAtoms, uint256 usdgAtoms, uint256 levels);
}

/// Orbio's CREDIT exchange on a fork of Robinhood Chain. Runs only with FORK_URL set. Nothing is broadcast.
contract ForkOrbioTest is Test {
    address constant EXCHANGE = 0x6951fFd32630b05e06F50062AEA801625A58eBC0; // ERC1967 proxy to OrbioExchange
    address constant CREDIT = 0xE33322DA1380e61E5Ae5DfB21e7f62924c73004C;
    address constant ORBIO_ADMIN = 0xCfc826911Eda47cFD19D83751E4cab9d74975574; // DEFAULT_ADMIN and PAUSER today

    NetronaRouter router;
    OrbioExchangeAdapter orbio;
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
        orbio = new OrbioExchangeAdapter(address(router), IOrbioExchange(EXCHANGE), Rh.USDG, CREDIT);
        vm.prank(address(d));
        router.setAdapter(address(orbio), true);
        vm.deal(user, 10 ether);
    }

    function _plan(address tin, uint256 amt, NetronaRouter.Step[] memory s, uint256 minOut)
        internal
        view
        returns (NetronaRouter.Plan memory)
    {
        return NetronaRouter.Plan(tin, amt, s, user, minOut, block.timestamp + 600, false);
    }

    function _empty() internal view {
        for (uint256 i; i < 3; ++i) {
            address t = i == 0 ? Rh.USDG : i == 1 ? CREDIT : Rh.WETH;
            assertEq(IERC20(t).balanceOf(address(router)), 0, "router keeps nothing");
            assertEq(IERC20(t).balanceOf(address(orbio)), 0, "adapter keeps nothing");
        }
        assertEq(IERC20(Rh.USDG).allowance(address(orbio), EXCHANGE), 0, "approval cleared");
    }

    function test_fork_usdgToCredit() public {
        if (!live) return;
        deal(Rh.USDG, user, 20e6);
        NetronaRouter.Step[] memory s = new NetronaRouter.Step[](1);
        s[0] = NetronaRouter.Step(address(orbio), Rh.USDG, CREDIT, 1, "");
        vm.startPrank(user);
        IERC20(Rh.USDG).approve(address(router), 10e6);
        uint256 got = router.execute(_plan(Rh.USDG, 10e6, s, 1));
        vm.stopPrank();
        console2.log("CREDIT (6 decimals) for 10 USDG", got);
        assertGt(got, 0);
        assertEq(IERC20(CREDIT).balanceOf(user), got);
        assertGe(IERC20(Rh.USDG).balanceOf(user), 10e6, "unspent USDG came back to the user");
        _empty();
    }

    function test_fork_ethToCreditInOnePlan() public {
        if (!live) return;
        NetronaRouter.Step[] memory s = new NetronaRouter.Step[](2);
        s[0] = NetronaRouter.Step(address(o.uniswapV3), Rh.WETH, Rh.USDG, 1, abi.encode(uint24(500)));
        s[1] = NetronaRouter.Step(address(orbio), Rh.USDG, CREDIT, 1, "");
        vm.prank(user);
        uint256 got = router.execute{value: 0.005 ether}(_plan(Rh.WETH, 0.005 ether, s, 1));
        console2.log("CREDIT for 0.005 ETH (ETH > USDG on V3, USDG > CREDIT on Orbio)", got);
        assertGt(got, 0);
        assertEq(IERC20(CREDIT).balanceOf(user), got);
        _empty();
    }

    /// A budget larger than the whole book: the book sells what it has and the rest of the USDG goes back.
    function test_fork_budgetAboveTheBookIsRefunded() public {
        if (!live) return;
        (, uint256 bookUsdg,) = IPausable(EXCHANGE).depth();
        uint256 budget = bookUsdg * 2 + 1_000e6;
        deal(Rh.USDG, user, budget);
        NetronaRouter.Step[] memory s = new NetronaRouter.Step[](1);
        s[0] = NetronaRouter.Step(address(orbio), Rh.USDG, CREDIT, 1, "");
        vm.startPrank(user);
        IERC20(Rh.USDG).approve(address(router), budget);
        uint256 got = router.execute(_plan(Rh.USDG, budget, s, 1));
        vm.stopPrank();
        uint256 back = IERC20(Rh.USDG).balanceOf(user);
        console2.log("CREDIT bought", got);
        console2.log("USDG returned", back);
        assertGt(got, 0);
        assertGt(back, budget / 3, "most of the budget came back");
        _empty();
    }

    function test_fork_minimumStillHolds() public {
        if (!live) return;
        deal(Rh.USDG, user, 10e6);
        NetronaRouter.Step[] memory s = new NetronaRouter.Step[](1);
        s[0] = NetronaRouter.Step(address(orbio), Rh.USDG, CREDIT, 1_000_000e6, "");
        vm.startPrank(user);
        IERC20(Rh.USDG).approve(address(router), 10e6);
        vm.expectRevert();
        router.execute(_plan(Rh.USDG, 10e6, s, 1));
        vm.stopPrank();
        assertEq(IERC20(Rh.USDG).balanceOf(user), 10e6);
    }

    function test_fork_pausedBookReverts() public {
        if (!live) return;
        vm.prank(ORBIO_ADMIN);
        IPausable(EXCHANGE).pause();
        deal(Rh.USDG, user, 10e6);
        NetronaRouter.Step[] memory s = new NetronaRouter.Step[](1);
        s[0] = NetronaRouter.Step(address(orbio), Rh.USDG, CREDIT, 1, "");
        vm.startPrank(user);
        IERC20(Rh.USDG).approve(address(router), 10e6);
        vm.expectRevert();
        router.execute(_plan(Rh.USDG, 10e6, s, 1));
        vm.stopPrank();
        assertEq(IERC20(Rh.USDG).balanceOf(user), 10e6);
    }

    function test_fork_refusesOtherTokensAndOutsiders() public {
        if (!live) return;
        // only USDG to CREDIT
        deal(CREDIT, address(orbio), 1e6);
        vm.prank(address(router));
        vm.expectRevert(OrbioExchangeAdapter.WrongTokens.selector);
        orbio.execute(CREDIT, Rh.USDG, 1e6, "", user);
        vm.prank(address(router));
        vm.expectRevert(OrbioExchangeAdapter.WrongTokens.selector);
        orbio.execute(Rh.WETH, CREDIT, 1e6, "", user);
        // only the router
        vm.expectRevert(AdapterBase.OnlyRouter.selector);
        orbio.execute(Rh.USDG, CREDIT, 1e6, "", user);
        // the exchange must name these tokens
        vm.expectRevert(OrbioExchangeAdapter.WrongTokens.selector);
        new OrbioExchangeAdapter(address(router), IOrbioExchange(EXCHANGE), Rh.WETH, CREDIT);
    }
}
