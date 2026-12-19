// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {Pausable} from "@openzeppelin/contracts/utils/Pausable.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {Ownable, Ownable2Step} from "@openzeppelin/contracts/access/Ownable2Step.sol";
import {MarketParams} from "../interfaces/External.sol";
import {IMorphoGuardView, IMorphoOracle, IFreshnessFeed} from "./IFeatureExternal.sol";

/// @title NetronaPositionGuard
/// @notice Protects a Morpho Blue borrow position from liquidation, inside limits the owner signs. Part of the
/// Netrona automation layer, next to NetronaAutomation, with the same principles:
///  - A guard names one market, a trigger LTV, a target LTV and one action: add collateral or repay debt.
///  - The contract computes the amount itself from Morpho's own state and oracle: the smallest amount that brings the
///    position back to the target LTV, capped by the owner's per-run limit and total budget. A caller passes only
///    the guard id, so a keeper can never choose the amount.
///  - Funds come from the owner's own allowance to this contract and go straight into the owner's Morpho position.
///    Nothing is kept here between transactions.
///  - Optional freshness feed: when set, a run is refused while the feed is older than the owner's limit.
/// Anyone may trigger a guard that is due, because a run can only do what the owner signed. The owner cancels a guard
/// at any time, also while the contract is paused.
contract NetronaPositionGuard is Ownable2Step, Pausable, ReentrancyGuard {
    using SafeERC20 for IERC20;

    enum Action {
        AddCollateral,
        Repay
    }

    struct Guard {
        address owner;
        Action action;
        uint16 triggerLtvBps; // run when LTV >= trigger (LTV = debt / collateral value, in basis points)
        uint16 targetLtvBps; // bring LTV back down to this
        uint32 cooldown; // seconds between runs
        uint64 expiry;
        uint64 lastRun;
        bool active;
        address feed; // optional freshness feed (address(0) = Morpho oracle only)
        uint32 maxFeedAge; // seconds
        bytes32 marketId;
        uint256 maxPerRun; // token units (collateral token for AddCollateral, loan token for Repay)
        uint256 budget; // total the guard may ever spend
        uint256 spent;
    }

    struct GuardParams {
        bytes32 marketId;
        Action action;
        uint16 triggerLtvBps;
        uint16 targetLtvBps;
        uint32 cooldown;
        uint64 expiry;
        address feed;
        uint32 maxFeedAge;
        uint256 maxPerRun;
        uint256 budget;
    }

    uint256 internal constant ORACLE_PRICE_SCALE = 1e36;
    uint256 internal constant VIRTUAL_SHARES = 1e6;
    uint256 internal constant VIRTUAL_ASSETS = 1;
    uint32 public constant MIN_COOLDOWN = 60;
    /// the target must sit at least this far under the trigger, so one run settles the position
    uint16 public constant MIN_GAP_BPS = 100;

    IMorphoGuardView public immutable morpho;
    uint256 public guardCount;
    mapping(uint256 => Guard) public guards;

    event GuardCreated(uint256 indexed id, address indexed owner, bytes32 indexed marketId, GuardParams params);
    event GuardRun(uint256 indexed id, address indexed caller, uint256 ltvBeforeBps, uint256 ltvAfterBps, uint256 amount);
    event GuardCancelled(uint256 indexed id, address indexed owner);

    error BadParams();
    error UnknownMarket();
    error UnknownGuard();
    error NotOwner();
    error Inactive();
    error Expired();
    error Cooldown(uint256 readyAt);
    error StaleOracle(uint256 updatedAt);
    error BadOracle();
    error PositionClosed();
    error NotTriggered(uint256 ltvBps);
    error BudgetUsed();
    error TransferAmountMismatch();

    constructor(address owner_, IMorphoGuardView morpho_) Ownable(owner_) {
        morpho = morpho_;
    }

    function pause() external onlyOwner {
        _pause();
    }

    function unpause() external onlyOwner {
        _unpause();
    }

    /// @notice Create a guard. Approve this contract for exactly `budget` of the token the action spends.
    function createGuard(GuardParams calldata p) external whenNotPaused returns (uint256 id) {
        MarketParams memory mp = morpho.idToMarketParams(p.marketId);
        if (mp.loanToken == address(0) || mp.collateralToken == address(0) || mp.oracle == address(0)) revert UnknownMarket();
        uint256 lltvBps = mp.lltv / 1e14;
        if (p.triggerLtvBps == 0 || p.triggerLtvBps >= lltvBps) revert BadParams();
        if (p.targetLtvBps == 0 || uint256(p.targetLtvBps) + MIN_GAP_BPS > p.triggerLtvBps) revert BadParams();
        if (p.cooldown < MIN_COOLDOWN) revert BadParams();
        if (p.expiry <= block.timestamp) revert BadParams();
        if (p.maxPerRun == 0 || p.budget == 0 || p.maxPerRun > p.budget) revert BadParams();
        if (p.feed != address(0) && p.maxFeedAge == 0) revert BadParams();

        id = ++guardCount;
        guards[id] = Guard({
            owner: msg.sender,
            action: p.action,
            triggerLtvBps: p.triggerLtvBps,
            targetLtvBps: p.targetLtvBps,
            cooldown: p.cooldown,
            expiry: p.expiry,
            lastRun: 0,
            active: true,
            feed: p.feed,
            maxFeedAge: p.maxFeedAge,
            marketId: p.marketId,
            maxPerRun: p.maxPerRun,
            budget: p.budget,
            spent: 0
        });
        emit GuardCreated(id, msg.sender, p.marketId, p);
    }

    function cancelGuard(uint256 id) external {
        Guard storage g = guards[id];
        if (g.owner == address(0)) revert UnknownGuard();
        if (g.owner != msg.sender) revert NotOwner();
        if (!g.active) revert Inactive();
        g.active = false;
        emit GuardCancelled(id, msg.sender);
    }

    /// @notice Current LTV of the guarded position in basis points (rounded up), with interest accrued up to the last
    /// Morpho update. type(uint256).max when the collateral is worth nothing; 0 when there is no debt.
    function ltvBps(uint256 id) public view returns (uint256) {
        Guard storage g = guards[id];
        if (g.owner == address(0)) revert UnknownGuard();
        MarketParams memory mp = morpho.idToMarketParams(g.marketId);
        (uint256 debt, uint256 colValue,,) = _state(g.marketId, mp, g.owner);
        return _ltv(debt, colValue);
    }

    /// @notice Amount the next run would move, or 0 when the guard would not run now.
    function preview(uint256 id) external view returns (uint256 amount, uint256 ltvNowBps) {
        Guard storage g = guards[id];
        if (g.owner == address(0) || !g.active || block.timestamp > g.expiry) return (0, 0);
        MarketParams memory mp = morpho.idToMarketParams(g.marketId);
        (uint256 debt, uint256 colValue, uint256 price,) = _state(g.marketId, mp, g.owner);
        ltvNowBps = _ltv(debt, colValue);
        if (debt == 0 || ltvNowBps < g.triggerLtvBps) return (0, ltvNowBps);
        amount = _amount(g, debt, colValue, price);
    }

    /// @notice Run a triggered guard. The amount is computed here; the caller only names the guard.
    function run(uint256 id) external nonReentrant whenNotPaused returns (uint256 amount) {
        Guard storage g = guards[id];
        if (g.owner == address(0)) revert UnknownGuard();
        if (!g.active) revert Inactive();
        if (block.timestamp > g.expiry) revert Expired();
        if (g.lastRun != 0 && block.timestamp < uint256(g.lastRun) + g.cooldown) revert Cooldown(uint256(g.lastRun) + g.cooldown);
        if (g.feed != address(0)) {
            (, int256 answer,, uint256 updatedAt,) = IFreshnessFeed(g.feed).latestRoundData();
            if (answer <= 0) revert BadOracle();
            if (updatedAt + g.maxFeedAge < block.timestamp || updatedAt > block.timestamp) revert StaleOracle(updatedAt);
        }

        MarketParams memory mp = morpho.idToMarketParams(g.marketId);
        morpho.accrueInterest(mp);
        (uint256 debt, uint256 colValue, uint256 price, uint256 collateral) = _state(g.marketId, mp, g.owner);
        if (debt == 0 || collateral == 0) revert PositionClosed();
        uint256 before = _ltv(debt, colValue);
        if (before < g.triggerLtvBps) revert NotTriggered(before);

        amount = _amount(g, debt, colValue, price);
        if (amount == 0) revert BudgetUsed();

        // Effects first.
        g.spent += amount;
        g.lastRun = uint64(block.timestamp);
        if (g.spent == g.budget) g.active = false;

        address token = g.action == Action.Repay ? mp.loanToken : mp.collateralToken;
        IERC20 t = IERC20(token);
        uint256 b0 = t.balanceOf(address(this));
        t.safeTransferFrom(g.owner, address(this), amount);
        if (t.balanceOf(address(this)) - b0 != amount) revert TransferAmountMismatch();
        t.forceApprove(address(morpho), amount);
        if (g.action == Action.Repay) {
            morpho.repay(mp, amount, 0, g.owner, "");
        } else {
            morpho.supplyCollateral(mp, amount, g.owner, "");
        }
        t.forceApprove(address(morpho), 0);
        // Morpho pulls exactly `amount`; anything else would be a bug, so refuse to leave funds here.
        if (t.balanceOf(address(this)) != b0) revert TransferAmountMismatch();

        (uint256 debt2, uint256 colValue2,,) = _state(g.marketId, mp, g.owner);
        emit GuardRun(id, msg.sender, before, _ltv(debt2, colValue2), amount);
    }

    // ------------------------------------------------------------------ internals

    function _state(bytes32 marketId, MarketParams memory mp, address user)
        internal
        view
        returns (uint256 debt, uint256 colValue, uint256 price, uint256 collateral)
    {
        (, uint128 borrowShares, uint128 col) = morpho.position(marketId, user);
        (,, uint128 totalBorrowAssets, uint128 totalBorrowShares,,) = morpho.market(marketId);
        debt = Math.mulDiv(borrowShares, uint256(totalBorrowAssets) + VIRTUAL_ASSETS, uint256(totalBorrowShares) + VIRTUAL_SHARES, Math.Rounding.Ceil);
        price = IMorphoOracle(mp.oracle).price();
        if (price == 0) revert BadOracle();
        collateral = col;
        colValue = Math.mulDiv(col, price, ORACLE_PRICE_SCALE);
    }

    function _ltv(uint256 debt, uint256 colValue) internal pure returns (uint256) {
        if (debt == 0) return 0;
        if (colValue == 0) return type(uint256).max;
        return Math.mulDiv(debt, 10_000, colValue, Math.Rounding.Ceil);
    }

    /// Smallest amount that brings the LTV to the target, capped by the per-run limit and what is left of the budget.
    function _amount(Guard storage g, uint256 debt, uint256 colValue, uint256 price) internal view returns (uint256 need) {
        if (g.action == Action.Repay) {
            uint256 targetDebt = Math.mulDiv(colValue, g.targetLtvBps, 10_000);
            need = debt > targetDebt ? debt - targetDebt : 0;
        } else {
            uint256 targetValue = Math.mulDiv(debt, 10_000, g.targetLtvBps, Math.Rounding.Ceil);
            uint256 addValue = targetValue > colValue ? targetValue - colValue : 0;
            need = Math.mulDiv(addValue, ORACLE_PRICE_SCALE, price, Math.Rounding.Ceil);
        }
        uint256 left = g.budget - g.spent;
        if (need > g.maxPerRun) need = g.maxPerRun;
        if (need > left) need = left;
    }
}
