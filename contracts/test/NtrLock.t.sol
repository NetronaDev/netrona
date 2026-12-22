// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Test} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {NetronaLock} from "../src/ntr/NetronaLock.sol";
import {MockNtr, FeeNtr} from "./mocks/NtrMocks.sol";

contract NtrLockTest is Test {
    MockNtr ntr;
    NetronaLock lock;
    address alice = address(0xA11CE);
    address bob = address(0xB0B);
    address coin = address(0xC014);
    uint256 t0 = 1_800_000_000;

    event Locked(address indexed subject, address indexed account, uint256 amount, uint256 activeOfSubject);

    function setUp() public {
        vm.warp(t0);
        ntr = new MockNtr();
        lock = new NetronaLock(IERC20(address(ntr)));
        ntr.transfer(alice, 10_000_000e18);
        ntr.transfer(bob, 10_000_000e18);
        vm.prank(alice);
        ntr.approve(address(lock), type(uint256).max);
        vm.prank(bob);
        ntr.approve(address(lock), type(uint256).max);
    }

    function _pos(address subject, address who) internal view returns (uint256 a, uint256 l, uint64 r) {
        return lock.positions(subject, who);
    }

    function test_lockCountsForTheSubject() public {
        vm.expectEmit(true, true, false, true);
        emit Locked(coin, alice, 3e18, 3e18);
        vm.prank(alice);
        lock.lock(coin, 3e18);
        vm.prank(bob);
        lock.lock(coin, 2e18);
        assertEq(lock.activeOf(coin), 5e18);
        assertEq(lock.activeOf(address(0xBEEF)), 0);
        assertEq(lock.totalOwed(), 5e18);
        assertEq(ntr.balanceOf(address(lock)), 5e18);
    }

    function test_leavingTakesTheFullNotice() public {
        vm.startPrank(alice);
        lock.lock(coin, 5e18);
        lock.requestUnlock(coin, 2e18);
        (uint256 a, uint256 l, uint64 r) = _pos(coin, alice);
        assertEq(a, 3e18);
        assertEq(l, 2e18);
        assertEq(r, t0 + 7 days);
        assertEq(lock.activeOf(coin), 3e18, "a leaving amount stops counting at once");

        vm.warp(t0 + 7 days - 1);
        vm.expectRevert(abi.encodeWithSelector(NetronaLock.NoticeRunning.selector, uint64(t0 + 7 days)));
        lock.withdraw(coin);
        vm.warp(t0 + 7 days);
        lock.withdraw(coin);
        vm.stopPrank();
        assertEq(ntr.balanceOf(alice), 10_000_000e18 - 3e18);
        assertEq(lock.totalOwed(), 3e18);
    }

    function test_secondRequestRestartsTheNotice() public {
        vm.startPrank(alice);
        lock.lock(coin, 5e18);
        lock.requestUnlock(coin, 1e18);
        vm.warp(t0 + 6 days);
        lock.requestUnlock(coin, 1e18);
        vm.warp(t0 + 7 days);
        vm.expectRevert(abi.encodeWithSelector(NetronaLock.NoticeRunning.selector, uint64(t0 + 13 days)));
        lock.withdraw(coin);
        vm.warp(t0 + 13 days);
        lock.withdraw(coin);
        vm.stopPrank();
        assertEq(lock.totalOwed(), 3e18);
    }

    function test_cancelPutsItBackToWork() public {
        vm.startPrank(alice);
        lock.lock(coin, 5e18);
        lock.requestUnlock(coin, 5e18);
        lock.cancelUnlock(coin);
        (uint256 a, uint256 l, uint64 r) = _pos(coin, alice);
        assertEq(a, 5e18);
        assertEq(l, 0);
        assertEq(r, 0);
        assertEq(lock.activeOf(coin), 5e18);
        vm.expectRevert(NetronaLock.NothingLeaving.selector);
        lock.withdraw(coin);
        vm.expectRevert(NetronaLock.NothingLeaving.selector);
        lock.cancelUnlock(coin);
        vm.stopPrank();
    }

    function test_nobodyTouchesAnotherLock() public {
        vm.prank(alice);
        lock.lock(coin, 5e18);
        vm.startPrank(bob);
        vm.expectRevert(NetronaLock.NotEnoughLocked.selector);
        lock.requestUnlock(coin, 1);
        vm.expectRevert(NetronaLock.NothingLeaving.selector);
        lock.withdraw(coin);
        vm.stopPrank();
    }

    function test_withdrawPaysOnce() public {
        vm.startPrank(alice);
        lock.lock(coin, 5e18);
        lock.requestUnlock(coin, 5e18);
        vm.warp(t0 + 8 days);
        lock.withdraw(coin);
        vm.expectRevert(NetronaLock.NothingLeaving.selector);
        lock.withdraw(coin);
        vm.stopPrank();
        assertEq(ntr.balanceOf(alice), 10_000_000e18);
    }

    function test_badInputs() public {
        vm.startPrank(alice);
        vm.expectRevert(NetronaLock.ZeroAmount.selector);
        lock.lock(coin, 0);
        vm.expectRevert(NetronaLock.ZeroAddress.selector);
        lock.lock(address(0), 1);
        vm.expectRevert(NetronaLock.ZeroAmount.selector);
        lock.requestUnlock(coin, 0);
        vm.stopPrank();
        vm.expectRevert(NetronaLock.ZeroAddress.selector);
        new NetronaLock(IERC20(address(0)));
    }

    function test_refusesATokenThatSkims() public {
        FeeNtr f = new FeeNtr();
        NetronaLock l = new NetronaLock(IERC20(address(f)));
        f.approve(address(l), 1e18);
        vm.expectRevert(NetronaLock.TransferAmountMismatch.selector);
        l.lock(coin, 1e18);
    }

    function testFuzz_roundTripReturnsEverything(uint256 a, uint256 part, uint32 wait) public {
        a = bound(a, 1, 10_000_000e18);
        part = bound(part, 1, a);
        vm.startPrank(alice);
        lock.lock(coin, a);
        lock.requestUnlock(coin, part);
        uint256 t = t0 + 7 days + wait;
        vm.warp(t);
        lock.withdraw(coin);
        if (a > part) {
            lock.requestUnlock(coin, a - part);
            vm.warp(t + 7 days);
            lock.withdraw(coin);
        }
        vm.stopPrank();
        assertEq(ntr.balanceOf(alice), 10_000_000e18);
        assertEq(lock.totalOwed(), 0);
        assertEq(lock.activeOf(coin), 0);
    }
}

