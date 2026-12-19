// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {NetronaStrategyVault} from "./NetronaStrategyVault.sol";
import {ICuratedList, INetronaRegistryView} from "./IFeatureExternal.sol";

/// @title NetronaStrategyFactory
/// @notice Turns a workflow published on the marketplace (NetronaRegistry) into a Strategy Vault anyone can follow.
/// Only the workflow's author can create its vault, every target must be on Netrona's curated list at creation, and
/// the creator fee is capped by NetronaStrategyVault.MAX_FEE_BPS. The factory has no admin and holds nothing.
contract NetronaStrategyFactory {
    INetronaRegistryView public immutable registry;
    ICuratedList public immutable curated;

    address[] public vaults;
    mapping(uint256 => address) public vaultOfWorkflow;

    event StrategyCreated(address indexed vault, uint256 indexed workflowId, address indexed creator, address asset, address[] targets, uint16[] weights, uint16 feeBps);

    error NotAuthor();
    error WorkflowWithdrawn();
    error AlreadyCreated(address vault);
    error NotCurated(address vault);

    constructor(INetronaRegistryView registry_, ICuratedList curated_) {
        registry = registry_;
        curated = curated_;
    }

    function create(uint256 workflowId, IERC20 asset, address[] calldata targets, uint16[] calldata weights, uint16 feeBps, string calldata name, string calldata symbol)
        external
        returns (address vault)
    {
        (address author,, bool withdrawn,) = registry.workflows(workflowId);
        if (author == address(0) || author != msg.sender) revert NotAuthor();
        if (withdrawn) revert WorkflowWithdrawn();
        if (vaultOfWorkflow[workflowId] != address(0)) revert AlreadyCreated(vaultOfWorkflow[workflowId]);
        for (uint256 i; i < targets.length; ++i) {
            if (!curated.isCurated(targets[i])) revert NotCurated(targets[i]);
        }
        vault = address(new NetronaStrategyVault(asset, name, symbol, msg.sender, workflowId, targets, weights, feeBps));
        vaults.push(vault);
        vaultOfWorkflow[workflowId] = vault;
        emit StrategyCreated(vault, workflowId, msg.sender, address(asset), targets, weights, feeBps);
    }

    function vaultCount() external view returns (uint256) {
        return vaults.length;
    }

    /// @notice True when `vault` was made by this factory (followers can check a vault before depositing).
    function isStrategy(address vault) external view returns (bool) {
        if (vault.code.length == 0) return false;
        try NetronaStrategyVault(vault).workflowId() returns (uint256 id) {
            return vaultOfWorkflow[id] == vault;
        } catch {
            return false;
        }
    }
}
