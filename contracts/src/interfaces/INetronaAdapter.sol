// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

/// @title INetronaAdapter
/// @notice One adapter translates one protocol's interface into Netrona's step shape.
/// The router transfers exactly `amountIn` of `tokenIn` to the adapter, then calls `execute` in the same transaction.
/// The adapter must send every output token and any unspent input back to the router (msg.sender).
/// When `tokenOut` is address(0) the step is terminal: the protocol credits a position to `onBehalf` directly
/// (for example a Morpho Blue supply) and nothing returns to the router.
interface INetronaAdapter {
    /// @return amountOut informational; the router measures its own balance change and never trusts this value.
    function execute(address tokenIn, address tokenOut, uint256 amountIn, bytes calldata data, address onBehalf)
        external
        returns (uint256 amountOut);

    /// @notice Stable protocol identifier, e.g. "uniswap-v3". Matches the SDK adapter id.
    function protocolId() external pure returns (string memory);

    /// @notice Adapter version, bumped on any behaviour change.
    function version() external pure returns (uint16);
}
