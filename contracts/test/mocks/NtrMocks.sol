// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";

/// NTR as it is on chain for our purposes: fixed supply, holders can burn their own balance.
contract MockNtr is ERC20 {
    constructor() ERC20("Netrona", "NTR") {
        _mint(msg.sender, 1_000_000_000e18);
    }

    function burn(uint256 amount) external {
        _burn(msg.sender, amount);
    }

    /// lets MockSwapRouter02 pay out; not on the real token
    function mint(address to, uint256 amount) external {
        _mint(to, amount);
    }
}

/// Takes 1% on every transfer.
contract FeeNtr is ERC20 {
    constructor() ERC20("Fee NTR", "FNTR") {
        _mint(msg.sender, 1_000_000e18);
    }

    function _update(address from, address to, uint256 value) internal override {
        if (from != address(0) && to != address(0)) {
            super._update(from, address(0xdead), value / 100);
            super._update(from, to, value - value / 100);
        } else {
            super._update(from, to, value);
        }
    }
}
