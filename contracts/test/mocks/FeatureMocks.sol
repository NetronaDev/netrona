// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {ERC4626} from "@openzeppelin/contracts/token/ERC20/extensions/ERC4626.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {MarketParams} from "../../src/interfaces/External.sol";

/// Morpho Blue stand-in with the same share math (virtual shares 1e6, virtual assets 1) for borrow positions.
contract MockMorphoBlue {
    struct Market {
        uint128 totalBorrowAssets;
        uint128 totalBorrowShares;
    }

    struct Pos {
        uint128 borrowShares;
        uint128 collateral;
    }

    mapping(bytes32 => MarketParams) internal _params;
    mapping(bytes32 => Market) public markets;
    mapping(bytes32 => mapping(address => Pos)) public positions;
    mapping(bytes32 => uint256) public pendingInterest;

    function createMarket(MarketParams memory mp) external returns (bytes32 id) {
        id = keccak256(abi.encode(mp));
        _params[id] = mp;
    }

    function idToMarketParams(bytes32 id) external view returns (MarketParams memory) {
        return _params[id];
    }

    /// test helper: give `user` a borrow of `debt` loan assets against `collateral`
    function setPosition(bytes32 id, address user, uint256 debt, uint256 collateral) external {
        Market storage m = markets[id];
        uint256 shares = Math.mulDiv(debt, uint256(m.totalBorrowShares) + 1e6, uint256(m.totalBorrowAssets) + 1);
        m.totalBorrowAssets += uint128(debt);
        m.totalBorrowShares += uint128(shares);
        positions[id][user] = Pos(uint128(shares), uint128(collateral));
    }

    function setPendingInterest(bytes32 id, uint256 amount) external {
        pendingInterest[id] = amount;
    }

    function position(bytes32 id, address user) external view returns (uint256, uint128, uint128) {
        Pos memory p = positions[id][user];
        return (0, p.borrowShares, p.collateral);
    }

    function market(bytes32 id) external view returns (uint128, uint128, uint128, uint128, uint128, uint128) {
        Market memory m = markets[id];
        return (0, 0, m.totalBorrowAssets, m.totalBorrowShares, uint128(block.timestamp), 0);
    }

    function accrueInterest(MarketParams memory mp) external {
        bytes32 id = keccak256(abi.encode(mp));
        markets[id].totalBorrowAssets += uint128(pendingInterest[id]);
        pendingInterest[id] = 0;
    }

    function repay(MarketParams memory mp, uint256 assets, uint256, address onBehalf, bytes memory) external returns (uint256, uint256) {
        bytes32 id = keccak256(abi.encode(mp));
        Market storage m = markets[id];
        uint256 shares = Math.mulDiv(assets, uint256(m.totalBorrowShares) + 1e6, uint256(m.totalBorrowAssets) + 1);
        Pos storage p = positions[id][onBehalf];
        require(shares <= p.borrowShares, "repay too much");
        IERC20(mp.loanToken).transferFrom(msg.sender, address(this), assets);
        p.borrowShares -= uint128(shares);
        m.totalBorrowShares -= uint128(shares);
        m.totalBorrowAssets -= uint128(assets);
        return (assets, shares);
    }

    function supplyCollateral(MarketParams memory mp, uint256 assets, address onBehalf, bytes memory) external {
        bytes32 id = keccak256(abi.encode(mp));
        IERC20(mp.collateralToken).transferFrom(msg.sender, address(this), assets);
        positions[id][onBehalf].collateral += uint128(assets);
    }
}

contract MockOracle {
    uint256 public price;

    constructor(uint256 p) {
        price = p;
    }

    function setPrice(uint256 p) external {
        price = p;
    }
}

contract MockFeed {
    int256 public answer = 1e8;
    uint256 public updatedAt;

    function set(int256 a, uint256 t) external {
        answer = a;
        updatedAt = t;
    }

    function latestRoundData() external view returns (uint80, int256, uint256, uint256, uint80) {
        return (1, answer, updatedAt, updatedAt, 1);
    }
}

/// ERC-4626 vault that keeps a deposit fee: its shares redeem for less than was put in.
contract FeeVault is ERC4626 {
    constructor(IERC20 asset_) ERC20("Fee Vault", "fVLT") ERC4626(asset_) {}

    function previewDeposit(uint256 assets) public view override returns (uint256) {
        return super.previewDeposit((assets * 98) / 100);
    }
}

/// ERC-4626 vault with a deposit cap, to show capped targets leave the rest idle.
contract CappedVault is ERC4626 {
    uint256 public cap;

    constructor(IERC20 asset_, uint256 cap_) ERC20("Capped Vault", "cVLT") ERC4626(asset_) {
        cap = cap_;
    }

    function maxDeposit(address) public view override returns (uint256) {
        uint256 t = totalAssets();
        return t >= cap ? 0 : cap - t;
    }
}

/// Vault that reports 0 from maxDeposit, maxMint, maxWithdraw and maxRedeem yet serves every call, like Morpho Vault V2.
contract ZeroMaxVault is ERC4626 {
    constructor(IERC20 asset_) ERC20("Zero Max Vault", "zVLT") ERC4626(asset_) {}

    function maxDeposit(address) public pure override returns (uint256) {
        return 0;
    }

    function maxMint(address) public pure override returns (uint256) {
        return 0;
    }

    function maxWithdraw(address) public pure override returns (uint256) {
        return 0;
    }

    function maxRedeem(address) public pure override returns (uint256) {
        return 0;
    }

    function deposit(uint256 assets, address receiver) public override returns (uint256 shares) {
        shares = previewDeposit(assets);
        _deposit(_msgSender(), receiver, assets, shares);
    }

    function withdraw(uint256 assets, address receiver, address owner) public override returns (uint256 shares) {
        shares = previewWithdraw(assets);
        _withdraw(_msgSender(), receiver, owner, assets, shares);
    }

    function redeem(uint256 shares, address receiver, address owner) public override returns (uint256 assets) {
        assets = previewRedeem(shares);
        _withdraw(_msgSender(), receiver, owner, assets, shares);
    }
}

/// Vault that refuses every deposit and withdrawal (a gated or paused target).
contract RefusingVault is ERC4626 {
    constructor(IERC20 asset_) ERC20("Refusing Vault", "rVLT") ERC4626(asset_) {}

    function deposit(uint256, address) public pure override returns (uint256) {
        revert("closed");
    }
}
