// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IERC4626} from "@openzeppelin/contracts/interfaces/IERC4626.sol";
import {IERC20Metadata} from "@openzeppelin/contracts/token/ERC20/extensions/IERC20Metadata.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {Pausable} from "@openzeppelin/contracts/utils/Pausable.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {Ownable, Ownable2Step} from "@openzeppelin/contracts/access/Ownable2Step.sol";
import {ICuratedList} from "./IFeatureExternal.sol";

/// @title NetronaYieldRotator
/// @notice Moves an owner's vault position to the curated vault that pays more, inside limits the owner signs.
/// Part of the Netrona automation layer:
///  - Only vaults on NetronaCuratedList, all with the same asset as the rule. Moving out of a vault that left the list
///    is always allowed, so a delisting never traps funds.
///  - The yield of each vault is measured on chain from its own share price at two checkpoints at least
///    MIN_WINDOW apart (anyone can record a checkpoint). A move happens only when the target beats the current vault
///    by at least the owner's minimum gap, and both readings are fresh.
///  - The owner sets a gas price ceiling, a cooldown, an end date and the most value a move may lose to rounding and
///    vault fees. The amount moved is at most the share allowance the owner gave this contract.
///  - The new shares go straight to the owner. Nothing is kept here between transactions.
contract NetronaYieldRotator is Ownable2Step, Pausable, ReentrancyGuard {
    using SafeERC20 for IERC20;

    struct Rule {
        address owner;
        uint16 minGapBps; // yearly yield gap needed to move, in basis points
        uint16 maxLossBps; // most value a move may lose
        uint32 cooldown;
        uint64 expiry;
        address asset;
        uint64 lastRun;
        bool active;
        address current; // vault the owner's position is in
        uint256 maxGasPrice; // wei; a keeper paying more cannot run the rule
    }

    struct Checkpoint {
        uint64 t0;
        uint192 p0;
        uint64 t1;
        uint192 p1;
    }

    uint32 public constant MIN_WINDOW = 1 days;
    uint32 public constant MAX_READING_AGE = 3 days;
    uint32 public constant MIN_COOLDOWN = 1 hours;
    uint16 public constant MAX_LOSS_CAP_BPS = 100;
    uint256 internal constant YEAR = 365 days;

    ICuratedList public immutable curated;
    uint256 public ruleCount;
    mapping(uint256 => Rule) public rules;
    mapping(address => Checkpoint) public checkpoints;

    event RuleCreated(uint256 indexed id, address indexed owner, address indexed asset, address current, uint16 minGapBps, uint16 maxLossBps, uint32 cooldown, uint64 expiry, uint256 maxGasPrice);
    event RuleCancelled(uint256 indexed id, address indexed owner);
    event Rotated(uint256 indexed id, address indexed caller, address indexed from, address to, uint256 assets, uint256 sharesIn, uint256 sharesOut, int256 gapBps);
    event Checkpointed(address indexed vault, uint256 pricePerShare, uint64 at);

    error BadParams();
    error NotCurated(address vault);
    error UnknownRule();
    error NotOwner();
    error Inactive();
    error Expired();
    error Cooldown(uint256 readyAt);
    error GasTooHigh(uint256 gasPrice, uint256 maxGasPrice);
    error NoReading(address vault);
    error GapTooSmall(int256 gapBps, uint16 minGapBps);
    error NothingToMove();
    error LossTooHigh(uint256 assetsIn, uint256 valueOut);
    error LeftFunds();

    constructor(address owner_, ICuratedList curated_) Ownable(owner_) {
        curated = curated_;
    }

    function pause() external onlyOwner {
        _pause();
    }

    function unpause() external onlyOwner {
        _unpause();
    }

    // ------------------------------------------------------------------ yield readings

    /// @notice Record the vault's share price. Keeps the last two readings at least MIN_WINDOW apart.
    function checkpoint(address vault) public {
        if (!curated.isCurated(vault)) revert NotCurated(vault);
        uint256 p = _pricePerShare(vault);
        Checkpoint storage c = checkpoints[vault];
        uint64 nowT = uint64(block.timestamp);
        if (c.t1 == 0) {
            c.t1 = nowT;
            c.p1 = uint192(p);
        } else if (nowT >= c.t1 + MIN_WINDOW) {
            c.t0 = c.t1;
            c.p0 = c.p1;
            c.t1 = nowT;
            c.p1 = uint192(p);
        } else {
            return; // too soon after the last reading
        }
        emit Checkpointed(vault, p, nowT);
    }

    /// @notice Yearly yield of a vault in basis points from its two readings; reverts without a fresh pair.
    function yieldBps(address vault) public view returns (int256) {
        Checkpoint memory c = checkpoints[vault];
        if (c.t0 == 0 || c.p0 == 0 || block.timestamp > uint256(c.t1) + MAX_READING_AGE) revert NoReading(vault);
        int256 growth = (int256(uint256(c.p1)) - int256(uint256(c.p0))) * 10_000 * int256(YEAR);
        return growth / (int256(uint256(c.p0)) * int256(uint256(c.t1 - c.t0)));
    }

    // ------------------------------------------------------------------ rules

    /// @notice Create a rule for the position held in `current`. Approve this contract for the share amount it may move.
    function createRule(address current, uint16 minGapBps, uint16 maxLossBps, uint32 cooldown, uint64 expiry, uint256 maxGasPrice)
        external
        whenNotPaused
        returns (uint256 id)
    {
        if (!curated.isCurated(current)) revert NotCurated(current);
        if (minGapBps == 0 || maxLossBps > MAX_LOSS_CAP_BPS || cooldown < MIN_COOLDOWN || expiry <= block.timestamp || maxGasPrice == 0) {
            revert BadParams();
        }
        address asset = IERC4626(current).asset();
        id = ++ruleCount;
        rules[id] = Rule({
            owner: msg.sender,
            minGapBps: minGapBps,
            maxLossBps: maxLossBps,
            cooldown: cooldown,
            expiry: expiry,
            asset: asset,
            lastRun: 0,
            active: true,
            current: current,
            maxGasPrice: maxGasPrice
        });
        emit RuleCreated(id, msg.sender, asset, current, minGapBps, maxLossBps, cooldown, expiry, maxGasPrice);
    }

    function cancelRule(uint256 id) external {
        Rule storage r = rules[id];
        if (r.owner == address(0)) revert UnknownRule();
        if (r.owner != msg.sender) revert NotOwner();
        if (!r.active) revert Inactive();
        r.active = false;
        emit RuleCancelled(id, msg.sender);
    }

    /// @notice Yield gap `to` minus the rule's current vault, in basis points. A delisted current vault reads as
    /// type(int256).max, since leaving it is always allowed.
    function gapBps(uint256 id, address to) public view returns (int256) {
        Rule storage r = rules[id];
        if (!curated.isCurated(r.current)) return type(int256).max;
        return yieldBps(to) - yieldBps(r.current);
    }

    /// @notice Move the rule's position to `to` when every condition the owner signed holds.
    function rotate(uint256 id, address to) external nonReentrant whenNotPaused returns (uint256 sharesOut) {
        Rule storage r = rules[id];
        if (r.owner == address(0)) revert UnknownRule();
        if (!r.active) revert Inactive();
        if (block.timestamp > r.expiry) revert Expired();
        if (r.lastRun != 0 && block.timestamp < uint256(r.lastRun) + r.cooldown) revert Cooldown(uint256(r.lastRun) + r.cooldown);
        if (tx.gasprice > r.maxGasPrice) revert GasTooHigh(tx.gasprice, r.maxGasPrice);
        if (!curated.isCurated(to)) revert NotCurated(to);
        address from = r.current;
        if (to == from || IERC4626(to).asset() != r.asset) revert BadParams();
        int256 gap = gapBps(id, to);
        if (gap < int256(uint256(r.minGapBps))) revert GapTooSmall(gap, r.minGapBps);

        uint256 sharesIn = Math.min(IERC20(from).balanceOf(r.owner), IERC20(from).allowance(r.owner, address(this)));
        if (sharesIn == 0) revert NothingToMove();

        // Effects first.
        r.current = to;
        r.lastRun = uint64(block.timestamp);

        IERC20 asset = IERC20(r.asset);
        uint256 a0 = asset.balanceOf(address(this));
        uint256 s0 = IERC20(from).balanceOf(address(this));
        IERC20(from).safeTransferFrom(r.owner, address(this), sharesIn);
        uint256 assets = IERC4626(from).redeem(sharesIn, address(this), address(this));
        asset.forceApprove(to, assets);
        sharesOut = IERC4626(to).deposit(assets, r.owner);
        asset.forceApprove(to, 0);

        uint256 valueOut = IERC4626(to).previewRedeem(sharesOut);
        if (valueOut * 10_000 < assets * (10_000 - r.maxLossBps)) revert LossTooHigh(assets, valueOut);
        if (asset.balanceOf(address(this)) != a0 || IERC20(from).balanceOf(address(this)) != s0) revert LeftFunds();

        emit Rotated(id, msg.sender, from, to, assets, sharesIn, sharesOut, gap);
    }

    function _pricePerShare(address vault) internal view returns (uint256) {
        uint8 d = IERC20Metadata(vault).decimals();
        // probe a large share amount so slow-growing prices keep their precision
        return IERC4626(vault).convertToAssets(10 ** (uint256(d) + 6));
    }
}
