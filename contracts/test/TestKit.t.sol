// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Test} from "forge-std/Test.sol";
import {NetronaRouter} from "../src/NetronaRouter.sol";
import {ERC4626Adapter} from "../src/adapters/ERC4626Adapter.sol";
import {IWETH9} from "../src/interfaces/External.sol";
import {TestDollar, TestVault} from "../src/testkit/TestKit.sol";
import {MockWETH} from "./mocks/Mocks.sol";

/// The testnet kit behaves like the mainnet path it stands in for: router deposit into an ERC-4626 vault,
/// exact fee, nothing left in the router, and redeem back out.
contract TestKitTest is Test {
    TestDollar usd;
    TestVault vault;
    NetronaRouter router;
    ERC4626Adapter va;
    address user = address(0xA11CE);
    address feeTo = address(0xFEE);

    function setUp() public {
        usd = new TestDollar();
        vault = new TestVault(usd);
        router = new NetronaRouter(address(this), IWETH9(address(new MockWETH())), 10, feeTo);
        va = new ERC4626Adapter(address(router));
        router.setAdapter(address(va), true);
        vm.prank(user);
        usd.faucet();
    }

    function test_faucetGivesSixDecimalDollars() public view {
        assertEq(usd.decimals(), 6);
        assertEq(usd.symbol(), "USDG");
        assertEq(usd.balanceOf(user), 1_000e6);
    }

    function test_routerDepositThenRedeem() public {
        NetronaRouter.Step[] memory s = new NetronaRouter.Step[](1);
        s[0] = NetronaRouter.Step(address(va), address(usd), address(vault), 0, "");
        vm.startPrank(user);
        usd.approve(address(router), 100e6);
        uint256 shares = router.execute(
            NetronaRouter.Plan(address(usd), 100e6, s, user, 1, block.timestamp + 600, false)
        );
        vm.stopPrank();

        assertEq(usd.balanceOf(feeTo), 0.1e6, "fee is 10 bps of input");
        assertEq(vault.balanceOf(user), shares, "user holds the shares");
        assertEq(usd.balanceOf(address(router)), 0, "router keeps no dollars");
        assertEq(vault.balanceOf(address(router)), 0, "router keeps no shares");
        assertEq(usd.allowance(user, address(router)), 0, "exact approval used up");
        assertApproxEqAbs(vault.convertToAssets(shares), 99.9e6, 1);

        NetronaRouter.Step[] memory w = new NetronaRouter.Step[](1);
        w[0] = NetronaRouter.Step(address(va), address(vault), address(usd), 0, "");
        vm.startPrank(user);
        vault.approve(address(router), shares);
        uint256 back = router.execute(NetronaRouter.Plan(address(vault), shares, w, user, 1, block.timestamp + 600, false));
        vm.stopPrank();
        assertGt(back, 99.7e6);
        assertEq(vault.balanceOf(user), 0);
    }

    function test_donationCannotStealNextDeposit() public {
        address attacker = address(0xBAD);
        vm.startPrank(attacker);
        usd.faucet();
        usd.approve(address(vault), 1);
        vault.deposit(1, attacker);
        usd.transfer(address(vault), 500e6);
        vm.stopPrank();

        vm.startPrank(user);
        usd.approve(address(vault), 100e6);
        uint256 shares = vault.deposit(100e6, user);
        vm.stopPrank();
        assertGt(shares, 0);
        assertApproxEqRel(vault.previewRedeem(shares), 100e6, 0.001e18);
    }
}
