// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {AdapterBase} from "./AdapterBase.sol";

/// Priors (priors.trade) CreditPoolV2 on Robinhood Chain, Sourcify exact_match, checked 2026-12-21
/// (docs/DECISIONS.md, Made, "Priors"). Only the functions this adapter calls.
interface IPriorsCreditPool {
    function usdg() external view returns (address);
    function deposit(uint256 assets, address receiver, uint256 minShares) external returns (uint256 minted);
}

/// @title PriorsPoolAdapter
/// @notice Lends USDG to the Priors credit pool for the user. Deposit only, and a terminal step (tokenOut = address(0)):
/// the pool credits its shares to `onBehalf` itself, so nothing is held here, and the shares cannot be transferred, so
/// the user withdraws from their own wallet. data = abi.encode(uint256 minShares); the pool reverts below it.
contract PriorsPoolAdapter is AdapterBase {
    IPriorsCreditPool public immutable pool;
    address public immutable usdg;

    error WrongToken();

    constructor(address router_, IPriorsCreditPool pool_) AdapterBase(router_) {
        pool = pool_;
        usdg = pool_.usdg();
    }

    function protocolId() external pure returns (string memory) {
        return "priors";
    }

    function version() external pure returns (uint16) {
        return 1;
    }

    function execute(address tokenIn, address tokenOut, uint256 amountIn, bytes calldata data, address onBehalf)
        external
        onlyRouter
        returns (uint256 amountOut)
    {
        if (tokenIn != usdg || tokenOut != address(0)) revert WrongToken();
        uint256 minShares = abi.decode(data, (uint256));
        _approveExact(usdg, address(pool), amountIn);
        amountOut = pool.deposit(amountIn, onBehalf, minShares);
        _clearApproval(usdg, address(pool));
        _sweep(usdg);
    }
}
