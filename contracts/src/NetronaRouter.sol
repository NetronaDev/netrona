// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {Pausable} from "@openzeppelin/contracts/utils/Pausable.sol";
import {Ownable, Ownable2Step} from "@openzeppelin/contracts/access/Ownable2Step.sol";
import {INetronaAdapter} from "./interfaces/INetronaAdapter.sol";
import {IWETH9} from "./interfaces/External.sol";

/// @title NetronaRouter
/// @notice Executes a cross-protocol plan atomically: pull the input once, run each step through an allow-listed
/// adapter, check every step's minimum output and the final minimum, then pay out. If any step fails, everything
/// reverts. The router keeps no funds between transactions and never calls anything except allow-listed adapters,
/// the input token, WETH and the fee recipient (docs/INVARIANTS.md).
contract NetronaRouter is Ownable2Step, Pausable, ReentrancyGuard {
    using SafeERC20 for IERC20;

    struct Step {
        address adapter;
        address tokenIn;
        address tokenOut; // address(0) = terminal step that credits a position to the user
        uint256 minOut;
        bytes data;
    }

    struct Plan {
        address tokenIn;
        uint256 amountIn;
        Step[] steps;
        address recipient;
        uint256 minFinalOut;
        uint256 deadline;
        bool unwrapEth; // final token is WETH and the user wants native ETH
    }

    uint16 public constant MAX_FEE_BPS = 50; // 0.50% hard cap
    uint256 public constant MAX_STEPS = 8;

    IWETH9 public immutable weth;
    uint16 public feeBps;
    address public feeRecipient;
    mapping(address => bool) public isAdapter;

    event AdapterSet(address indexed adapter, bool enabled);
    event FeeSet(uint16 feeBps, address recipient);
    event Executed(
        address indexed user,
        address indexed tokenIn,
        uint256 amountIn,
        address tokenOut,
        uint256 amountOut,
        uint256 fee,
        uint256 steps
    );

    error Expired();
    error BadSteps();
    error UnknownAdapter(address adapter);
    error BrokenChain(uint256 step);
    error StepSlippage(uint256 step, uint256 out, uint256 minOut);
    error FinalSlippage(uint256 out, uint256 minOut);
    error BadValue();
    error TransferAmountMismatch();
    error FeeTooHigh();
    error ZeroAddress();
    error EthTransferFailed();

    constructor(address owner_, IWETH9 weth_, uint16 feeBps_, address feeRecipient_) Ownable(owner_) {
        if (address(weth_) == address(0) || feeRecipient_ == address(0)) revert ZeroAddress();
        if (feeBps_ > MAX_FEE_BPS) revert FeeTooHigh();
        weth = weth_;
        feeBps = feeBps_;
        feeRecipient = feeRecipient_;
        emit FeeSet(feeBps_, feeRecipient_);
    }

    receive() external payable {
        // only WETH unwraps send ETH here
        if (msg.sender != address(weth)) revert BadValue();
    }

    // ------------------------------------------------------------------ admin

    function setAdapter(address adapter, bool enabled) external onlyOwner {
        if (adapter == address(0)) revert ZeroAddress();
        isAdapter[adapter] = enabled;
        emit AdapterSet(adapter, enabled);
    }

    function setFee(uint16 feeBps_, address recipient) external onlyOwner {
        if (feeBps_ > MAX_FEE_BPS) revert FeeTooHigh();
        if (recipient == address(0)) revert ZeroAddress();
        feeBps = feeBps_;
        feeRecipient = recipient;
        emit FeeSet(feeBps_, recipient);
    }

    function pause() external onlyOwner {
        _pause();
    }

    function unpause() external onlyOwner {
        _unpause();
    }

    // ------------------------------------------------------------------ execution

    /// @notice Fee charged on `amountIn` for a plan. Shown to the user before signing.
    function feeFor(uint256 amountIn) public view returns (uint256) {
        return (amountIn * feeBps) / 10_000;
    }

    function execute(Plan calldata p) external payable nonReentrant whenNotPaused returns (uint256 finalOut) {
        if (block.timestamp > p.deadline) revert Expired();
        uint256 n = p.steps.length;
        if (n == 0 || n > MAX_STEPS) revert BadSteps();
        if (p.recipient == address(0)) revert ZeroAddress();
        if (p.steps[0].tokenIn != p.tokenIn) revert BrokenChain(0);

        // Snapshot router balances of every token the plan touches, so donations and dust are never paid out
        // and anything an adapter leaves behind is refunded instead of stuck.
        address[] memory tokens = new address[](n + 1);
        uint256[] memory before = new uint256[](n + 1);
        tokens[0] = p.tokenIn;
        for (uint256 i; i < n; ++i) {
            tokens[i + 1] = p.steps[i].tokenOut;
        }
        for (uint256 i; i <= n; ++i) {
            if (tokens[i] != address(0)) before[i] = IERC20(tokens[i]).balanceOf(address(this));
        }
        // ETH sent with the call is wrapped below; it is not part of the WETH snapshot.

        // 1. Pull the input.
        if (msg.value > 0) {
            if (p.tokenIn != address(weth) || msg.value != p.amountIn) revert BadValue();
            weth.deposit{value: msg.value}();
        } else {
            uint256 b0 = IERC20(p.tokenIn).balanceOf(address(this));
            IERC20(p.tokenIn).safeTransferFrom(msg.sender, address(this), p.amountIn);
            if (IERC20(p.tokenIn).balanceOf(address(this)) - b0 != p.amountIn) revert TransferAmountMismatch();
        }

        // 2. Fee, disclosed through feeFor() before signing.
        uint256 fee = feeFor(p.amountIn);
        if (fee > 0) IERC20(p.tokenIn).safeTransfer(feeRecipient, fee);
        uint256 amount = p.amountIn - fee;

        // 3. Steps.
        for (uint256 i; i < n; ++i) {
            Step calldata s = p.steps[i];
            if (!isAdapter[s.adapter]) revert UnknownAdapter(s.adapter);
            if (i > 0 && s.tokenIn != p.steps[i - 1].tokenOut) revert BrokenChain(i);
            if (s.tokenOut == address(0) && i != n - 1) revert BrokenChain(i);

            uint256 outBefore = s.tokenOut == address(0) ? 0 : IERC20(s.tokenOut).balanceOf(address(this));
            IERC20(s.tokenIn).safeTransfer(s.adapter, amount);
            INetronaAdapter(s.adapter).execute(s.tokenIn, s.tokenOut, amount, s.data, p.recipient);

            if (s.tokenOut == address(0)) {
                amount = 0;
            } else {
                uint256 outAfter = IERC20(s.tokenOut).balanceOf(address(this));
                // a step whose output equals its input would net the spent amount against the gain
                if (s.tokenOut == s.tokenIn) revert BrokenChain(i);
                amount = outAfter - outBefore;
            }
            if (amount < s.minOut) revert StepSlippage(i, amount, s.minOut);
        }

        // 4. Pay out the final token and refund anything left above the snapshot.
        address finalToken = p.steps[n - 1].tokenOut;
        finalOut = amount;
        if (finalOut < p.minFinalOut) revert FinalSlippage(finalOut, p.minFinalOut);

        for (uint256 i; i <= n; ++i) {
            address t = tokens[i];
            if (t == address(0) || _seenBefore(tokens, i)) continue;
            uint256 bal = IERC20(t).balanceOf(address(this));
            if (bal <= before[i]) continue;
            uint256 excess = bal - before[i];
            address to = (t == p.tokenIn && t != finalToken) ? msg.sender : p.recipient;
            if (t == finalToken && t == address(weth) && p.unwrapEth) {
                weth.withdraw(excess);
                (bool ok,) = p.recipient.call{value: excess}("");
                if (!ok) revert EthTransferFailed();
            } else {
                IERC20(t).safeTransfer(to, excess);
            }
        }

        emit Executed(msg.sender, p.tokenIn, p.amountIn, finalToken, finalOut, fee, n);
    }

    function _seenBefore(address[] memory tokens, uint256 i) private pure returns (bool) {
        for (uint256 j; j < i; ++j) {
            if (tokens[j] == tokens[i]) return true;
        }
        return false;
    }
}