contract LockHandler is Test {
    MockNtr public ntr;
    NetronaLock public lock;
    address[3] public who = [address(0xA1), address(0xA2), address(0xA3)];
    address[2] public subject = [address(0xC1), address(0xC2)];
    uint256 public clock = 1_800_000_000;
    uint256 public withdrawals;
    uint256 public earlyWithdrawals;

    constructor(MockNtr n, NetronaLock l) {
        ntr = n;
        lock = l;
    }

    function seed() external {
        for (uint256 i; i < 3; ++i) {
            vm.prank(who[i]);
            ntr.approve(address(lock), type(uint256).max);
        }
        vm.warp(clock);
    }

    function doLock(uint256 w, uint256 s, uint256 amt) external {
        address a = who[w % 3];
        uint256 b = ntr.balanceOf(a);
        if (b == 0) return;
        vm.prank(a);
        lock.lock(subject[s % 2], bound(amt, 1, b));
    }

    function doRequest(uint256 w, uint256 s, uint256 amt) external {
        address a = who[w % 3];
        (uint256 act,,) = lock.positions(subject[s % 2], a);
        if (act == 0) return;
        vm.prank(a);
        lock.requestUnlock(subject[s % 2], bound(amt, 1, act));
    }

    function doCancel(uint256 w, uint256 s) external {
        address a = who[w % 3];
        (, uint256 l,) = lock.positions(subject[s % 2], a);
        if (l == 0) return;
        vm.prank(a);
        lock.cancelUnlock(subject[s % 2]);
    }

    function doWithdraw(uint256 w, uint256 s) external {
        address a = who[w % 3];
        (, uint256 l, uint64 r) = lock.positions(subject[s % 2], a);
        if (l == 0) return;
        vm.prank(a);
        try lock.withdraw(subject[s % 2]) {
            withdrawals++;
            if (clock < r) earlyWithdrawals++;
        } catch {}
    }

    function pass(uint256 secs) external {
        clock += bound(secs, 1, 5 days);
        vm.warp(clock);
    }

    /// NTR sent straight to the contract must not disturb the books.
    function donate(uint256 amt) external {
        address a = who[0];
        uint256 b = ntr.balanceOf(a);
        if (b == 0) return;
        vm.prank(a);
        ntr.transfer(address(lock), bound(amt, 1, b / 100 + 1));
    }
}

contract NtrLockInvariantTest is Test {
    MockNtr ntr;
    NetronaLock lock;
    LockHandler h;

    function setUp() public {
        ntr = new MockNtr();
        lock = new NetronaLock(IERC20(address(ntr)));
        h = new LockHandler(ntr, lock);
        for (uint256 i; i < 3; ++i) ntr.transfer(h.who(i), 1_000_000e18);
        h.seed();
        targetContract(address(h));
        bytes4[] memory sel = new bytes4[](6);
        sel[0] = LockHandler.doLock.selector;
        sel[1] = LockHandler.doRequest.selector;
        sel[2] = LockHandler.doCancel.selector;
        sel[3] = LockHandler.doWithdraw.selector;
        sel[4] = LockHandler.pass.selector;
        sel[5] = LockHandler.donate.selector;
        targetSelector(FuzzSelector(address(h), sel));
    }

    function invariant_everyLockIsBacked() public view {
        uint256 owed;
        for (uint256 s; s < 2; ++s) {
            uint256 act;
            for (uint256 i; i < 3; ++i) {
                (uint256 a, uint256 l,) = lock.positions(h.subject(s), h.who(i));
                act += a;
                owed += a + l;
            }
            assertEq(lock.activeOf(h.subject(s)), act, "subject total is the sum of its active locks");
        }
        assertEq(lock.totalOwed(), owed);
        assertGe(ntr.balanceOf(address(lock)), owed);
    }

    function invariant_noticeAlwaysHolds() public view {
        assertEq(h.earlyWithdrawals(), 0);
    }
}
