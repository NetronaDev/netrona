// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {IWorkflowRegistry} from "./INtr.sol";

/// @title NetronaWorkflowPay
/// @notice NTR payments between users and the authors of workflows on NetronaRegistry. Tips and sales go straight from
/// the payer to the author in one transfer: this contract never holds a balance, takes no cut and has no owner.
///  - `hasBought` is the on-chain receipt a buyer shows to open a sealed workflow.
///  - A buyer names the highest price they accept, so a price raised in the same block cannot be charged.
contract NetronaWorkflowPay is ReentrancyGuard {
    using SafeERC20 for IERC20;

    IERC20 public immutable ntr;
    IWorkflowRegistry public immutable registry;

    /// price of a workflow in NTR; 0 means it is not for sale
    mapping(uint256 => uint256) public priceOf;
    mapping(uint256 => mapping(address => bool)) public hasBought;
    mapping(uint256 => uint256) public salesOf;
    mapping(uint256 => uint256) public tipsOf;

    event PriceSet(uint256 indexed id, address indexed author, uint256 price);
    event Bought(uint256 indexed id, address indexed buyer, address indexed author, uint256 price);
    event Tipped(uint256 indexed id, address indexed from, address indexed author, uint256 amount);

    error ZeroAddress();
    error ZeroAmount();
    error UnknownWorkflow();
    error NotListed();
    error NotAuthor();
    error NotForSale();
    error PriceAboveMax(uint256 price, uint256 maxPrice);
    error AlreadyBought();
    error OwnWorkflow();

    constructor(IERC20 ntr_, IWorkflowRegistry registry_) {
        if (address(ntr_) == address(0) || address(registry_) == address(0)) revert ZeroAddress();
        ntr = ntr_;
        registry = registry_;
    }

    /// @param price NTR a buyer pays once; 0 takes the workflow off sale. Past buyers keep their receipt.
    function setPrice(uint256 id, uint256 price) external {
        if (_author(id) != msg.sender) revert NotAuthor();
        priceOf[id] = price;
        emit PriceSet(id, msg.sender, price);
    }

    function buy(uint256 id, uint256 maxPrice) external nonReentrant {
        address author = _author(id);
        uint256 price = priceOf[id];
        if (price == 0) revert NotForSale();
        if (price > maxPrice) revert PriceAboveMax(price, maxPrice);
        if (author == msg.sender) revert OwnWorkflow();
        if (hasBought[id][msg.sender]) revert AlreadyBought();
        hasBought[id][msg.sender] = true;
        ++salesOf[id];
        ntr.safeTransferFrom(msg.sender, author, price);
        emit Bought(id, msg.sender, author, price);
    }

    function tip(uint256 id, uint256 amount) external nonReentrant {
        address author = _author(id);
        if (amount == 0) revert ZeroAmount();
        if (author == msg.sender) revert OwnWorkflow();
        tipsOf[id] += amount;
        ntr.safeTransferFrom(msg.sender, author, amount);
        emit Tipped(id, msg.sender, author, amount);
    }

    /// The author of a workflow that is still listed.
    function _author(uint256 id) private view returns (address author) {
        bool withdrawn;
        (author,, withdrawn,) = registry.workflows(id);
        if (author == address(0)) revert UnknownWorkflow();
        if (withdrawn) revert NotListed();
    }
}
