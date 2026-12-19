// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {IERC4626} from "@openzeppelin/contracts/interfaces/IERC4626.sol";
import {AdapterBase} from "./AdapterBase.sol";

/// @title ERC4626Adapter
/// @notice One adapter for every standard ERC-4626 vault (Morpho Vaults V1/V2 and others).
/// Deposit: tokenIn = vault.asset(), tokenOut = vault. Redeem: tokenIn = vault, tokenOut = vault.asset().
/// data is empty; the direction follows from the tokens. Vault access rules (gates, caps) apply unchanged:
/// a vault that refuses the deposit makes the whole plan revert.
contract ERC4626Adapter is AdapterBase {
    constructor(address router_) AdapterBase(router_) {}

    function protocolId() external pure returns (string memory) {
        return "erc4626";
    }

    function version() external pure returns (uint16) {
        return 1;
    }

    function execute(address tokenIn, address tokenOut, uint256 amountIn, bytes calldata, address)
        external
        onlyRouter
        returns (uint256 amountOut)
    {
        if (tokenOut == address(0) || tokenIn == tokenOut) revert Unsupported();
        if (_isVaultOf(tokenOut, tokenIn)) {
            _approveExact(tokenIn, tokenOut, amountIn);
            amountOut = IERC4626(tokenOut).deposit(amountIn, router);
            _clearApproval(tokenIn, tokenOut);
        } else if (_isVaultOf(tokenIn, tokenOut)) {
            amountOut = IERC4626(tokenIn).redeem(amountIn, router, address(this));
        } else {
            revert Unsupported();
        }
        _sweep(tokenIn);
    }

    function _isVaultOf(address vault, address asset) private view returns (bool) {
        (bool ok, bytes memory ret) = vault.staticcall(abi.encodeCall(IERC4626.asset, ()));
        return ok && ret.length == 32 && abi.decode(ret, (address)) == asset;
    }
}
