// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {INetronaAdapter} from "../interfaces/INetronaAdapter.sol";

/// @notice Shared guard rails: only the router may call, approvals are exact and reset to zero after use,
/// and any balance left on the adapter is swept back to the router so nothing stays here.
abstract contract AdapterBase is INetronaAdapter {
    using SafeERC20 for IERC20;

    address public immutable router;

    error OnlyRouter();
    error Unsupported();

    constructor(address router_) {
        router = router_;
    }

    modifier onlyRouter() {
        if (msg.sender != router) revert OnlyRouter();
        _;
    }

    function _approveExact(address token, address spender, uint256 amount) internal {
        IERC20(token).forceApprove(spender, amount);
    }

    function _clearApproval(address token, address spender) internal {
        IERC20(token).forceApprove(spender, 0);
    }

    /// Return unspent input and any output still on the adapter to the router.
    function _sweep(address token) internal {
        if (token == address(0)) return;
        uint256 bal = IERC20(token).balanceOf(address(this));
        if (bal > 0) IERC20(token).safeTransfer(router, bal);
    }
}
