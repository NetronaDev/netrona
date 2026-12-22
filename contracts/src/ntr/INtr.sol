// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {NetronaRouter} from "../NetronaRouter.sol";

/// @notice The NTR token: an ERC-20 whose holders can burn their own balance.
interface INtr is IERC20 {
    function burn(uint256 amount) external;
}

/// @notice The part of NetronaRouter the fee burner calls.
interface IRouterExecute {
    function execute(NetronaRouter.Plan calldata p) external payable returns (uint256 finalOut);
}

/// @notice The part of NetronaRegistry the workflow payments read.
interface IWorkflowRegistry {
    function workflows(uint256 id) external view returns (address author, uint64 publishedAt, bool withdrawn, bytes32 specHash);
    function workflowCount() external view returns (uint256);
}
