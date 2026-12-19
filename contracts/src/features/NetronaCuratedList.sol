// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Ownable, Ownable2Step} from "@openzeppelin/contracts/access/Ownable2Step.sol";

/// @title NetronaCuratedList
/// @notice On-chain copy of Netrona's curated vault list (sdk/data/curated-vaults.<chain>.json). The Yield Rotator only
/// moves funds into vaults on this list, and a Strategy Vault can only allocate to vaults that were on it when the
/// strategy was created. Removing a vault never traps funds: the rotator can always move out of a delisted vault.
contract NetronaCuratedList is Ownable2Step {
    mapping(address => bool) public isCurated;

    event CuratedSet(address indexed vault, bool curated);

    error ZeroAddress();

    constructor(address owner_, address[] memory initial) Ownable(owner_) {
        for (uint256 i; i < initial.length; ++i) {
            if (initial[i] == address(0)) revert ZeroAddress();
            isCurated[initial[i]] = true;
            emit CuratedSet(initial[i], true);
        }
    }

    function setCurated(address vault, bool curated) external onlyOwner {
        if (vault == address(0)) revert ZeroAddress();
        isCurated[vault] = curated;
        emit CuratedSet(vault, curated);
    }
}
