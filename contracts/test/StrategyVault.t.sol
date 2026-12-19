// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Test} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {NetronaRegistry} from "../src/NetronaRegistry.sol";
import {NetronaCuratedList} from "../src/features/NetronaCuratedList.sol";
import {NetronaStrategyFactory} from "../src/features/NetronaStrategyFactory.sol";
import {NetronaStrategyVault} from "../src/features/NetronaStrategyVault.sol";
import {ICuratedList, INetronaRegistryView} from "../src/features/IFeatureExternal.sol";
import {MockERC20, MockVault} from "./mocks/Mocks.sol";
import {CappedVault, ZeroMaxVault, RefusingVault} from "./mocks/FeatureMocks.sol";

contract StrategyBase is Test {
    NetronaRegistry registry;
    NetronaCuratedList list;
    NetronaStrategyFactory factory;
    MockERC20 usdg;
    MockVault t1;
    MockVault t2;
    MockVault offList;

    address admin = address(0xA11CE);
    address creator = address(0xC0FFEE);
    address alice = address(0xA1);
    address bob = address(0xB2);

    function _deployBase() internal {
        usdg = new MockERC20("USDG", "USDG", 6);
        t1 = new MockVault(IERC20(address(usdg)));
        t2 = new MockVault(IERC20(address(usdg)));
        offList = new MockVault(IERC20(address(usdg)));
        registry = new NetronaRegistry(admin);
        address[] memory initial = new address[](2);
        initial[0] = address(t1);
        initial[1] = address(t2);
        list = new NetronaCuratedList(admin, initial);
        factory = new NetronaStrategyFactory(INetronaRegistryView(address(registry)), ICuratedList(address(list)));
    }

    function _publish(address author) internal returns (uint256 id) {
        vm.prank(author);
        id = registry.publishWorkflow('{"spec":"netrona.workflow/1","name":"USDG split"}', 0);
    }

    function _vault(uint16 feeBps) internal returns (NetronaStrategyVault v) {
        uint256 wid = _publish(creator);
        address[] memory ts = new address[](2);
        ts[0] = address(t1);
        ts[1] = address(t2);
        uint16[] memory ws = new uint16[](2);
        ws[0] = 6_000;
        ws[1] = 4_000;
        vm.prank(creator);
        v = NetronaStrategyVault(factory.create(wid, IERC20(address(usdg)), ts, ws, feeBps, "Netrona USDG Split", "nxUSDG"));
    }

    function _deposit(NetronaStrategyVault v, address who, uint256 amt) internal returns (uint256 shares) {
        usdg.mint(who, amt);
        vm.startPrank(who);
        usdg.approve(address(v), amt);
        shares = v.deposit(amt, who);
        vm.stopPrank();
    }

    /// yield: donate to both targets in proportion
    function _yield(uint256 amt) internal {
        usdg.mint(address(t1), (amt * 6) / 10);
        usdg.mint(address(t2), amt - (amt * 6) / 10);
    }
}

