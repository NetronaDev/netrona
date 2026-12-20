// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {AdapterBase} from "./AdapterBase.sol";

/// @notice The part of Orbio's CREDIT exchange (OrbioExchange, Sourcify exact_match) this adapter uses.
interface IOrbioExchange {
    function buy(uint256 usdgIn, uint256 minCreditOut, address recipient, uint256 maxFills)
        external
        returns (uint256 creditOut, uint256 usdgSpent);
    function credit() external view returns (address);
    function usdg() external view returns (address);
}

/// @title OrbioExchangeAdapter
/// @notice Buys CREDIT on Orbio's on-chain ask book with USDG: cheapest asks first, at most `MAX_FILLS` makers.
/// One direction only (USDG to CREDIT): selling CREDIT on the book is a resting order, not a swap.
/// The exchange takes its fee out of the budget it is given and pulls only what it spends, so any USDG the
/// book could not use is swept back to the router, which refunds it. The approval is exact and cleared after.
/// The exchange address is fixed at deploy and must name this USDG and this CREDIT.
contract OrbioExchangeAdapter is AdapterBase {
    /// The exchange's own work bound (`OrbioExchange.MAX_FILLS`).
    uint256 public constant MAX_FILLS = 64;

    IOrbioExchange public immutable exchange;
    address public immutable usdg;
    address public immutable credit;

    error WrongTokens();
    error Overcharged(uint256 spent, uint256 amountIn);

    constructor(address router_, IOrbioExchange exchange_, address usdg_, address credit_) AdapterBase(router_) {
        if (exchange_.usdg() != usdg_ || exchange_.credit() != credit_) revert WrongTokens();
        exchange = exchange_;
        usdg = usdg_;
        credit = credit_;
    }

    function protocolId() external pure returns (string memory) {
        return "orbio";
    }

    function version() external pure returns (uint16) {
        return 1;
    }

    /// data is empty. The router enforces the step minimum on the CREDIT it receives.
    function execute(address tokenIn, address tokenOut, uint256 amountIn, bytes calldata, address)
        external
        onlyRouter
        returns (uint256 amountOut)
    {
        if (tokenIn != usdg || tokenOut != credit) revert WrongTokens();
        uint256 before = IERC20(usdg).balanceOf(address(this));
        _approveExact(usdg, address(exchange), amountIn);
        (amountOut,) = exchange.buy(amountIn, 0, router, MAX_FILLS);
        _clearApproval(usdg, address(exchange));
        uint256 spent = before - IERC20(usdg).balanceOf(address(this));
        if (spent > amountIn) revert Overcharged(spent, amountIn);
        _sweep(usdg);
        _sweep(credit);
    }
}
