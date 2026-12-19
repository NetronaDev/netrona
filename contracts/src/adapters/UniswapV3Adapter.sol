// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {AdapterBase} from "./AdapterBase.sol";
import {ISwapRouter02, IUniswapV3Factory} from "../interfaces/External.sol";

/// @title UniswapV3Adapter
/// @notice Exact-input swap through one Uniswap V3 pool via the official SwapRouter02.
/// data = abi.encode(uint24 fee). The pool must exist in the official factory.
contract UniswapV3Adapter is AdapterBase {
    ISwapRouter02 public immutable swapRouter;
    IUniswapV3Factory public immutable factory;

    error NoPool();

    constructor(address router_, ISwapRouter02 swapRouter_, IUniswapV3Factory factory_) AdapterBase(router_) {
        swapRouter = swapRouter_;
        factory = factory_;
    }

    function protocolId() external pure returns (string memory) {
        return "uniswap-v3";
    }

    function version() external pure returns (uint16) {
        return 1;
    }

    function execute(address tokenIn, address tokenOut, uint256 amountIn, bytes calldata data, address)
        external
        onlyRouter
        returns (uint256 amountOut)
    {
        if (tokenOut == address(0) || tokenIn == tokenOut) revert Unsupported();
        uint24 fee = abi.decode(data, (uint24));
        if (factory.getPool(tokenIn, tokenOut, fee) == address(0)) revert NoPool();

        _approveExact(tokenIn, address(swapRouter), amountIn);
        amountOut = swapRouter.exactInputSingle(
            ISwapRouter02.ExactInputSingleParams({
                tokenIn: tokenIn,
                tokenOut: tokenOut,
                fee: fee,
                recipient: router,
                amountIn: amountIn,
                amountOutMinimum: 0, // the router enforces the step and final minimums
                sqrtPriceLimitX96: 0
            })
        );
        _clearApproval(tokenIn, address(swapRouter));
        _sweep(tokenIn);
    }
}