contract StrategyVaultTest is StrategyBase {
    function setUp() public {
        _deployBase();
    }

    // ------------------------------------------------------------------ factory

    function test_onlyTheAuthorCreatesAndOnlyOnce() public {
        uint256 wid = _publish(creator);
        address[] memory ts = new address[](1);
        ts[0] = address(t1);
        uint16[] memory ws = new uint16[](1);
        ws[0] = 10_000;
        vm.prank(bob);
        vm.expectRevert(NetronaStrategyFactory.NotAuthor.selector);
        factory.create(wid, IERC20(address(usdg)), ts, ws, 1_000, "x", "x");
        vm.prank(creator);
        address v = factory.create(wid, IERC20(address(usdg)), ts, ws, 1_000, "x", "x");
        assertTrue(factory.isStrategy(v));
        assertFalse(factory.isStrategy(address(t1)));
        vm.prank(creator);
        vm.expectRevert(abi.encodeWithSelector(NetronaStrategyFactory.AlreadyCreated.selector, v));
        factory.create(wid, IERC20(address(usdg)), ts, ws, 1_000, "x", "x");
    }

    function test_withdrawnWorkflowAndUnknownIdAreRefused() public {
        uint256 wid = _publish(creator);
        vm.prank(creator);
        registry.withdrawWorkflow(wid);
        address[] memory ts = new address[](1);
        ts[0] = address(t1);
        uint16[] memory ws = new uint16[](1);
        ws[0] = 10_000;
        vm.startPrank(creator);
        vm.expectRevert(NetronaStrategyFactory.WorkflowWithdrawn.selector);
        factory.create(wid, IERC20(address(usdg)), ts, ws, 1_000, "x", "x");
        vm.expectRevert(NetronaStrategyFactory.NotAuthor.selector);
        factory.create(99, IERC20(address(usdg)), ts, ws, 1_000, "x", "x");
        vm.stopPrank();
    }

    function test_targetsMustBeCuratedAndWeightsAndFeeValid() public {
        uint256 wid = _publish(creator);
        address[] memory ts = new address[](2);
        ts[0] = address(t1);
        ts[1] = address(offList);
        uint16[] memory ws = new uint16[](2);
        ws[0] = 5_000;
        ws[1] = 5_000;
        vm.startPrank(creator);
        vm.expectRevert(abi.encodeWithSelector(NetronaStrategyFactory.NotCurated.selector, address(offList)));
        factory.create(wid, IERC20(address(usdg)), ts, ws, 1_000, "x", "x");
        ts[1] = address(t2);
        ws[1] = 4_000; // 90%
        vm.expectRevert(NetronaStrategyVault.BadParams.selector);
        factory.create(wid, IERC20(address(usdg)), ts, ws, 1_000, "x", "x");
        ws[1] = 5_000;
        vm.expectRevert(NetronaStrategyVault.BadParams.selector);
        factory.create(wid, IERC20(address(usdg)), ts, ws, 2_001, "x", "x"); // above the 20% cap
        ts[1] = address(t1); // duplicate
        vm.expectRevert(NetronaStrategyVault.BadParams.selector);
        factory.create(wid, IERC20(address(usdg)), ts, ws, 1_000, "x", "x");
        vm.stopPrank();
    }

    // ------------------------------------------------------------------ vault behaviour

    function test_depositSplitsByWeightAndWithdrawPullsBack() public {
        NetronaStrategyVault v = _vault(1_000);
        _deposit(v, alice, 1_000e6);
        assertEq(t1.previewRedeem(t1.balanceOf(address(v))), 600e6);
        assertEq(t2.previewRedeem(t2.balanceOf(address(v))), 400e6);
        assertEq(usdg.balanceOf(address(v)), 0);
        assertEq(v.totalAssets(), 1_000e6);
        vm.prank(alice);
        v.withdraw(700e6, alice, alice);
        assertEq(usdg.balanceOf(alice), 700e6);
        assertApproxEqAbs(v.totalAssets(), 300e6, 1);
    }

    function test_feeIsTakenOnGainsOnlyAndNeverAboveTheCap() public {
        NetronaStrategyVault v = _vault(1_000); // 10% of gains
        _deposit(v, alice, 1_000e6);
        v.accrueFee();
        assertEq(v.balanceOf(creator), 0, "no fee on deposits");
        _yield(100e6);
        v.accrueFee();
        uint256 creatorValue = v.convertToAssets(v.balanceOf(creator));
        assertLe(creatorValue, 10e6, "at most 10% of the 100 USDG gain");
        assertApproxEqAbs(creatorValue, 10e6, 2);
        assertApproxEqAbs(v.convertToAssets(v.balanceOf(alice)), 1_090e6, 2);
    }

    function test_noFeeWhileBelowTheHighWaterMark() public {
        NetronaStrategyVault v = _vault(2_000);
        _deposit(v, alice, 1_000e6);
        _yield(100e6);
        v.accrueFee();
        uint256 feeShares = v.balanceOf(creator);
        // a loss: burn part of t1's assets
        vm.prank(address(t1));
        usdg.transfer(address(0xdead), 50e6);
        v.accrueFee();
        // recovery back to the old high: no new fee
        usdg.mint(address(t1), 50e6);
        v.accrueFee();
        assertApproxEqAbs(v.balanceOf(creator), feeShares, 1, "fee only above the best price");
    }

    function test_onlyTheCreatorCanLowerTheFeeAndNeverRaiseIt() public {
        NetronaStrategyVault v = _vault(1_000);
        vm.prank(bob);
        vm.expectRevert(NetronaStrategyVault.NotCreator.selector);
        v.lowerFee(500);
        vm.startPrank(creator);
        vm.expectRevert(NetronaStrategyVault.BadParams.selector);
        v.lowerFee(1_500);
        v.lowerFee(500);
        vm.stopPrank();
        assertEq(v.feeBps(), 500);
    }

    function _vaultOver(address a, address b) internal returns (NetronaStrategyVault v) {
        vm.startPrank(admin);
        list.setCurated(a, true);
        list.setCurated(b, true);
        vm.stopPrank();
        uint256 wid = _publish(creator);
        address[] memory ts = new address[](2);
        ts[0] = a;
        ts[1] = b;
        uint16[] memory ws = new uint16[](2);
        ws[0] = 5_000;
        ws[1] = 5_000;
        vm.prank(creator);
        v = NetronaStrategyVault(factory.create(wid, IERC20(address(usdg)), ts, ws, 0, "x", "x"));
    }

    /// Morpho Vault V2 reports 0 from every max function and still serves deposits and withdrawals.
    function test_targetsReportingZeroMaxStillInvestAndPayBack() public {
        ZeroMaxVault z1 = new ZeroMaxVault(IERC20(address(usdg)));
        ZeroMaxVault z2 = new ZeroMaxVault(IERC20(address(usdg)));
        NetronaStrategyVault v = _vaultOver(address(z1), address(z2));
        _deposit(v, alice, 1_000e6);
        assertEq(usdg.balanceOf(address(v)), 0, "nothing left idle");
        assertEq(z1.previewRedeem(z1.balanceOf(address(v))), 500e6);
        assertEq(z2.previewRedeem(z2.balanceOf(address(v))), 500e6);
        assertGt(v.maxRedeem(alice), 0, "the position counts as liquidity");
        vm.prank(alice);
        v.withdraw(300e6, alice, alice);
        assertEq(usdg.balanceOf(alice), 300e6);
        vm.startPrank(alice);
        v.redeem(v.balanceOf(alice), alice, alice);
        vm.stopPrank();
        assertApproxEqAbs(usdg.balanceOf(alice), 1_000e6, 2, "everything comes back");
        assertEq(z1.balanceOf(address(v)) + z2.balanceOf(address(v)), 0, "both positions emptied");
    }

    /// A target that refuses a deposit leaves its part idle instead of blocking the whole deposit.
    function test_refusingTargetLeavesItsPartIdle() public {
        RefusingVault r = new RefusingVault(IERC20(address(usdg)));
        NetronaStrategyVault v = _vaultOver(address(r), address(t1));
        _deposit(v, alice, 1_000e6);
        assertEq(usdg.balanceOf(address(v)), 500e6, "the refused half stays idle");
        assertEq(t1.previewRedeem(t1.balanceOf(address(v))), 500e6);
        vm.startPrank(alice);
        v.redeem(v.balanceOf(alice), alice, alice);
        vm.stopPrank();
        assertApproxEqAbs(usdg.balanceOf(alice), 1_000e6, 2);
    }

    function test_cappedTargetLeavesTheRestIdle() public {
        CappedVault capped = new CappedVault(IERC20(address(usdg)), 100e6);
        vm.prank(admin);
        list.setCurated(address(capped), true);
        uint256 wid = _publish(creator);
        address[] memory ts = new address[](2);
        ts[0] = address(capped);
        ts[1] = address(t1);
        uint16[] memory ws = new uint16[](2);
        ws[0] = 5_000;
        ws[1] = 5_000;
        vm.prank(creator);
        NetronaStrategyVault v = NetronaStrategyVault(factory.create(wid, IERC20(address(usdg)), ts, ws, 0, "x", "x"));
        _deposit(v, alice, 1_000e6);
        assertEq(usdg.balanceOf(address(v)), 400e6, "what the capped target refused stays idle");
        assertEq(v.totalAssets(), 1_000e6);
    }

    /// Classic inflation attack: first depositor donates to the vault to make the next deposit round to 0 shares.
    function test_inflationAttackDoesNotPay() public {
        NetronaStrategyVault v = _vault(0);
        _deposit(v, bob, 1);
        usdg.mint(bob, 10_000e6);
        vm.prank(bob);
        usdg.transfer(address(v), 10_000e6); // donation
        _deposit(v, alice, 1_000e6);
        uint256 aliceValue = v.previewRedeem(v.balanceOf(alice));
        assertGe(aliceValue, 999e6, "alice keeps her deposit");
        uint256 bobValue = v.previewRedeem(v.balanceOf(bob));
        assertLt(bobValue, 10_000e6, "the attacker loses money");
    }

    /// A round trip never pays: deposit then redeem everything returns at most what went in.
    function testFuzz_roundTripNeverProfits(uint256 seedAmt, uint256 amt, uint256 gain) public {
        NetronaStrategyVault v = _vault(1_500);
        seedAmt = bound(seedAmt, 1e3, 1e15);
        amt = bound(amt, 1e3, 1e15);
        gain = bound(gain, 0, 1e14);
        _deposit(v, alice, seedAmt);
        _yield(gain);
        vm.assume(v.previewDeposit(amt) > 0); // dust deposits worth no share are refused
        uint256 shares = _deposit(v, bob, amt);
        vm.prank(bob);
        uint256 back = v.redeem(shares, bob, bob);
        assertLe(back, amt);
    }

    /// Another follower's deposit and withdrawal never lowers Alice's value by more than rounding dust.
    function testFuzz_othersCannotTakeFromAlice(uint256 a, uint256 b, uint256 w, uint256 gain) public {
        NetronaStrategyVault v = _vault(1_000);
        a = bound(a, 1e6, 1e15);
        b = bound(b, 1e3, 1e15);
        gain = bound(gain, 0, 1e13);
        _deposit(v, alice, a);
        _yield(gain);
        v.accrueFee();
        uint256 before = v.previewRedeem(v.balanceOf(alice));
        uint256 shares = _deposit(v, bob, b);
        w = bound(w, 0, shares);
        if (w > 0) {
            vm.prank(bob);
            v.redeem(w, bob, bob);
        }
        uint256 afterValue = v.previewRedeem(v.balanceOf(alice));
        assertGe(afterValue, before, "no follower pays for another one's rounding");
    }
}

