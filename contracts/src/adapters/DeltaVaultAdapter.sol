// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {AdapterBase} from "./AdapterBase.sol";
import {ISwapRouter02} from "../interfaces/External.sol";

/// Delta (deltaliquidity.app) stake vaults on Robinhood Chain, read from bytecode, logs and simulation on 2026-12-20
/// (no verified source exists; docs/DECISIONS.md, Made, "Delta stakes"). Only the functions this adapter calls.
interface IDeltaVaultFactory {
    function vaultOf(address pool) external view returns (address);
}

interface IDeltaVault {
    function pool() external view returns (address);
    function poolFee() external view returns (uint24);
    function token0() external view returns (address);
    function token1() external view returns (address);
    function farm() external view returns (address);
    /// Pulls BOTH desired amounts in full; the part that does not fit the pool ratio stays in the vault.
    function deposit(uint256 amount0Desired, uint256 amount1Desired, uint256 amount0Min, uint256 amount1Min, address to)
        external
        returns (uint256 shares);
    function withdraw(uint256 shares, uint256 amount0Min, uint256 amount1Min, address to)
        external
        returns (uint256 amount0, uint256 amount1);
}

interface IDeltaFarm {
    function stakeFor(address account, uint256 amount) external;
}

interface IUniswapV3PoolSlot0 {
    function slot0() external view returns (uint160, int24, uint16, uint16, uint16, uint8, bool);
}

