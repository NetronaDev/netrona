// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {MarketParams} from "../interfaces/External.sol";

/// Morpho Blue functions the Position Guard reads and calls. Anyone may repay or add collateral on behalf of any
/// account, so the guard needs no authorization on Morpho itself, only the owner's token allowance.
interface IMorphoGuardView {
    function position(bytes32 id, address user) external view returns (uint256 supplyShares, uint128 borrowShares, uint128 collateral);
    function market(bytes32 id)
        external
        view
        returns (
            uint128 totalSupplyAssets,
            uint128 totalSupplyShares,
            uint128 totalBorrowAssets,
            uint128 totalBorrowShares,
            uint128 lastUpdate,
            uint128 fee
        );
    function idToMarketParams(bytes32 id) external view returns (MarketParams memory);
    function accrueInterest(MarketParams memory marketParams) external;
    function repay(MarketParams memory marketParams, uint256 assets, uint256 shares, address onBehalf, bytes memory data)
        external
        returns (uint256 assetsRepaid, uint256 sharesRepaid);
    function supplyCollateral(MarketParams memory marketParams, uint256 assets, address onBehalf, bytes memory data) external;
}

/// Morpho oracle: price of one collateral unit in loan units, scaled by 1e36.
interface IMorphoOracle {
    function price() external view returns (uint256);
}

/// Chainlink-style feed, used as an optional freshness check next to the Morpho oracle.
interface IFreshnessFeed {
    function latestRoundData() external view returns (uint80 roundId, int256 answer, uint256 startedAt, uint256 updatedAt, uint80 answeredInRound);
}

/// NetronaRegistry's workflow entry (marketplace).
interface INetronaRegistryView {
    function workflows(uint256 id) external view returns (address author, uint64 publishedAt, bool withdrawn, bytes32 specHash);
}

/// Netrona's on-chain curated vault list.
interface ICuratedList {
    function isCurated(address vault) external view returns (bool);
}