/// Invariant handler: followers deposit, withdraw and redeem while the targets earn yield.
contract StrategyHandler is Test {
    NetronaStrategyVault public v;
    MockERC20 public usdg;
    MockVault public t1;
    MockVault public t2;
    address[] public actors;
    uint256 public totalGain;
    uint256 public deposited;
    uint256 public withdrawn;
    /// value of every fee share at the moment it was minted
    uint256 public feeTaken;
    address public creator;

    modifier trackFee() {
        uint256 c0 = v.balanceOf(creator);
        _;
        uint256 c1 = v.balanceOf(creator);
        if (c1 > c0) feeTaken += v.convertToAssets(c1 - c0);
    }

    constructor(NetronaStrategyVault v_, MockERC20 usdg_, MockVault t1_, MockVault t2_) {
        v = v_;
        usdg = usdg_;
        t1 = t1_;
        t2 = t2_;
        creator = v_.creator();
        actors.push(address(0x1001));
        actors.push(address(0x1002));
        actors.push(address(0x1003));
    }

    function deposit(uint256 who, uint256 amt) external trackFee {
        address a = actors[who % actors.length];
        amt = bound(amt, 1e3, 1e13);
        usdg.mint(a, amt);
        vm.startPrank(a);
        usdg.approve(address(v), amt);
        v.deposit(amt, a);
        vm.stopPrank();
        deposited += amt;
    }

    function withdraw(uint256 who, uint256 amt) external trackFee {
        address a = actors[who % actors.length];
        uint256 max = v.maxWithdraw(a);
        if (max == 0) return;
        amt = bound(amt, 1, max);
        vm.prank(a);
        try v.withdraw(amt, a, a) {} catch { return; }
        withdrawn += amt;
    }

    function redeem(uint256 who, uint256 shares) external trackFee {
        address a = actors[who % actors.length];
        uint256 max = v.maxRedeem(a);
        if (max == 0) return;
        shares = bound(shares, 1, max);
        vm.prank(a);
        try v.redeem(shares, a, a) returns (uint256 got) {
            withdrawn += got;
        } catch {
            return;
        }
    }

    function earn(uint256 amt) external {
        if (v.totalAssets() == 0) return;
        amt = bound(amt, 0, v.totalAssets() / 50); // up to 2% per step
        uint256 x = (amt * 6) / 10;
        usdg.mint(address(t1), x);
        usdg.mint(address(t2), amt - x);
        // count only what the vault's own share of the targets earned
        totalGain += amt;
    }

    function accrue() external trackFee {
        v.accrueFee();
    }

    function actorCount() external view returns (uint256) {
        return actors.length;
    }
}

