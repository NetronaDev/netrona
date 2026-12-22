// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Test} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {NetronaRouter} from "../src/NetronaRouter.sol";
import {UniswapV3Adapter} from "../src/adapters/UniswapV3Adapter.sol";
import {ISwapRouter02, IUniswapV3Factory, IWETH9} from "../src/interfaces/External.sol";
import {NetronaFeeBurner} from "../src/ntr/NetronaFeeBurner.sol";
import {INtr, IRouterExecute} from "../src/ntr/INtr.sol";
import {MockNtr} from "./mocks/NtrMocks.sol";
import "./mocks/Mocks.sol";

contract NtrFeeBurnerTest is Test {
    NetronaRouter router;
    MockWETH weth;
    MockERC20 usdg;
    MockNtr ntr;
    MockSwapRouter02 v3;
    MockV3Factory factory;
    UniswapV3Adapter v3a;
    NetronaFeeBurner burner;
    address owner = address(0xA11CE);
    address operator = address(0x0B);
    address user = address(0xB0B);

    function setUp() public {
        weth = new MockWETH();
        usdg = new MockERC20("USDG", "USDG", 6);
        ntr = new MockNtr();
        router = new NetronaRouter(owner, IWETH9(address(weth)), 10, address(0xFEE));
        v3 = new MockSwapRouter02();
        factory = new MockV3Factory();
        factory.setPool(address(usdg), address(ntr), 3000, address(1));
        factory.setPool(address(usdg), address(weth), 500, address(2));
        v3a = new UniswapV3Adapter(address(router), ISwapRouter02(address(v3)), IUniswapV3Factory(address(factory)));
        burner = new NetronaFeeBurner(owner, INtr(address(ntr)), IRouterExecute(address(router)), operator);
        vm.startPrank(owner);
        router.setAdapter(address(v3a), true);
        router.setFee(10, address(burner));
        vm.stopPrank();
        usdg.mint(user, 1_000_000e6);
    }

    function _route(address tin, address tout, uint24 fee) internal view returns (NetronaRouter.Step[] memory s) {
        s = new NetronaRouter.Step[](1);
        s[0] = NetronaRouter.Step(address(v3a), tin, tout, 0, abi.encode(fee));
    }

    /// a user trade pays its 0.10% fee straight into the burner
    function _trade(uint256 amt) internal {
        vm.startPrank(user);
        usdg.approve(address(router), amt);
        router.execute(NetronaRouter.Plan(address(usdg), amt, _route(address(usdg), address(weth), 500), user, 0, block.timestamp, false));
        vm.stopPrank();
    }

    function test_routerFeesBecomeBurnedNtr() public {
        _trade(10_000e6);
        assertEq(usdg.balanceOf(address(burner)), 10e6);
        uint256 supply = ntr.totalSupply();
        vm.prank(operator);
        uint256 burned = burner.buyAndBurn(address(usdg), 10e6, _route(address(usdg), address(ntr), 3000), 1);
        // the buy pays the router fee like any trade, back into the burner
        uint256 fee = 10e6 / uint256(1000);
        assertEq(burned, (10e6 - fee) * 2);
        assertEq(usdg.balanceOf(address(burner)), fee);
        assertEq(ntr.balanceOf(address(burner)), 0);
        assertEq(ntr.totalSupply(), supply, "the mock pool minted what the burner then burned");
        assertEq(burner.totalBurned(), burned);
        assertEq(usdg.allowance(address(burner), address(router)), 0);
    }

    function test_onlyTheOperatorBuys() public {
        _trade(10_000e6);
        vm.expectRevert(NetronaFeeBurner.NotOperator.selector);
        burner.buyAndBurn(address(usdg), 1e6, _route(address(usdg), address(ntr), 3000), 1);
        vm.prank(owner);
        vm.expectRevert(NetronaFeeBurner.NotOperator.selector);
        burner.buyAndBurn(address(usdg), 1e6, _route(address(usdg), address(ntr), 3000), 1);
    }

    function test_theOperatorCanOnlyReachNtr() public {
        _trade(10_000e6);
        vm.startPrank(operator);
        vm.expectRevert(NetronaFeeBurner.BadRoute.selector);
        burner.buyAndBurn(address(usdg), 1e6, _route(address(usdg), address(weth), 500), 1);
        vm.expectRevert(NetronaFeeBurner.BadRoute.selector);
        burner.buyAndBurn(address(usdg), 1e6, new NetronaRouter.Step[](0), 1);
        vm.expectRevert(NetronaFeeBurner.BadRoute.selector);
        burner.buyAndBurn(address(weth), 1e6, _route(address(usdg), address(ntr), 3000), 1);
        vm.expectRevert(NetronaFeeBurner.BadRoute.selector);
        burner.buyAndBurn(address(ntr), 1e6, _route(address(ntr), address(ntr), 3000), 1);
        vm.stopPrank();
    }

    function test_minimumsHold() public {
        _trade(10_000e6);
        vm.startPrank(operator);
        vm.expectRevert(NetronaFeeBurner.NoMinimum.selector);
        burner.buyAndBurn(address(usdg), 10e6, _route(address(usdg), address(ntr), 3000), 0);
        vm.expectRevert(abi.encodeWithSelector(NetronaRouter.FinalSlippage.selector, 19_980_000, 20_000_000));
        burner.buyAndBurn(address(usdg), 10e6, _route(address(usdg), address(ntr), 3000), 20_000_000);
        vm.expectRevert(NetronaFeeBurner.ZeroAmount.selector);
        burner.buyAndBurn(address(usdg), 0, _route(address(usdg), address(ntr), 3000), 1);
        vm.stopPrank();
        assertEq(usdg.balanceOf(address(burner)), 10e6);
    }

    function test_anyoneBurnsHeldNtr() public {
        vm.expectRevert(NetronaFeeBurner.ZeroAmount.selector);
        burner.burnHeld();
        ntr.transfer(address(burner), 5e18);
        uint256 supply = ntr.totalSupply();
        vm.prank(address(0xD00D));
        assertEq(burner.burnHeld(), 5e18);
        assertEq(ntr.totalSupply(), supply - 5e18);
        assertEq(burner.totalBurned(), 5e18);
    }

    function test_ownerMovesOutOtherTokensNeverNtr() public {
        _trade(10_000e6);
        ntr.transfer(address(burner), 5e18);
        vm.startPrank(owner);
        burner.recover(IERC20(address(usdg)), owner, 4e6);
        assertEq(usdg.balanceOf(owner), 4e6);
        vm.expectRevert(NetronaFeeBurner.CannotRecoverNtr.selector);
        burner.recover(IERC20(address(ntr)), owner, 1);
        vm.expectRevert(NetronaFeeBurner.ZeroAddress.selector);
        burner.recover(IERC20(address(usdg)), address(0), 1);
        vm.stopPrank();
        vm.prank(operator);
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, operator));
        burner.recover(IERC20(address(usdg)), operator, 1);
    }

    function test_ownerNamesTheOperator() public {
        vm.prank(operator);
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, operator));
        burner.setOperator(user);
        vm.startPrank(owner);
        vm.expectRevert(NetronaFeeBurner.ZeroAddress.selector);
        burner.setOperator(address(0));
        burner.setOperator(user);
        vm.stopPrank();
        assertEq(burner.operator(), user);
    }

    function test_aBrokenBurnerNeverStopsTheRouter() public {
        vm.prank(owner);
        burner.setOperator(address(0xdead));
        _trade(1_000e6);
        assertEq(usdg.balanceOf(address(burner)), 1e6, "the fee is a plain transfer, so trades go on");
    }

    function testFuzz_everythingBoughtIsBurned(uint256 amt) public {
        amt = bound(amt, 1_000, 900_000e6);
        usdg.mint(address(burner), amt);
        vm.prank(operator);
        uint256 burned = burner.buyAndBurn(address(usdg), amt, _route(address(usdg), address(ntr), 3000), 1);
        assertEq(ntr.balanceOf(address(burner)), 0);
        assertEq(burner.totalBurned(), burned);
        assertEq(burned, (amt - amt / 1000) * 2);
    }
}
