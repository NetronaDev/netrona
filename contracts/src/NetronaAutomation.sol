// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {Pausable} from "@openzeppelin/contracts/utils/Pausable.sol";
import {Ownable, Ownable2Step} from "@openzeppelin/contracts/access/Ownable2Step.sol";
import {NetronaRouter} from "./NetronaRouter.sol";

/// @title NetronaAutomation
/// @notice Scoped, revocable automation on top of NetronaRouter. A rule fixes everything a run may do:
///  - the exact route (hash of the router steps, chosen and signed by the owner),
///  - the input token and the amount per run, the number of runs, the time between runs and an end date,
///  - the minimum output of each run (a price floor: a run below it reverts).
/// Anyone can trigger a due run, because a run can only do what the owner signed: the output always goes to the
/// owner, and the input comes from the owner's own allowance to this contract. The owner cancels a rule at any time,
/// also while the contract is paused. The contract keeps nothing between transactions (docs/INVARIANTS.md).
contract NetronaAutomation is Ownable2Step, Pausable, ReentrancyGuard {
    using SafeERC20 for IERC20;

    struct Rule {
        address owner;
        uint32 maxRuns;
        uint32 runs;
        uint32 interval; // seconds between runs; the first run is due at `start`
        address tokenIn;
        uint64 start;
        uint64 expiry;
        uint64 lastRun;
        address tokenOut; // final token of the route, address(0) for a route that ends in a position
        bool active;
        bool unwrapEth;
        uint256 amountPerRun;
        uint256 minOutPerRun;
        bytes32 stepsHash;
    }

    struct RuleParams {
        address tokenIn;
        uint256 amountPerRun;
        uint256 minOutPerRun;
        uint32 maxRuns;
        uint32 interval;
        uint64 start;
        uint64 expiry;
        bool unwrapEth;
    }

    uint32 public constant MIN_INTERVAL = 60;
    uint32 public constant MAX_RUNS = 1_000;

    NetronaRouter public immutable router;
    uint256 public ruleCount;
    mapping(uint256 => Rule) public rules;

    event RuleCreated(uint256 indexed id, address indexed owner, address indexed tokenIn, RuleParams params, address tokenOut, bytes steps);
    event RuleRun(uint256 indexed id, address indexed caller, uint32 run, uint256 amountIn, uint256 amountOut);
    event RuleCancelled(uint256 indexed id, address indexed owner);

    error BadParams();
    error BadSteps();
    error UnknownAdapter(address adapter);
    error UnknownRule();
    error NotOwner();
    error Inactive();
    error NotDue(uint256 dueAt);
    error Finished();
    error Expired();
    error WrongRoute();
    error TransferAmountMismatch();

    constructor(address owner_, NetronaRouter router_) Ownable(owner_) {
        router = router_;
    }

    function pause() external onlyOwner {
        _pause();
    }

    function unpause() external onlyOwner {
        _unpause();
    }

    /// @notice Create a rule. Approve this contract for exactly amountPerRun * maxRuns of tokenIn to fund it.
    /// @param steps router steps of the route. Per-step minimums are kept as signed; the run minimum applies on top.
    function createRule(RuleParams calldata p, NetronaRouter.Step[] calldata steps) external whenNotPaused returns (uint256 id) {
        uint256 n = steps.length;
        if (n == 0 || n > router.MAX_STEPS()) revert BadSteps();
        if (steps[0].tokenIn != p.tokenIn) revert BadSteps();
        for (uint256 i; i < n; ++i) {
            if (!router.isAdapter(steps[i].adapter)) revert UnknownAdapter(steps[i].adapter);
            if (i > 0 && steps[i].tokenIn != steps[i - 1].tokenOut) revert BadSteps();
            if (steps[i].tokenOut == address(0) && i != n - 1) revert BadSteps();
        }
        address tokenOut = steps[n - 1].tokenOut;
        if (p.tokenIn == address(0) || p.amountPerRun == 0) revert BadParams();
        if (p.maxRuns == 0 || p.maxRuns > MAX_RUNS) revert BadParams();
        if (p.maxRuns > 1 && p.interval < MIN_INTERVAL) revert BadParams();
        if (p.expiry <= block.timestamp || p.expiry <= p.start) revert BadParams();
        if (tokenOut != address(0) && p.minOutPerRun == 0) revert BadParams(); // a price floor is required
        if (p.unwrapEth && tokenOut != address(router.weth())) revert BadParams();

        bytes memory encoded = abi.encode(steps);
        id = ++ruleCount;
        rules[id] = Rule({
            owner: msg.sender,
            maxRuns: p.maxRuns,
            runs: 0,
            interval: p.interval,
            tokenIn: p.tokenIn,
            start: p.start < block.timestamp ? uint64(block.timestamp) : p.start,
            expiry: p.expiry,
            lastRun: 0,
            tokenOut: tokenOut,
            active: true,
            unwrapEth: p.unwrapEth,
            amountPerRun: p.amountPerRun,
            minOutPerRun: p.minOutPerRun,
            stepsHash: keccak256(encoded)
        });
        emit RuleCreated(id, msg.sender, p.tokenIn, p, tokenOut, encoded);
    }

    function cancelRule(uint256 id) external {
        Rule storage r = rules[id];
        if (r.owner == address(0)) revert UnknownRule();
        if (r.owner != msg.sender) revert NotOwner();
        if (!r.active) revert Inactive();
        r.active = false;
        emit RuleCancelled(id, msg.sender);
    }

    /// @notice Time from which the next run may start.
    function dueAt(uint256 id) public view returns (uint256) {
        Rule storage r = rules[id];
        return r.runs == 0 ? r.start : uint256(r.lastRun) + r.interval;
    }

    /// @notice Run a due rule. `steps` must be the route the owner signed, byte for byte.
    function run(uint256 id, NetronaRouter.Step[] calldata steps) external nonReentrant whenNotPaused returns (uint256 out) {
        Rule storage r = rules[id];
        if (r.owner == address(0)) revert UnknownRule();
        if (!r.active) revert Inactive();
        if (r.runs >= r.maxRuns) revert Finished();
        if (block.timestamp > r.expiry) revert Expired();
        uint256 due = dueAt(id);
        if (block.timestamp < due) revert NotDue(due);
        if (keccak256(abi.encode(steps)) != r.stepsHash) revert WrongRoute();

        // Effects first.
        uint32 runNo = ++r.runs;
        r.lastRun = uint64(block.timestamp);
        if (runNo == r.maxRuns) r.active = false;

        IERC20 tin = IERC20(r.tokenIn);
        uint256 amount = r.amountPerRun;
        uint256 b0 = tin.balanceOf(address(this));
        tin.safeTransferFrom(r.owner, address(this), amount);
        if (tin.balanceOf(address(this)) - b0 != amount) revert TransferAmountMismatch();

        tin.forceApprove(address(router), amount);
        out = router.execute(
            NetronaRouter.Plan({
                tokenIn: r.tokenIn,
                amountIn: amount,
                steps: steps,
                recipient: r.owner,
                minFinalOut: r.minOutPerRun,
                deadline: block.timestamp,
                unwrapEth: r.unwrapEth
            })
        );
        tin.forceApprove(address(router), 0);

        // The router refunds unused input to its caller; pass it on so nothing stays here.
        uint256 left = tin.balanceOf(address(this)) - b0;
        if (left > 0) tin.safeTransfer(r.owner, left);

        emit RuleRun(id, msg.sender, runNo, amount, out);
    }
}
