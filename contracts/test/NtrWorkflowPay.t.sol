// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Test} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IERC20Errors} from "@openzeppelin/contracts/interfaces/draft-IERC6093.sol";
import {NetronaRegistry} from "../src/NetronaRegistry.sol";
import {NetronaWorkflowPay} from "../src/ntr/NetronaWorkflowPay.sol";
import {IWorkflowRegistry} from "../src/ntr/INtr.sol";
import {MockNtr} from "./mocks/NtrMocks.sol";

contract NtrWorkflowPayTest is Test {
    MockNtr ntr;
    NetronaRegistry reg;
    NetronaWorkflowPay pay;
    address author = address(0xA0);
    address buyer = address(0xB0);
    uint256 id;

    function setUp() public {
        ntr = new MockNtr();
        reg = new NetronaRegistry(address(this));
        pay = new NetronaWorkflowPay(IERC20(address(ntr)), IWorkflowRegistry(address(reg)));
        ntr.transfer(buyer, 1_000e18);
        vm.prank(author);
        id = reg.publishWorkflow("{}", 0);
        vm.prank(buyer);
        ntr.approve(address(pay), type(uint256).max);
    }

    function test_buyPaysTheAuthorAndLeavesAReceipt() public {
        vm.prank(author);
        pay.setPrice(id, 100e18);
        vm.prank(buyer);
        pay.buy(id, 100e18);
        assertEq(ntr.balanceOf(author), 100e18, "the author gets the whole price");
        assertEq(ntr.balanceOf(buyer), 900e18);
        assertEq(ntr.balanceOf(address(pay)), 0);
        assertTrue(pay.hasBought(id, buyer));
        assertEq(pay.salesOf(id), 1);
        vm.prank(buyer);
        vm.expectRevert(NetronaWorkflowPay.AlreadyBought.selector);
        pay.buy(id, 100e18);
    }

    function test_aRaisedPriceIsNotCharged() public {
        vm.prank(author);
        pay.setPrice(id, 100e18);
        vm.prank(author);
        pay.setPrice(id, 101e18);
        vm.prank(buyer);
        vm.expectRevert(abi.encodeWithSelector(NetronaWorkflowPay.PriceAboveMax.selector, 101e18, 100e18));
        pay.buy(id, 100e18);
        assertFalse(pay.hasBought(id, buyer));
    }

    function test_onlyTheAuthorSetsThePrice() public {
        vm.prank(buyer);
        vm.expectRevert(NetronaWorkflowPay.NotAuthor.selector);
        pay.setPrice(id, 1);
        vm.expectRevert(NetronaWorkflowPay.UnknownWorkflow.selector);
        pay.setPrice(99, 1);
    }

    function test_offSaleAndWithdrawnCannotBeBought() public {
        vm.prank(buyer);
        vm.expectRevert(NetronaWorkflowPay.NotForSale.selector);
        pay.buy(id, type(uint256).max);
        vm.startPrank(author);
        pay.setPrice(id, 1e18);
        reg.withdrawWorkflow(id);
        vm.stopPrank();
        vm.startPrank(buyer);
        vm.expectRevert(NetronaWorkflowPay.NotListed.selector);
        pay.buy(id, 1e18);
        vm.expectRevert(NetronaWorkflowPay.NotListed.selector);
        pay.tip(id, 1e18);
        vm.stopPrank();
    }

    function test_receiptOutlivesTheListing() public {
        vm.prank(author);
        pay.setPrice(id, 1e18);
        vm.prank(buyer);
        pay.buy(id, 1e18);
        vm.prank(author);
        reg.withdrawWorkflow(id);
        assertTrue(pay.hasBought(id, buyer));
    }

    function test_authorCannotFakeSalesOrTips() public {
        ntr.transfer(author, 10e18);
        vm.startPrank(author);
        ntr.approve(address(pay), type(uint256).max);
        pay.setPrice(id, 1e18);
        vm.expectRevert(NetronaWorkflowPay.OwnWorkflow.selector);
        pay.buy(id, 1e18);
        vm.expectRevert(NetronaWorkflowPay.OwnWorkflow.selector);
        pay.tip(id, 1e18);
        vm.stopPrank();
    }

    function test_buyWithoutFundsChangesNothing() public {
        vm.prank(author);
        pay.setPrice(id, 5_000e18);
        vm.prank(buyer);
        vm.expectRevert(abi.encodeWithSelector(IERC20Errors.ERC20InsufficientBalance.selector, buyer, 1_000e18, 5_000e18));
        pay.buy(id, 5_000e18);
        assertFalse(pay.hasBought(id, buyer));
        assertEq(pay.salesOf(id), 0);
    }

    function testFuzz_tipsGoStraightThrough(uint256 a, uint256 b) public {
        a = bound(a, 1, 500e18);
        b = bound(b, 1, 500e18);
        vm.startPrank(buyer);
        pay.tip(id, a);
        pay.tip(id, b);
        vm.expectRevert(NetronaWorkflowPay.ZeroAmount.selector);
        pay.tip(id, 0);
        vm.stopPrank();
        assertEq(ntr.balanceOf(author), a + b);
        assertEq(pay.tipsOf(id), a + b);
        assertEq(ntr.balanceOf(address(pay)), 0);
    }

    function test_zeroAddresses() public {
        vm.expectRevert(NetronaWorkflowPay.ZeroAddress.selector);
        new NetronaWorkflowPay(IERC20(address(0)), IWorkflowRegistry(address(reg)));
        vm.expectRevert(NetronaWorkflowPay.ZeroAddress.selector);
        new NetronaWorkflowPay(IERC20(address(ntr)), IWorkflowRegistry(address(0)));
    }
}
