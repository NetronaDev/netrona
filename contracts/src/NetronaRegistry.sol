// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Ownable, Ownable2Step} from "@openzeppelin/contracts/access/Ownable2Step.sol";

/// @title NetronaRegistry
/// @notice Two open lists, both readable from events alone:
///  - Workflows: anyone publishes a `netrona.workflow/1` spec (plain JSON, no keys, nothing signed). The spec lives in
///    the event log; the contract keeps only its author and hash. The author can withdraw it, and a workflow can name
///    the one it was forked from.
///  - Adapters: anyone submits an adapter contract for a protocol. Submissions start at the Community tier. Only the
///    owner raises an adapter to Tested (passed Netrona's fork tests) or Maintained (kept current by Netrona).
///    The tier is a label: NetronaRouter keeps its own allow-list, so nothing listed here can execute by being listed.
/// The registry holds no funds and calls no other contract.
contract NetronaRegistry is Ownable2Step {
    enum Tier {
        None,
        Community,
        Tested,
        Maintained
    }

    struct WorkflowEntry {
        address author;
        uint64 publishedAt;
        bool withdrawn;
        bytes32 specHash;
    }

    struct AdapterEntry {
        address submitter;
        uint64 submittedAt;
        Tier tier;
        string protocolId;
    }

    uint256 public constant MAX_SPEC_BYTES = 16_384;
    uint256 public constant MAX_META_BYTES = 2_048;

    uint256 public workflowCount;
    mapping(uint256 => WorkflowEntry) public workflows;
    mapping(address => AdapterEntry) public adapters;
    address[] public adapterList;

    event WorkflowPublished(uint256 indexed id, address indexed author, uint256 indexed forkOf, bytes32 specHash, string spec);
    event WorkflowWithdrawn(uint256 indexed id, address indexed author);
    event AdapterSubmitted(address indexed adapter, address indexed submitter, string protocolId, string metadata);
    event AdapterTierSet(address indexed adapter, Tier tier);

    error EmptySpec();
    error SpecTooLarge();
    error UnknownWorkflow();
    error NotAuthor();
    error AlreadyWithdrawn();
    error NoCode();
    error AlreadySubmitted();
    error BadProtocolId();
    error MetadataTooLarge();
    error UnknownAdapter();
    error BadTier();

    constructor(address owner_) Ownable(owner_) {}

    // ------------------------------------------------------------------ workflows

    /// @param spec the workflow JSON. Clients validate it against the registry before showing it.
    /// @param forkOf id of the workflow this one was derived from, or 0.
    function publishWorkflow(string calldata spec, uint256 forkOf) external returns (uint256 id) {
        uint256 len = bytes(spec).length;
        if (len == 0) revert EmptySpec();
        if (len > MAX_SPEC_BYTES) revert SpecTooLarge();
        if (forkOf != 0 && forkOf > workflowCount) revert UnknownWorkflow();
        id = ++workflowCount;
        bytes32 h = keccak256(bytes(spec));
        workflows[id] = WorkflowEntry({author: msg.sender, publishedAt: uint64(block.timestamp), withdrawn: false, specHash: h});
        emit WorkflowPublished(id, msg.sender, forkOf, h, spec);
    }

    function withdrawWorkflow(uint256 id) external {
        WorkflowEntry storage w = workflows[id];
        if (w.author == address(0)) revert UnknownWorkflow();
        if (w.author != msg.sender) revert NotAuthor();
        if (w.withdrawn) revert AlreadyWithdrawn();
        w.withdrawn = true;
        emit WorkflowWithdrawn(id, msg.sender);
    }

    // ------------------------------------------------------------------ adapters

    /// @param protocolId short lowercase id, e.g. "uniswap-v3" (1 to 40 bytes of a-z, 0-9 and "-").
    /// @param metadata free text or a URL describing the adapter (source, docs, audits), at most 2 KB.
    function submitAdapter(address adapter, string calldata protocolId, string calldata metadata) external {
        if (adapter.code.length == 0) revert NoCode();
        if (adapters[adapter].tier != Tier.None) revert AlreadySubmitted();
        if (!_validId(bytes(protocolId))) revert BadProtocolId();
        if (bytes(metadata).length > MAX_META_BYTES) revert MetadataTooLarge();
        adapters[adapter] = AdapterEntry({submitter: msg.sender, submittedAt: uint64(block.timestamp), tier: Tier.Community, protocolId: protocolId});
        adapterList.push(adapter);
        emit AdapterSubmitted(adapter, msg.sender, protocolId, metadata);
        emit AdapterTierSet(adapter, Tier.Community);
    }

    function setTier(address adapter, Tier tier) external onlyOwner {
        if (adapters[adapter].tier == Tier.None) revert UnknownAdapter();
        if (tier == Tier.None) revert BadTier();
        adapters[adapter].tier = tier;
        emit AdapterTierSet(adapter, tier);
    }

    function adapterCount() external view returns (uint256) {
        return adapterList.length;
    }

    function _validId(bytes memory b) private pure returns (bool) {
        if (b.length == 0 || b.length > 40) return false;
        for (uint256 i; i < b.length; ++i) {
            bytes1 c = b[i];
            bool ok = (c >= 0x61 && c <= 0x7a) || (c >= 0x30 && c <= 0x39) || c == 0x2d;
            if (!ok) return false;
        }
        return true;
    }
}
