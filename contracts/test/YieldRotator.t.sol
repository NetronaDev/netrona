// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Test} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {NetronaCuratedList} from "../src/features/NetronaCuratedList.sol";
import {NetronaYieldRotator} from "../src/features/NetronaYieldRotator.sol";
import {ICuratedList} from "../src/features/IFeatureExternal.sol";
import {MockERC20, MockVault} from "./mocks/Mocks.sol";
import {FeeVault} from "./mocks/FeatureMocks.sol";

contract YieldRotatorTest is Test {
    NetronaCuratedList list;
    NetronaYieldRotator rot;
    MockERC20 usdg;
    MockERC20 other;
    MockVault a; // current vault, lower yield
    MockVault b; // better vault
    MockVault c; // not curated
    MockVault d; // curated, other asset
    FeeVault f; // curated, keeps a deposit fee

    address admin = address(0xA11CE);
    address user = address(0xB0B);
    address keeper = address(0xCAFE);
    address seed = address(0x5EED);

    function setUp() public {
        vm.warp(10_000_000);
        vm.txGasPrice(1 gwei);
        usdg = new MockERC20("USDG", "USDG", 6);
        other = new MockERC20("OTHER", "OTH", 18);
        a = new MockVault(IERC20(address(usdg)));
        b = new MockVault(IERC20(address(usdg)));
        c = new MockVault(IERC20(address(usdg)));
        d = new MockVault(IERC20(address(other)));
        f = new FeeVault(IERC20(address(usdg)));
        address[] memory initial = new address[](4);
        initial[0] = address(a);
        initial[1] = address(b);
        initial[2] = address(d);
        initial[3] = address(f);
        list = new NetronaCuratedList(admin, initial);
        rot = new NetronaYieldRotator(admin, ICuratedList(address(list)));

        // seed every vault so share prices can move
        _seed(address(a));
        _seed(address(b));
        _seed(address(c));
        _seed(address(f));
        // user holds 1,000 USDG in vault a
        usdg.mint(user, 1_000e6);
        vm.startPrank(user);
        usdg.approve(address(a), 1_000e6);
        a.deposit(1_000e6, user);
        vm.stopPrank();
        // readings: a grows 2%/yr, b grows 8%/yr over one day
        _checkpointAll();
        vm.warp(block.timestamp + 1 days);
        _grow(address(a), 200); // bps per year
        _grow(address(b), 800);
        _grow(address(f), 1_500);
        _checkpointAll();
    }

    function _seed(address v) internal {
        usdg.mint(seed, 10_000e6);
        vm.startPrank(seed);
        usdg.approve(v, 10_000e6);
        MockVault(v).deposit(10_000e6, seed);
        vm.stopPrank();
    }

    /// donate one day of yield at `bpsPerYear`
    function _grow(address v, uint256 bpsPerYear) internal {
        uint256 total = MockVault(v).totalAssets();
        usdg.mint(v, (total * bpsPerYear) / 10_000 / 365);
    }

    function _checkpointAll() internal {
        rot.checkpoint(address(a));
        rot.checkpoint(address(b));
        rot.checkpoint(address(f));
    }

    function _rule(uint16 gap) internal returns (uint256 id) {
        vm.startPrank(user);
        a.approve(address(rot), a.balanceOf(user));
        id = rot.createRule(address(a), gap, 10, 1 days, uint64(block.timestamp + 90 days), 5 gwei);
        vm.stopPrank();
    }

    function test_readsYieldFromCheckpoints() public view {
        assertApproxEqAbs(rot.yieldBps(address(a)), 200, 2);
        assertApproxEqAbs(rot.yieldBps(address(b)), 800, 2);
    }

    function test_rotatesToTheBetterVault() public {
        uint256 id = _rule(300);
        uint256 valueBefore = a.previewRedeem(a.balanceOf(user));
        vm.prank(keeper);
        uint256 out = rot.rotate(id, address(b));
        assertEq(a.balanceOf(user), 0);
        assertEq(b.balanceOf(user), out);
        assertApproxEqAbs(b.previewRedeem(out), valueBefore, 1, "same value, new vault");
        assertEq(usdg.balanceOf(address(rot)), 0, "rotator keeps nothing");
        assertEq(b.balanceOf(address(rot)), 0);
        assertEq(b.balanceOf(keeper), 0, "keeper gets nothing");
        (,,,,,,,, address current,) = rot.rules(id);
        assertEq(current, address(b));
    }

    function test_gapTooSmallIsRefused() public {
        uint256 id = _rule(700);
        vm.prank(keeper);
        vm.expectPartialRevert(NetronaYieldRotator.GapTooSmall.selector);
        rot.rotate(id, address(b));
    }

    function test_onlyCuratedTargetsOfTheSameAsset() public {
        uint256 id = _rule(100);
        vm.startPrank(keeper);
        vm.expectRevert(abi.encodeWithSelector(NetronaYieldRotator.NotCurated.selector, address(c)));
        rot.rotate(id, address(c));
        vm.expectRevert(NetronaYieldRotator.BadParams.selector);
        rot.rotate(id, address(d));
        vm.expectRevert(NetronaYieldRotator.BadParams.selector);
        rot.rotate(id, address(a));
        vm.stopPrank();
    }

    function test_gasCeilingCooldownAndExpiry() public {
        uint256 id = _rule(100);
        vm.txGasPrice(6 gwei);
        vm.prank(keeper);
        vm.expectRevert(abi.encodeWithSelector(NetronaYieldRotator.GasTooHigh.selector, 6 gwei, 5 gwei));
        rot.rotate(id, address(b));
        vm.txGasPrice(1 gwei);
        vm.prank(keeper);
        rot.rotate(id, address(b));
        // straight back to a: cooldown (and a pays less anyway)
        vm.prank(keeper);
        vm.expectPartialRevert(NetronaYieldRotator.Cooldown.selector);
        rot.rotate(id, address(a));
        vm.warp(block.timestamp + 91 days);
        vm.prank(keeper);
        vm.expectRevert(NetronaYieldRotator.Expired.selector);
        rot.rotate(id, address(a));
    }

    function test_staleReadingsBlockTheMove() public {
        uint256 id = _rule(100);
        vm.warp(block.timestamp + 4 days);
        vm.prank(keeper);
        vm.expectPartialRevert(NetronaYieldRotator.NoReading.selector);
        rot.rotate(id, address(b));
    }

    function test_movesOnlyWhatWasApproved() public {
        vm.startPrank(user);
        uint256 half = a.balanceOf(user) / 2;
        a.approve(address(rot), half);
        uint256 id = rot.createRule(address(a), 100, 10, 1 days, uint64(block.timestamp + 90 days), 5 gwei);
        vm.stopPrank();
        uint256 total = a.balanceOf(user);
        vm.prank(keeper);
        rot.rotate(id, address(b));
        assertEq(a.balanceOf(user), total - half, "the rest stays where it was");
    }

    function test_revokedAllowanceMovesNothing() public {
        uint256 id = _rule(100);
        vm.prank(user);
        a.approve(address(rot), 0);
        vm.prank(keeper);
        vm.expectRevert(NetronaYieldRotator.NothingToMove.selector);
        rot.rotate(id, address(b));
    }

    function test_lossyTargetIsRefused() public {
        uint256 id = _rule(100);
        vm.prank(keeper);
        vm.expectPartialRevert(NetronaYieldRotator.LossTooHigh.selector);
        rot.rotate(id, address(f));
        assertGt(a.balanceOf(user), 0, "nothing moved");
    }

    function test_delistedVaultCanAlwaysBeLeft() public {
        uint256 id = _rule(5_000); // a gap no vault meets
        vm.prank(admin);
        list.setCurated(address(a), false);
        vm.prank(keeper);
        rot.rotate(id, address(b));
        assertEq(a.balanceOf(user), 0);
    }

    function test_onlyTheOwnerCancels() public {
        uint256 id = _rule(100);
        vm.prank(keeper);
        vm.expectRevert(NetronaYieldRotator.NotOwner.selector);
        rot.cancelRule(id);
        vm.prank(user);
        rot.cancelRule(id);
        vm.prank(keeper);
        vm.expectRevert(NetronaYieldRotator.Inactive.selector);
        rot.rotate(id, address(b));
    }

    function test_badRuleParams() public {
        vm.startPrank(user);
        vm.expectRevert(abi.encodeWithSelector(NetronaYieldRotator.NotCurated.selector, address(c)));
        rot.createRule(address(c), 100, 10, 1 days, uint64(block.timestamp + 1 days), 1 gwei);
        vm.expectRevert(NetronaYieldRotator.BadParams.selector);
        rot.createRule(address(a), 100, 500, 1 days, uint64(block.timestamp + 1 days), 1 gwei); // loss cap above 1%
        vm.expectRevert(NetronaYieldRotator.BadParams.selector);
        rot.createRule(address(a), 100, 10, 10, uint64(block.timestamp + 1 days), 1 gwei); // cooldown too short
        vm.expectRevert(NetronaYieldRotator.BadParams.selector);
        rot.createRule(address(a), 100, 10, 1 days, uint64(block.timestamp + 1 days), 0); // no gas ceiling
        vm.stopPrank();
    }

    function test_checkpointOnlyForCuratedAndNotTooOften() public {
        vm.expectRevert(abi.encodeWithSelector(NetronaYieldRotator.NotCurated.selector, address(c)));
        rot.checkpoint(address(c));
        (,, uint64 t1,) = rot.checkpoints(address(a));
        _grow(address(a), 50_000);
        rot.checkpoint(address(a)); // same day: ignored, so a burst cannot rewrite the reading
        (,, uint64 t1b,) = rot.checkpoints(address(a));
        assertEq(t1, t1b);
    }
}
