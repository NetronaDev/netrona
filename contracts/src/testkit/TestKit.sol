// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {ERC4626} from "@openzeppelin/contracts/token/ERC20/extensions/ERC4626.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";

/// Test kit for Robinhood Chain Testnet (46630), where none of the mainnet protocols are deployed.
/// Never deployed on mainnet: DeployTestnet.s.sol refuses any chain other than 46630.

/// Test dollar with 6 decimals and an open faucet, so anyone testing can get a balance.
contract TestDollar is ERC20 {
    uint256 public constant FAUCET_AMOUNT = 1_000e6;

    constructor() ERC20("Netrona Test Dollar", "USDG") {}

    function decimals() public pure override returns (uint8) {
        return 6;
    }

    /// Mints FAUCET_AMOUNT to the caller.
    function faucet() external {
        _mint(msg.sender, FAUCET_AMOUNT);
    }
}

/// Plain ERC-4626 vault over the test dollar (no strategy, shares track deposits 1:1 plus any donation).
contract TestVault is ERC4626 {
    constructor(IERC20 asset_) ERC20("Netrona Test Vault", "ntvUSDG") ERC4626(asset_) {}

    /// Virtual shares offset so a first-depositor donation cannot steal from the next depositor.
    function _decimalsOffset() internal pure override returns (uint8) {
        return 12;
    }
}
