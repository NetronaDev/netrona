// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

/// @title NetronaLock
/// @notice Locks NTR behind a subject, an address the lock speaks for: a coin that wants routes on Netrona, or a
/// Strategy Vault whose author puts up a bond. Every lock stays the property of the account that made it.
///  - Leaving takes a fixed notice: `requestUnlock` stops the amount from counting at once, `withdraw` pays it back
///    after NOTICE. The notice can be cancelled while it runs.
///  - There is no owner, no fee, no reward and no way for anyone else to move or keep a lock.
contract NetronaLock is ReentrancyGuard {
    using SafeERC20 for IERC20;

    struct Position {
        uint256 active; // counts for the subject
        uint256 leaving; // under notice, no longer counts
        uint64 readyAt; // when `leaving` can be withdrawn
    }

    uint256 public constant NOTICE = 7 days;
    IERC20 public immutable ntr;

    /// subject => account => position
    mapping(address => mapping(address => Position)) public positions;
    /// NTR that counts for a subject, over all accounts
    mapping(address => uint256) public activeOf;
    /// NTR owed to all accounts together, active or leaving
    uint256 public totalOwed;

    event Locked(address indexed subject, address indexed account, uint256 amount, uint256 activeOfSubject);
    event UnlockRequested(address indexed subject, address indexed account, uint256 amount, uint64 readyAt, uint256 activeOfSubject);
    event UnlockCancelled(address indexed subject, address indexed account, uint256 amount, uint256 activeOfSubject);
    event Withdrawn(address indexed subject, address indexed account, uint256 amount);

    error ZeroAddress();
    error ZeroAmount();
    error NotEnoughLocked();
    error NothingLeaving();
    error NoticeRunning(uint64 readyAt);
    error TransferAmountMismatch();

    constructor(IERC20 ntr_) {
        if (address(ntr_) == address(0)) revert ZeroAddress();
        ntr = ntr_;
    }

    function lock(address subject, uint256 amount) external nonReentrant {
        if (subject == address(0)) revert ZeroAddress();
        if (amount == 0) revert ZeroAmount();
        uint256 before = ntr.balanceOf(address(this));
        ntr.safeTransferFrom(msg.sender, address(this), amount);
        if (ntr.balanceOf(address(this)) - before != amount) revert TransferAmountMismatch();
        positions[subject][msg.sender].active += amount;
        totalOwed += amount;
        uint256 total = activeOf[subject] += amount;
        emit Locked(subject, msg.sender, amount, total);
    }

    /// @notice Start the notice for part or all of a lock. A second request restarts the notice for the whole leaving amount.
    function requestUnlock(address subject, uint256 amount) external {
        if (amount == 0) revert ZeroAmount();
        Position storage p = positions[subject][msg.sender];
        if (amount > p.active) revert NotEnoughLocked();
        p.active -= amount;
        p.leaving += amount;
        p.readyAt = uint64(block.timestamp + NOTICE);
        uint256 total = activeOf[subject] -= amount;
        emit UnlockRequested(subject, msg.sender, amount, p.readyAt, total);
    }

    /// @notice Put the whole leaving amount back to work.
    function cancelUnlock(address subject) external {
        Position storage p = positions[subject][msg.sender];
        uint256 amount = p.leaving;
        if (amount == 0) revert NothingLeaving();
        p.leaving = 0;
        p.readyAt = 0;
        p.active += amount;
        uint256 total = activeOf[subject] += amount;
        emit UnlockCancelled(subject, msg.sender, amount, total);
    }

    function withdraw(address subject) external nonReentrant {
        Position storage p = positions[subject][msg.sender];
        uint256 amount = p.leaving;
        if (amount == 0) revert NothingLeaving();
        if (block.timestamp < p.readyAt) revert NoticeRunning(p.readyAt);
        p.leaving = 0;
        p.readyAt = 0;
        totalOwed -= amount;
        ntr.safeTransfer(msg.sender, amount);
        emit Withdrawn(subject, msg.sender, amount);
    }
}
