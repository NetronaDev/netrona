// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {Ownable, Ownable2Step} from "@openzeppelin/contracts/access/Ownable2Step.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {NetronaRouter} from "../NetronaRouter.sol";
import {INtr, IRouterExecute} from "./INtr.sol";

/// @title NetronaFeeBurner
/// @notice Fee recipient of NetronaRouter. It turns the router fees it receives into NTR through the router itself and
/// burns that NTR in the same transaction.
///  - The operator picks the route and the minimum NTR out. It can only buy NTR and burn it: the route must end in NTR,
///    the output comes back here and nothing is ever sent to the operator.
///  - NTR that arrives as a fee is burned by anyone calling `burnHeld`. NTR can leave this contract only by burning.
///  - The owner names the operator and can move out a token that has no route to NTR, never NTR itself.
contract NetronaFeeBurner is Ownable2Step, ReentrancyGuard {
    using SafeERC20 for IERC20;

    INtr public immutable ntr;
    IRouterExecute public immutable router;
    address public operator;
    uint256 public totalBurned;

    event OperatorSet(address indexed operator);
    event BoughtAndBurned(address indexed tokenIn, uint256 amountIn, uint256 burned);
    event HeldBurned(uint256 burned);
    event Recovered(address indexed token, address indexed to, uint256 amount);

    error ZeroAddress();
    error ZeroAmount();
    error NotOperator();
    error BadRoute();
    error NoMinimum();
    error BurnedTooLittle(uint256 burned, uint256 minNtr);
    error CannotRecoverNtr();

    constructor(address owner_, INtr ntr_, IRouterExecute router_, address operator_) Ownable(owner_) {
        if (address(ntr_) == address(0) || address(router_) == address(0) || operator_ == address(0)) revert ZeroAddress();
        ntr = ntr_;
        router = router_;
        operator = operator_;
        emit OperatorSet(operator_);
    }

    function setOperator(address operator_) external onlyOwner {
        if (operator_ == address(0)) revert ZeroAddress();
        operator = operator_;
        emit OperatorSet(operator_);
    }

    /// @notice Swap `amountIn` of a held fee token into NTR and burn all of it.
    /// @param minNtr the least NTR the swap may return, never 0.
    function buyAndBurn(address tokenIn, uint256 amountIn, NetronaRouter.Step[] calldata steps, uint256 minNtr) external nonReentrant returns (uint256 burned) {
        if (msg.sender != operator) revert NotOperator();
        if (amountIn == 0) revert ZeroAmount();
        if (minNtr == 0) revert NoMinimum();
        uint256 n = steps.length;
        if (tokenIn == address(ntr) || n == 0 || steps[0].tokenIn != tokenIn || steps[n - 1].tokenOut != address(ntr)) revert BadRoute();

        uint256 before = ntr.balanceOf(address(this));
        IERC20(tokenIn).forceApprove(address(router), amountIn);
        router.execute(
            NetronaRouter.Plan({
                tokenIn: tokenIn,
                amountIn: amountIn,
                steps: steps,
                recipient: address(this),
                minFinalOut: minNtr,
                deadline: block.timestamp,
                unwrapEth: false
            })
        );
        IERC20(tokenIn).forceApprove(address(router), 0);
        burned = ntr.balanceOf(address(this)) - before;
        if (burned < minNtr) revert BurnedTooLittle(burned, minNtr);
        _burn(burned);
        emit BoughtAndBurned(tokenIn, amountIn, burned);
    }

    /// @notice Burn the NTR this contract holds, for example fees paid in NTR. Anyone can call it.
    function burnHeld() external nonReentrant returns (uint256 burned) {
        burned = ntr.balanceOf(address(this));
        if (burned == 0) revert ZeroAmount();
        _burn(burned);
        emit HeldBurned(burned);
    }

    /// @notice Move out a fee token that cannot be routed to NTR.
    function recover(IERC20 token, address to, uint256 amount) external onlyOwner nonReentrant {
        if (address(token) == address(ntr)) revert CannotRecoverNtr();
        if (to == address(0)) revert ZeroAddress();
        token.safeTransfer(to, amount);
        emit Recovered(address(token), to, amount);
    }

    function _burn(uint256 amount) private {
        totalBurned += amount;
        ntr.burn(amount);
    }
}
