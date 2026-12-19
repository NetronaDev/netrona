// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {AdapterBase} from "./AdapterBase.sol";
import {IWETH9, IPoolManager, IUnlockCallback, PoolKey, SwapParams} from "../interfaces/External.sol";

/// @title UniswapV4Adapter
/// @notice Exact-input swap through one hook-free Uniswap V4 pool, straight against the official PoolManager.
/// data = abi.encode(PoolKey). A pool whose currency0 is native ETH is used with WETH on the router side: the adapter
/// unwraps before paying the PoolManager and wraps what it takes, so the router only ever handles ERC-20s.
contract UniswapV4Adapter is AdapterBase, IUnlockCallback {
    using SafeERC20 for IERC20;

    IPoolManager public immutable poolManager;
    IWETH9 public immutable weth;

    uint160 internal constant MIN_PRICE_LIMIT = 4295128740; // TickMath.MIN_SQRT_PRICE + 1
    uint160 internal constant MAX_PRICE_LIMIT = 1461446703485210103287273052203988822378723970341; // MAX_SQRT_PRICE - 1

    error HookedPool();
    error WrongPool();
    error NotPoolManager();
    error UnexpectedEth();

    constructor(address router_, IPoolManager poolManager_, IWETH9 weth_) AdapterBase(router_) {
        poolManager = poolManager_;
        weth = weth_;
    }

    function protocolId() external pure returns (string memory) {
        return "uniswap-v4";
    }

    function version() external pure returns (uint16) {
        return 1;
    }

    function execute(address tokenIn, address tokenOut, uint256 amountIn, bytes calldata data, address)
        external
        onlyRouter
        returns (uint256 amountOut)
    {
        PoolKey memory key = abi.decode(data, (PoolKey));
        // Hooks are third-party code the PoolManager would call during the swap: never routed.
        if (key.hooks != address(0)) revert HookedPool();
        if (amountIn == 0 || amountIn > uint256(uint128(type(int128).max))) revert Unsupported();
        bool zeroForOne;
        if (tokenIn == _erc(key.currency0) && tokenOut == _erc(key.currency1)) zeroForOne = true;
        else if (tokenIn == _erc(key.currency1) && tokenOut == _erc(key.currency0)) zeroForOne = false;
        else revert WrongPool();

        amountOut = abi.decode(poolManager.unlock(abi.encode(key, zeroForOne, amountIn)), (uint256));
        IERC20(tokenOut).safeTransfer(router, amountOut);
        _sweep(tokenIn); // input the pool did not take (price limit reached) goes back to the router
    }

    /// Called by the PoolManager inside `unlock`, which only this contract starts (from `execute`).
    function unlockCallback(bytes calldata raw) external returns (bytes memory) {
        if (msg.sender != address(poolManager)) revert NotPoolManager();
        (PoolKey memory key, bool zeroForOne, uint256 amountIn) = abi.decode(raw, (PoolKey, bool, uint256));
        int256 delta = poolManager.swap(
            key, SwapParams(zeroForOne, -int256(amountIn), zeroForOne ? MIN_PRICE_LIMIT : MAX_PRICE_LIMIT), ""
        );
        int128 d0 = int128(delta >> 128);
        int128 d1 = int128(delta);
        (int128 paid, int128 got) = zeroForOne ? (d0, d1) : (d1, d0);
        (address inCur, address outCur) = zeroForOne ? (key.currency0, key.currency1) : (key.currency1, key.currency0);
        uint256 owe = uint256(uint128(-paid));
        uint256 out = uint256(uint128(got));

        if (inCur == address(0)) {
            weth.withdraw(owe);
            poolManager.settle{value: owe}();
        } else {
            poolManager.sync(inCur);
            IERC20(inCur).safeTransfer(address(poolManager), owe);
            poolManager.settle();
        }
        poolManager.take(outCur, address(this), out);
        if (outCur == address(0)) weth.deposit{value: out}();
        return abi.encode(out);
    }

    function _erc(address currency) internal view returns (address) {
        return currency == address(0) ? address(weth) : currency;
    }

    /// ETH arrives only from WETH (unwrap) and the PoolManager (take of native ETH).
    receive() external payable {
        if (msg.sender != address(weth) && msg.sender != address(poolManager)) revert UnexpectedEth();
    }
}
