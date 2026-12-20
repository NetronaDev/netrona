// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {AdapterBase} from "./AdapterBase.sol";
import {IWETH9, IPoolManager, IUnlockCallback, PoolKey, SwapParams} from "../interfaces/External.sol";

/// @title UniswapV4HookAdapter
/// @notice Exact-input swap through one Uniswap V4 pool that uses one hook contract, fixed at deploy and checked
/// before (verified source, no caller rules, fees taken only through the PoolManager's own deltas). Every other hook,
/// and hook-free pools, are refused: those stay with UniswapV4Adapter. data = abi.encode(PoolKey).
/// @dev The PoolManager returns the caller's delta after the hook's share, so the adapter settles exactly what the
/// swap asks of it and takes what is left for the caller. It never settles more than the step's input: a hook that
/// asked for more would revert the whole plan (`Overcharged`). Native ETH pools are used with WETH on the router side.
contract UniswapV4HookAdapter is AdapterBase, IUnlockCallback {
    using SafeERC20 for IERC20;

    IPoolManager public immutable poolManager;
    IWETH9 public immutable weth;
    /// The one hook this adapter swaps through.
    address public immutable hook;

    uint160 internal constant MIN_PRICE_LIMIT = 4295128740; // TickMath.MIN_SQRT_PRICE + 1
    uint160 internal constant MAX_PRICE_LIMIT = 1461446703485210103287273052203988822378723970341; // MAX_SQRT_PRICE - 1

    error OtherHook();
    error WrongPool();
    error NotPoolManager();
    error UnexpectedEth();
    error Overcharged(uint256 owe, uint256 amountIn);

    constructor(address router_, IPoolManager poolManager_, IWETH9 weth_, address hook_) AdapterBase(router_) {
        poolManager = poolManager_;
        weth = weth_;
        hook = hook_;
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
        if (key.hooks != hook || hook == address(0)) revert OtherHook();
        if (amountIn == 0 || amountIn > uint256(uint128(type(int128).max))) revert Unsupported();
        bool zeroForOne;
        if (tokenIn == _erc(key.currency0) && tokenOut == _erc(key.currency1)) zeroForOne = true;
        else if (tokenIn == _erc(key.currency1) && tokenOut == _erc(key.currency0)) zeroForOne = false;
        else revert WrongPool();

        amountOut = abi.decode(poolManager.unlock(abi.encode(key, zeroForOne, amountIn)), (uint256));
        IERC20(tokenOut).safeTransfer(router, amountOut);
        _sweep(tokenIn); // input the swap did not take goes back to the router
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
        uint256 owe = paid < 0 ? uint256(uint128(-paid)) : 0;
        uint256 out = got > 0 ? uint256(uint128(got)) : 0;
        if (owe > amountIn) revert Overcharged(owe, amountIn);

        if (owe > 0) {
            if (inCur == address(0)) {
                weth.withdraw(owe);
                poolManager.settle{value: owe}();
            } else {
                poolManager.sync(inCur);
                IERC20(inCur).safeTransfer(address(poolManager), owe);
                poolManager.settle();
            }
        }
        if (out > 0) {
            poolManager.take(outCur, address(this), out);
            if (outCur == address(0)) weth.deposit{value: out}();
        }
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