/// @title DeltaVaultAdapter
/// @notice Single-token entry into and exit from a Delta stake vault (one full-range Uniswap V3 position per vault).
/// Deposit (terminal, tokenOut = address(0)): tokenIn is one of the vault's two tokens. The adapter swaps the share
/// `swapWad` of it into the other token through the vault's own pool on the official SwapRouter02, sends the two
/// tokens to the vault in the pool's current ratio (computed here, so the vault keeps at most a few wei), and stakes
/// the new shares in the vault's farm for `onBehalf`; unstaked shares earn nothing. Leftover input goes back to the
/// router (refunded to the payer), leftover of the other token goes to `onBehalf`, because the router does not track it.
/// data = abi.encode(address vault, uint256 swapWad, uint256 minShares), swapWad in 1e18 units of amountIn.
/// Withdraw: tokenIn is the vault's share token, tokenOut one of its two tokens; data = abi.encode(vault, 0, 0).
/// The vault pays both tokens; the other one is swapped into tokenOut through the same pool. The router enforces minOut.
/// Only vaults the official factory lists for their pool are accepted.
contract DeltaVaultAdapter is AdapterBase {
    using SafeERC20 for IERC20;

    uint256 internal constant WAD = 1e18;
    uint256 internal constant Q96 = 0x1000000000000000000000000;

    IDeltaVaultFactory public immutable factory;
    ISwapRouter02 public immutable swapRouter;

    error NotDeltaVault();
    error NotVaultToken();
    error BadSwapShare();
    error TooFewShares(uint256 shares, uint256 minShares);

    constructor(address router_, IDeltaVaultFactory factory_, ISwapRouter02 swapRouter_) AdapterBase(router_) {
        factory = factory_;
        swapRouter = swapRouter_;
    }

    function protocolId() external pure returns (string memory) {
        return "delta";
    }

    function version() external pure returns (uint16) {
        return 1;
    }

    function execute(address tokenIn, address tokenOut, uint256 amountIn, bytes calldata data, address onBehalf)
        external
        onlyRouter
        returns (uint256 amountOut)
    {
        (address vault, uint256 swapWad, uint256 minShares) = abi.decode(data, (address, uint256, uint256));
        if (tokenOut == address(0)) {
            amountOut = _depositAndStake(_vault(vault), tokenIn, amountIn, swapWad, minShares, onBehalf);
        } else {
            if (vault != tokenIn) revert NotDeltaVault();
            amountOut = _withdraw(_vault(vault), tokenOut, amountIn);
        }
    }

    function _vault(address vault) internal view returns (IDeltaVault v) {
        if (vault == address(0) || vault.code.length == 0) revert NotDeltaVault();
        v = IDeltaVault(vault);
        (bool ok, bytes memory ret) = vault.staticcall(abi.encodeCall(IDeltaVault.pool, ()));
        if (!ok || ret.length != 32) revert NotDeltaVault();
        if (factory.vaultOf(abi.decode(ret, (address))) != vault) revert NotDeltaVault();
    }

    function _depositAndStake(
        IDeltaVault v,
        address tokenIn,
        uint256 amountIn,
        uint256 swapWad,
        uint256 minShares,
        address onBehalf
    ) internal returns (uint256 shares) {
        if (swapWad > WAD) revert BadSwapShare();
        address t0 = v.token0();
        address t1 = v.token1();
        if (tokenIn != t0 && tokenIn != t1) revert NotVaultToken();
        address other = tokenIn == t0 ? t1 : t0;

        uint256 swapIn = (amountIn * swapWad) / WAD;
        if (swapIn > 0) _swap(tokenIn, other, v.poolFee(), swapIn);

        // the swap moved the price: read it now, then size both sides to the full-range ratio amount1 = amount0 * P
        (uint160 sqrtP,,,,,,) = IUniswapV3PoolSlot0(v.pool()).slot0();
        uint256 bal0 = IERC20(t0).balanceOf(address(this));
        uint256 bal1 = IERC20(t1).balanceOf(address(this));
        uint256 need1 = Math.mulDiv(Math.mulDiv(bal0, sqrtP, Q96), sqrtP, Q96);
        uint256 a0;
        uint256 a1;
        if (need1 <= bal1) {
            (a0, a1) = (bal0, need1);
        } else {
            (a0, a1) = (Math.mulDiv(Math.mulDiv(bal1, Q96, sqrtP), Q96, sqrtP), bal1);
            if (a0 > bal0) a0 = bal0;
        }

        _approveExact(t0, address(v), a0);
        _approveExact(t1, address(v), a1);
        shares = v.deposit(a0, a1, 0, 0, address(this));
        _clearApproval(t0, address(v));
        _clearApproval(t1, address(v));
        if (shares < minShares || shares == 0) revert TooFewShares(shares, minShares);

        address farm = v.farm();
        _approveExact(address(v), farm, shares);
        IDeltaFarm(farm).stakeFor(onBehalf, shares);
        _clearApproval(address(v), farm);

        _sweep(tokenIn); // unspent input: the router refunds it to the payer
        uint256 rest = IERC20(other).balanceOf(address(this));
        if (rest > 0) IERC20(other).safeTransfer(onBehalf, rest);
    }

    function _withdraw(IDeltaVault v, address tokenOut, uint256 shares) internal returns (uint256 amountOut) {
        address t0 = v.token0();
        address t1 = v.token1();
        if (tokenOut != t0 && tokenOut != t1) revert NotVaultToken();
        address other = tokenOut == t0 ? t1 : t0;
        v.withdraw(shares, 0, 0, address(this));
        uint256 otherBal = IERC20(other).balanceOf(address(this));
        if (otherBal > 0) _swap(other, tokenOut, v.poolFee(), otherBal);
        amountOut = IERC20(tokenOut).balanceOf(address(this));
        _sweep(tokenOut);
        _sweep(address(v));
    }

    function _swap(address tokenIn, address tokenOut, uint24 fee, uint256 amountIn) internal {
        _approveExact(tokenIn, address(swapRouter), amountIn);
        swapRouter.exactInputSingle(
            ISwapRouter02.ExactInputSingleParams({
                tokenIn: tokenIn,
                tokenOut: tokenOut,
                fee: fee,
                recipient: address(this),
                amountIn: amountIn,
                amountOutMinimum: 0, // the deposit checks minShares, the router checks every step's minimum
                sqrtPriceLimitX96: 0
            })
        );
        _clearApproval(tokenIn, address(swapRouter));
    }
}