contract StrategyVaultInvariantTest is StrategyBase {
    NetronaStrategyVault v;
    StrategyHandler h;

    function setUp() public {
        _deployBase();
        v = _vault(2_000); // the maximum fee
        h = new StrategyHandler(v, usdg, t1, t2);
        targetContract(address(h));
    }

    /// Solvency: everything every holder can redeem is covered by the vault's assets.
    function invariant_solvent() public view {
        uint256 claims = v.previewRedeem(v.balanceOf(creator));
        for (uint256 i; i < h.actorCount(); ++i) {
            claims += v.previewRedeem(v.balanceOf(h.actors(i)));
        }
        assertLe(claims, v.totalAssets());
    }

    /// Every fee the creator took, valued when it was minted, stays within the cap applied to all gains.
    function invariant_feeNeverAboveCap() public view {
        assertLe(h.feeTaken(), (h.totalGain() * v.MAX_FEE_BPS()) / 10_000 + 10);
    }

    /// Followers as a group never get out more than they put in plus the gains.
    function invariant_followersBounded() public view {
        uint256 held;
        for (uint256 i; i < h.actorCount(); ++i) {
            held += v.previewRedeem(v.balanceOf(h.actors(i)));
        }
        assertLe(held + h.withdrawn(), h.deposited() + h.totalGain() + 10);
    }

    /// Nothing about the vault ever leaves anything on the factory.
    function invariant_factoryHoldsNothing() public view {
        assertEq(usdg.balanceOf(address(factory)), 0);
    }
}
