// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {ERC4626} from "@openzeppelin/contracts/token/ERC20/extensions/ERC4626.sol";
import {IERC4626} from "@openzeppelin/contracts/interfaces/IERC4626.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";

/// @title NetronaStrategyVault
/// @notice ERC-4626 vault that follows a workflow published on NetronaRegistry: it splits every deposit across up to
/// four curated ERC-4626 vaults of the same asset, in the shares the workflow's branches name. Followers hold this
/// vault's shares and can leave at any time.
///  - The strategy is fixed at creation: targets, weights and asset never change, and nobody can move funds elsewhere.
///  - The creator earns a performance fee on gains only (high-water mark), paid as new shares. The fee is fixed at
///    creation, never above MAX_FEE_BPS, and can only be lowered.
///  - Rounding always favours the vault (OpenZeppelin ERC-4626 with a 6-decimal virtual offset against inflation).
contract NetronaStrategyVault is ERC4626, ReentrancyGuard {
    using SafeERC20 for IERC20;
    using Math for uint256;

    uint16 public constant MAX_FEE_BPS = 2_000; // 20% of gains, the most a creator can ever take
    uint256 public constant MAX_TARGETS = 4;

    address public immutable creator;
    uint256 public immutable workflowId;
    uint16 public feeBps;
    /// high-water mark: the highest assets-per-share (scaled by 1e36, so the mark keeps wei precision) the fee was already taken on
    uint256 public highWaterMark;

    address[] internal _targets;
    uint16[] internal _weights;

    event FeeAccrued(uint256 totalAssets, uint256 feeShares);
    event FeeLowered(uint16 feeBps);

    error BadParams();
    error NotCreator();
    error NotEnoughLiquidity(uint256 missing);
    error ZeroAmount();
    error Rounding();

    constructor(
        IERC20 asset_,
        string memory name_,
        string memory symbol_,
        address creator_,
        uint256 workflowId_,
        address[] memory targets_,
        uint16[] memory weights_,
        uint16 feeBps_
    ) ERC20(name_, symbol_) ERC4626(asset_) {
        uint256 n = targets_.length;
        if (creator_ == address(0) || n == 0 || n > MAX_TARGETS || weights_.length != n || feeBps_ > MAX_FEE_BPS) revert BadParams();
        uint256 sum;
        for (uint256 i; i < n; ++i) {
            if (targets_[i] == address(0) || weights_[i] == 0 || IERC4626(targets_[i]).asset() != address(asset_)) revert BadParams();
            for (uint256 j; j < i; ++j) {
                if (targets_[j] == targets_[i]) revert BadParams();
            }
            sum += weights_[i];
        }
        if (sum != 10_000) revert BadParams();
        creator = creator_;
        workflowId = workflowId_;
        feeBps = feeBps_;
        _targets = targets_;
        _weights = weights_;
        highWaterMark = 1e36 / 10 ** _decimalsOffset();
    }

    // ------------------------------------------------------------------ views

    function targets() external view returns (address[] memory, uint16[] memory) {
        return (_targets, _weights);
    }

    /// @notice Idle asset plus what each target position redeems for today (rounded down).
    function totalAssets() public view override returns (uint256 total) {
        total = IERC20(asset()).balanceOf(address(this));
        for (uint256 i; i < _targets.length; ++i) {
            IERC4626 t = IERC4626(_targets[i]);
            uint256 s = t.balanceOf(address(this));
            if (s > 0) total += t.previewRedeem(s);
        }
    }

    /// @notice Fee shares the creator would receive if fees were accrued now: feeBps of the gain above the
    /// high-water mark, never of deposits, and nothing while the share price is below its best level.
    function pendingFeeShares() public view returns (uint256 feeShares, uint256 newTotalAssets) {
        newTotalAssets = totalAssets();
        if (feeBps == 0) return (0, newTotalAssets);
        uint256 supply = totalSupply() + 10 ** _decimalsOffset();
        uint256 markAssets = highWaterMark.mulDiv(supply, 1e36, Math.Rounding.Ceil);
        if (newTotalAssets + 1 <= markAssets) return (0, newTotalAssets);
        uint256 feeAssets = (newTotalAssets + 1 - markAssets).mulDiv(feeBps, 10_000);
        if (feeAssets == 0) return (0, newTotalAssets);
        // shares worth at most feeAssets once minted (rounded down, in favour of followers)
        feeShares = feeAssets.mulDiv(supply, newTotalAssets + 1 - feeAssets, Math.Rounding.Floor);
    }

    /// @notice Assets one whole share (10 ** decimals) redeems for, before the pending fee.
    function sharePrice() external view returns (uint256) {
        return _convertToAssets(10 ** decimals(), Math.Rounding.Floor);
    }

    function maxWithdraw(address owner) public view override returns (uint256) {
        uint256 v = _convertToAssets(balanceOf(owner), Math.Rounding.Floor);
        uint256 liq = _liquidity();
        uint256 m = v < liq ? v : liq;
        return m > _slack() ? m - _slack() : 0;
    }

    function maxRedeem(address owner) public view override returns (uint256) {
        uint256 shares = balanceOf(owner);
        uint256 liq = _liquidity();
        if (_convertToAssets(shares, Math.Rounding.Floor) <= liq) return shares;
        return _convertToShares(liq > _slack() ? liq - _slack() : 0, Math.Rounding.Floor);
    }

    /// Previews leave room for the rounding of the target vaults, which the caller pays, never the other followers.
    function previewDeposit(uint256 assets) public view override returns (uint256) {
        return _convertToShares(assets > _slack() ? assets - _slack() : 0, Math.Rounding.Floor);
    }

    function previewMint(uint256 shares) public view override returns (uint256) {
        return _convertToAssets(shares, Math.Rounding.Ceil) + _slack();
    }

    function previewWithdraw(uint256 assets) public view override returns (uint256) {
        return _convertToShares(assets + _slack(), Math.Rounding.Ceil);
    }

    function previewRedeem(uint256 shares) public view override returns (uint256) {
        uint256 a = _convertToAssets(shares, Math.Rounding.Floor);
        return a > _slack() ? a - _slack() : 0;
    }

    // ------------------------------------------------------------------ actions
    //
    // Every action measures its real effect on totalAssets (target vaults round in their own favour) and charges
    // that effect to the caller at the price before the action. Other followers' value never pays for it.

    function deposit(uint256 assets, address receiver) public override nonReentrant returns (uint256 shares) {
        _accrueFee();
        shares = _depositFor(assets, receiver);
        _mint(receiver, shares);
        emit Deposit(msg.sender, receiver, assets, shares);
        _raiseMark();
    }

    function mint(uint256 shares, address receiver) public override nonReentrant returns (uint256 assets) {
        _accrueFee();
        assets = _convertToAssets(shares, Math.Rounding.Ceil) + _slack();
        uint256 worth = _depositFor(assets, receiver);
        if (worth < shares) revert Rounding();
        _mint(receiver, shares); // anything paid above `shares` stays with the vault
        emit Deposit(msg.sender, receiver, assets, shares);
        _raiseMark();
    }

    function withdraw(uint256 assets, address receiver, address owner) public override nonReentrant returns (uint256 shares) {
        _accrueFee();
        if (assets == 0) revert ZeroAmount();
        uint256 t0 = totalAssets();
        uint256 s0 = totalSupply() + 10 ** _decimalsOffset();
        _pull(assets);
        uint256 loss = _lossSince(t0);
        shares = (assets + loss).mulDiv(s0, t0 + 1, Math.Rounding.Ceil);
        if (msg.sender != owner) _spendAllowance(owner, msg.sender, shares);
        _burn(owner, shares);
        IERC20(asset()).safeTransfer(receiver, assets);
        emit Withdraw(msg.sender, receiver, owner, assets, shares);
        _raiseMark();
    }

    function redeem(uint256 shares, address receiver, address owner) public override nonReentrant returns (uint256 assets) {
        _accrueFee();
        if (shares == 0) revert ZeroAmount();
        if (msg.sender != owner) _spendAllowance(owner, msg.sender, shares);
        uint256 t0 = totalAssets();
        uint256 gross = shares.mulDiv(t0 + 1, totalSupply() + 10 ** _decimalsOffset(), Math.Rounding.Floor);
        _pull(gross);
        uint256 loss = _lossSince(t0);
        assets = gross > loss ? gross - loss : 0;
        _burn(owner, shares);
        IERC20(asset()).safeTransfer(receiver, assets); // gross - assets stays idle: it covers the rounding
        emit Withdraw(msg.sender, receiver, owner, assets, shares);
        _raiseMark();
    }

    /// @notice Anyone can settle the creator's fee; it changes nobody's value.
    function accrueFee() external nonReentrant {
        _accrueFee();
    }

    function lowerFee(uint16 newFeeBps) external nonReentrant {
        if (msg.sender != creator) revert NotCreator();
        if (newFeeBps >= feeBps) revert BadParams();
        _accrueFee();
        feeBps = newFeeBps;
        emit FeeLowered(newFeeBps);
    }

    // ------------------------------------------------------------------ internals

    function _decimalsOffset() internal pure override returns (uint8) {
        return 6;
    }

    function _accrueFee() internal {
        (uint256 feeShares, uint256 total) = pendingFeeShares();
        if (feeShares > 0) {
            _mint(creator, feeShares);
            emit FeeAccrued(total, feeShares);
        }
        _raiseMark();
    }

    /// Move the mark up to the current share price; it never moves down.
    function _raiseMark() internal {
        uint256 p = (totalAssets() + 1).mulDiv(1e36, totalSupply() + 10 ** _decimalsOffset());
        if (p > highWaterMark) highWaterMark = p;
    }

    /// Pull `assets`, split them across the targets by weight (what a target will not take stays idle) and return the
    /// shares the value really added is worth at the price before the deposit.
    /// A non-zero `maxDeposit` caps a target's part. Zero is not taken as a refusal: Morpho Vault V2 always reports 0
    /// there, so the deposit is attempted, and a target that reverts leaves its part idle.
    function _depositFor(uint256 assets, address) internal returns (uint256 shares) {
        if (assets == 0) revert ZeroAmount();
        uint256 t0 = totalAssets();
        uint256 s0 = totalSupply() + 10 ** _decimalsOffset();
        IERC20 a = IERC20(asset());
        a.safeTransferFrom(msg.sender, address(this), assets);
        uint256 n = _targets.length;
        uint256 left = assets;
        for (uint256 i; i < n; ++i) {
            uint256 amt = i == n - 1 ? left : assets.mulDiv(_weights[i], 10_000);
            left -= amt;
            IERC4626 t = IERC4626(_targets[i]);
            uint256 cap = t.maxDeposit(address(this));
            if (cap != 0 && amt > cap) amt = cap;
            if (amt == 0) continue;
            a.forceApprove(address(t), amt);
            try t.deposit(amt, address(this)) {} catch {}
            a.forceApprove(address(t), 0);
        }
        uint256 t1 = totalAssets();
        uint256 added = t1 > t0 ? t1 - t0 : 0;
        shares = added.mulDiv(s0, t0 + 1, Math.Rounding.Floor);
        if (shares == 0) revert ZeroAmount();
    }

    /// Make sure `assets` sit idle: take what is missing from the targets in order. A target that cannot pay its part
    /// right now is skipped and the next one is asked.
    function _pull(uint256 assets) internal {
        IERC20 a = IERC20(asset());
        uint256 idle = a.balanceOf(address(this));
        if (idle >= assets) return;
        for (uint256 i; i < _targets.length; ++i) {
            idle = a.balanceOf(address(this));
            if (idle >= assets) return;
            IERC4626 t = IERC4626(_targets[i]);
            uint256 s = t.balanceOf(address(this));
            if (s == 0) continue;
            uint256 m = t.maxWithdraw(address(this));
            uint256 need = assets - idle;
            if (m == 0 && need >= t.previewRedeem(s)) {
                // the whole position is needed: redeem every share, so rounding cannot ask for one share too many
                try t.redeem(s, address(this), address(this)) {} catch {}
            } else {
                uint256 take = Math.min(need, m == 0 ? t.previewRedeem(s) : m);
                if (take == 0) continue;
                try t.withdraw(take, address(this), address(this)) {} catch {}
            }
        }
        idle = a.balanceOf(address(this));
        if (idle < assets) revert NotEnoughLiquidity(assets - idle);
    }

    /// What this vault can take out of a target: its `maxWithdraw`, or, when that reads 0 (Morpho Vault V2 always
    /// reports 0), the value of the position. A withdrawal the target cannot serve reverts and is skipped by `_pull`.
    function _withdrawable(IERC4626 t) internal view returns (uint256) {
        uint256 m = t.maxWithdraw(address(this));
        if (m != 0) return m;
        uint256 s = t.balanceOf(address(this));
        return s == 0 ? 0 : t.previewRedeem(s);
    }

    function _lossSince(uint256 t0) internal view returns (uint256) {
        uint256 t1 = totalAssets();
        return t0 > t1 ? t0 - t1 : 0;
    }

    /// Room left in previews for the rounding of the targets (a few wei per target).
    function _slack() internal view returns (uint256) {
        return _targets.length * 3;
    }

    function _liquidity() internal view returns (uint256 liq) {
        liq = IERC20(asset()).balanceOf(address(this));
        for (uint256 i; i < _targets.length; ++i) {
            liq += _withdrawable(IERC4626(_targets[i]));
        }
    }

    /// Conversions count the creator's pending fee shares, so previews equal what a call will do.
    function _convertToShares(uint256 assets, Math.Rounding rounding) internal view override returns (uint256) {
        (uint256 feeShares, uint256 total) = pendingFeeShares();
        return assets.mulDiv(totalSupply() + feeShares + 10 ** _decimalsOffset(), total + 1, rounding);
    }

    function _convertToAssets(uint256 shares, Math.Rounding rounding) internal view override returns (uint256) {
        (uint256 feeShares, uint256 total) = pendingFeeShares();
        return shares.mulDiv(total + 1, totalSupply() + feeShares + 10 ** _decimalsOffset(), rounding);
    }
}
