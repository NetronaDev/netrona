// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Test} from "forge-std/Test.sol";
import {MarketParams} from "../src/interfaces/External.sol";
import {NetronaPositionGuard} from "../src/features/NetronaPositionGuard.sol";
import {IMorphoGuardView} from "../src/features/IFeatureExternal.sol";
import {MockERC20, FeeToken} from "./mocks/Mocks.sol";
import {MockMorphoBlue, MockOracle, MockFeed} from "./mocks/FeatureMocks.sol";

contract PositionGuardTest is Test {
    NetronaPositionGuard guard;
    MockMorphoBlue morpho;
    MockOracle oracle;
    MockFeed feed;
    MockERC20 usdg;
    MockERC20 weth;
    bytes32 id;
    MarketParams mp;

    address admin = address(0xA11CE);
    address user = address(0xB0B);
    address keeper = address(0xCAFE);
    address other = address(0xD00D);

    uint256 constant PRICE = 3000e24; // 3,000 USDG (6 dec) per WETH (18 dec), Morpho scale 1e36

    function setUp() public {
        vm.warp(1_000_000);
        usdg = new MockERC20("USDG", "USDG", 6);
        weth = new MockERC20("WETH", "WETH", 18);
        morpho = new MockMorphoBlue();
        oracle = new MockOracle(PRICE);
        feed = new MockFeed();
        feed.set(1e8, block.timestamp);
        mp = MarketParams({loanToken: address(usdg), collateralToken: address(weth), oracle: address(oracle), irm: address(0x1), lltv: 0.86e18});
        id = morpho.createMarket(mp);
        guard = new NetronaPositionGuard(admin, IMorphoGuardView(address(morpho)));
        // 1 WETH collateral (3,000 USDG), 2,400 USDG debt: LTV 80%
        morpho.setPosition(id, user, 2_400e6, 1e18);
        usdg.mint(user, 10_000e6);
        weth.mint(user, 10e18);
    }

    function _params(NetronaPositionGuard.Action action, uint256 maxPerRun, uint256 budget) internal view returns (NetronaPositionGuard.GuardParams memory) {
        return NetronaPositionGuard.GuardParams({
            marketId: id,
            action: action,
            triggerLtvBps: 7_500,
            targetLtvBps: 6_000,
            cooldown: 600,
            expiry: uint64(block.timestamp + 30 days),
            feed: address(0),
            maxFeedAge: 0,
            maxPerRun: maxPerRun,
            budget: budget
        });
    }

    function _create(NetronaPositionGuard.Action action, uint256 maxPerRun, uint256 budget) internal returns (uint256 gid) {
        vm.startPrank(user);
        if (action == NetronaPositionGuard.Action.Repay) usdg.approve(address(guard), budget);
        else weth.approve(address(guard), budget);
        gid = guard.createGuard(_params(action, maxPerRun, budget));
        vm.stopPrank();
    }

    // ------------------------------------------------------------------ happy paths

    function test_repayBringsLtvToTarget() public {
        uint256 gid = _create(NetronaPositionGuard.Action.Repay, 1_000e6, 2_000e6);
        assertEq(guard.ltvBps(gid), 8_000);
        (uint256 amt,) = guard.preview(gid);
        vm.prank(keeper);
        uint256 spent = guard.run(gid);
        assertEq(spent, 600e6, "2,400 - 60% of 3,000");
        assertEq(amt, spent, "preview equals the run");
        assertEq(guard.ltvBps(gid), 6_000);
        assertEq(usdg.balanceOf(user), 10_000e6 - 600e6);
        assertEq(usdg.balanceOf(address(guard)), 0, "guard keeps nothing");
        assertEq(usdg.balanceOf(keeper), 0, "keeper earns nothing from the owner");
        assertEq(usdg.allowance(address(guard), address(morpho)), 0, "approval reset");
        assertEq(usdg.allowance(user, address(guard)), 2_000e6 - 600e6, "only what was spent");
    }

    function test_addCollateralBringsLtvToTarget() public {
        uint256 gid = _create(NetronaPositionGuard.Action.AddCollateral, 1e18, 2e18);
        vm.prank(keeper);
        uint256 spent = guard.run(gid);
        // 2,400 / 0.6 = 4,000 USDG of collateral: add 1,000 USDG = 1/3 WETH, rounded up
        assertEq(spent, 333_333_333_333_333_334);
        assertLe(guard.ltvBps(gid), 6_000);
        (, , uint128 col) = morpho.position(id, user);
        assertEq(col, 1e18 + spent);
        assertEq(weth.balanceOf(address(guard)), 0);
    }

    function test_interestIsAccruedBeforeTheAmountIsComputed() public {
        uint256 gid = _create(NetronaPositionGuard.Action.Repay, 1_000e6, 2_000e6);
        morpho.setPendingInterest(id, 30e6);
        vm.prank(keeper);
        uint256 spent = guard.run(gid);
        assertApproxEqAbs(spent, 630e6, 1, "the accrued interest is repaid too");
        assertLe(guard.ltvBps(gid), 6_000);
    }

    // ------------------------------------------------------------------ malicious keeper

    function test_keeperCannotRunAHealthyPosition() public {
        morpho.setPosition(id, user, 0, 0); // reset
        morpho.setPosition(id, other, 0, 0);
        bytes32 fresh = id;
        // a position at 50% LTV
        MockMorphoBlue m2 = morpho;
        m2.setPosition(fresh, user, 1_500e6, 1e18);
        uint256 gid = _create(NetronaPositionGuard.Action.Repay, 1_000e6, 2_000e6);
        vm.prank(keeper);
        vm.expectRevert(abi.encodeWithSelector(NetronaPositionGuard.NotTriggered.selector, 5_000));
        guard.run(gid);
    }

    function test_keeperCannotExceedThePerRunLimit() public {
        uint256 gid = _create(NetronaPositionGuard.Action.Repay, 50e6, 2_000e6);
        vm.prank(keeper);
        assertEq(guard.run(gid), 50e6, "capped by maxPerRun");
        // second run in the same block: cooldown
        vm.prank(keeper);
        vm.expectRevert(abi.encodeWithSelector(NetronaPositionGuard.Cooldown.selector, block.timestamp + 600));
        guard.run(gid);
        vm.warp(block.timestamp + 600);
        vm.prank(keeper);
        assertEq(guard.run(gid), 50e6);
        assertEq(usdg.balanceOf(user), 10_000e6 - 100e6);
    }

    function test_keeperCannotExceedTheBudget() public {
        uint256 gid = _create(NetronaPositionGuard.Action.Repay, 50e6, 80e6);
        vm.prank(keeper);
        assertEq(guard.run(gid), 50e6);
        vm.warp(block.timestamp + 600);
        vm.prank(keeper);
        assertEq(guard.run(gid), 30e6, "what is left of the budget");
        (,,,,,,, bool active,,,,,,) = guard.guards(gid);
        assertFalse(active, "budget spent: guard ends");
        vm.warp(block.timestamp + 600);
        vm.prank(keeper);
        vm.expectRevert(NetronaPositionGuard.Inactive.selector);
        guard.run(gid);
        assertEq(usdg.balanceOf(user), 10_000e6 - 80e6, "never more than the budget");
    }

    function test_keeperCannotSpendWhenTheOwnerRevokedTheAllowance() public {
        uint256 gid = _create(NetronaPositionGuard.Action.Repay, 1_000e6, 2_000e6);
        vm.prank(user);
        usdg.approve(address(guard), 0);
        vm.prank(keeper);
        vm.expectRevert();
        guard.run(gid);
        assertEq(usdg.balanceOf(user), 10_000e6);
    }

    function test_runNeverTouchesAnotherAccount() public {
        morpho.setPosition(id, other, 2_400e6, 1e18);
        usdg.mint(other, 5_000e6);
        vm.prank(other);
        usdg.approve(address(guard), 5_000e6); // other approved the guard for something else
        uint256 gid = _create(NetronaPositionGuard.Action.Repay, 1_000e6, 2_000e6);
        vm.prank(keeper);
        guard.run(gid);
        assertEq(usdg.balanceOf(other), 5_000e6, "other's funds untouched");
        (, uint128 otherShares,) = morpho.position(id, other);
        (, uint128 userShares,) = morpho.position(id, user);
        assertLt(userShares, otherShares, "only the owner's debt went down");
    }

    // ------------------------------------------------------------------ oracle

    function test_staleFeedBlocksTheRun() public {
        vm.startPrank(user);
        usdg.approve(address(guard), 2_000e6);
        NetronaPositionGuard.GuardParams memory p = _params(NetronaPositionGuard.Action.Repay, 1_000e6, 2_000e6);
        p.feed = address(feed);
        p.maxFeedAge = 1 hours;
        uint256 gid = guard.createGuard(p);
        vm.stopPrank();
        vm.warp(feed.updatedAt() + 2 hours);
        vm.prank(keeper);
        vm.expectRevert(abi.encodeWithSelector(NetronaPositionGuard.StaleOracle.selector, feed.updatedAt()));
        guard.run(gid);
        feed.set(1e8, block.timestamp);
        vm.prank(keeper);
        assertGt(guard.run(gid), 0, "runs again once the feed is fresh");
    }

    function test_badFeedAnswerAndZeroPriceAreRefused() public {
        vm.startPrank(user);
        usdg.approve(address(guard), 2_000e6);
        NetronaPositionGuard.GuardParams memory p = _params(NetronaPositionGuard.Action.Repay, 1_000e6, 2_000e6);
        p.feed = address(feed);
        p.maxFeedAge = 1 hours;
        uint256 gid = guard.createGuard(p);
        vm.stopPrank();
        feed.set(0, block.timestamp);
        vm.prank(keeper);
        vm.expectRevert(NetronaPositionGuard.BadOracle.selector);
        guard.run(gid);
        feed.set(1e8, block.timestamp);
        oracle.setPrice(0);
        vm.prank(keeper);
        vm.expectRevert(NetronaPositionGuard.BadOracle.selector);
        guard.run(gid);
    }

    function test_futureFeedTimestampIsRefused() public {
        vm.startPrank(user);
        usdg.approve(address(guard), 2_000e6);
        NetronaPositionGuard.GuardParams memory p = _params(NetronaPositionGuard.Action.Repay, 1_000e6, 2_000e6);
        p.feed = address(feed);
        p.maxFeedAge = 1 hours;
        uint256 gid = guard.createGuard(p);
        vm.stopPrank();
        feed.set(1e8, block.timestamp + 1 days);
        uint256 future = feed.updatedAt();
        vm.prank(keeper);
        vm.expectRevert(abi.encodeWithSelector(NetronaPositionGuard.StaleOracle.selector, future));
        guard.run(gid);
    }

    // ------------------------------------------------------------------ closed positions and lifecycle

    function test_closedPositionIsRefused() public {
        uint256 gid = _create(NetronaPositionGuard.Action.Repay, 1_000e6, 2_000e6);
        // the owner repays everything themself
        (, uint128 shares,) = morpho.position(id, user);
        assertGt(shares, 0);
        vm.store(address(morpho), keccak256(abi.encode(user, keccak256(abi.encode(id, uint256(2))))), bytes32(0));
        vm.prank(keeper);
        vm.expectRevert(NetronaPositionGuard.PositionClosed.selector);
        guard.run(gid);
    }

    function test_expiredAndCancelledGuardsDoNotRun() public {
        uint256 gid = _create(NetronaPositionGuard.Action.Repay, 1_000e6, 2_000e6);
        vm.prank(keeper);
        vm.expectRevert(NetronaPositionGuard.NotOwner.selector);
        guard.cancelGuard(gid);
        vm.prank(user);
        guard.cancelGuard(gid);
        vm.prank(keeper);
        vm.expectRevert(NetronaPositionGuard.Inactive.selector);
        guard.run(gid);

        uint256 gid2 = _create(NetronaPositionGuard.Action.Repay, 1_000e6, 2_000e6);
        vm.warp(block.timestamp + 31 days);
        vm.prank(keeper);
        vm.expectRevert(NetronaPositionGuard.Expired.selector);
        guard.run(gid2);
    }

    function test_ownerCanCancelWhilePaused() public {
        uint256 gid = _create(NetronaPositionGuard.Action.Repay, 1_000e6, 2_000e6);
        vm.prank(admin);
        guard.pause();
        vm.prank(keeper);
        vm.expectRevert();
        guard.run(gid);
        vm.prank(user);
        guard.cancelGuard(gid);
    }

    function test_badParamsAreRefused() public {
        vm.startPrank(user);
        NetronaPositionGuard.GuardParams memory p = _params(NetronaPositionGuard.Action.Repay, 1_000e6, 2_000e6);
        p.triggerLtvBps = 8_600; // at the liquidation LTV
        vm.expectRevert(NetronaPositionGuard.BadParams.selector);
        guard.createGuard(p);
        p = _params(NetronaPositionGuard.Action.Repay, 1_000e6, 2_000e6);
        p.targetLtvBps = 7_450; // too close to the trigger
        vm.expectRevert(NetronaPositionGuard.BadParams.selector);
        guard.createGuard(p);
        p = _params(NetronaPositionGuard.Action.Repay, 3_000e6, 2_000e6); // per run above budget
        vm.expectRevert(NetronaPositionGuard.BadParams.selector);
        guard.createGuard(p);
        p = _params(NetronaPositionGuard.Action.Repay, 1_000e6, 2_000e6);
        p.cooldown = 10;
        vm.expectRevert(NetronaPositionGuard.BadParams.selector);
        guard.createGuard(p);
        p = _params(NetronaPositionGuard.Action.Repay, 1_000e6, 2_000e6);
        p.feed = address(feed); // feed without an age limit
        vm.expectRevert(NetronaPositionGuard.BadParams.selector);
        guard.createGuard(p);
        p = _params(NetronaPositionGuard.Action.Repay, 1_000e6, 2_000e6);
        p.marketId = bytes32(uint256(1));
        vm.expectRevert(NetronaPositionGuard.UnknownMarket.selector);
        guard.createGuard(p);
        vm.stopPrank();
    }

    function test_feeOnTransferCollateralIsRefused() public {
        FeeToken fee = new FeeToken();
        MarketParams memory m = MarketParams({loanToken: address(usdg), collateralToken: address(fee), oracle: address(oracle), irm: address(0x1), lltv: 0.86e18});
        bytes32 fid = morpho.createMarket(m);
        morpho.setPosition(fid, user, 2_400e6, 1e18);
        fee.mint(user, 10e18);
        vm.startPrank(user);
        fee.approve(address(guard), 2e18);
        NetronaPositionGuard.GuardParams memory p = _params(NetronaPositionGuard.Action.AddCollateral, 1e18, 2e18);
        p.marketId = fid;
        uint256 gid = guard.createGuard(p);
        vm.stopPrank();
        vm.prank(keeper);
        vm.expectRevert(NetronaPositionGuard.TransferAmountMismatch.selector);
        guard.run(gid);
    }

    // ------------------------------------------------------------------ fuzz

    /// For any position above the trigger, an uncapped run lands at the target or just under it, never above.
    function testFuzz_repayLandsAtTarget(uint256 debt, uint256 col, uint256 px) public {
        col = bound(col, 1e15, 1_000e18);
        px = bound(px, 100e24, 100_000e24);
        uint256 value = (col * px) / 1e36;
        vm.assume(value > 100);
        debt = bound(debt, (value * 7_600) / 10_000, (value * 8_500) / 10_000);
        vm.assume(debt > 0);
        oracle.setPrice(px);
        morpho.setPosition(id, user, debt, col);
        usdg.mint(user, debt);
        uint256 gid = _create(NetronaPositionGuard.Action.Repay, debt, debt);
        vm.prank(keeper);
        guard.run(gid);
        assertLe(guard.ltvBps(gid), 6_001);
        assertEq(usdg.balanceOf(address(guard)), 0);
    }
}
