// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {AdapterBase} from "./AdapterBase.sol";
import {IMorphoBlue, MarketParams} from "../interfaces/External.sol";

/// @title MorphoBlueAdapter
/// @notice Supplies the loan token to a Morpho Blue market on behalf of the user. Terminal step: the supply
/// position belongs to the user in Morpho itself (tokenOut = address(0)); Netrona holds nothing afterwards.
/// Withdrawing is done by the user directly against Morpho (it needs the position owner).
/// data = abi.encode(MarketParams).
contract MorphoBlueAdapter is AdapterBase {
    IMorphoBlue public immutable morpho;

    constructor(address router_, IMorphoBlue morpho_) AdapterBase(router_) {
        morpho = morpho_;
    }

    function protocolId() external pure returns (string memory) {
        return "morpho-blue";
    }

    function version() external pure returns (uint16) {
        return 1;
    }

    function execute(address tokenIn, address tokenOut, uint256 amountIn, bytes calldata data, address onBehalf)
        external
        onlyRouter
        returns (uint256)
    {
        if (tokenOut != address(0) || onBehalf == address(0)) revert Unsupported();
        MarketParams memory mp = abi.decode(data, (MarketParams));
        if (mp.loanToken != tokenIn) revert Unsupported();

        _approveExact(tokenIn, address(morpho), amountIn);
        morpho.supply(mp, amountIn, 0, onBehalf, "");
        _clearApproval(tokenIn, address(morpho));
        _sweep(tokenIn);
        return 0;
    }
}
