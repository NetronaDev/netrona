// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Test} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {Pausable} from "@openzeppelin/contracts/utils/Pausable.sol";
import {NetronaRouter} from "../src/NetronaRouter.sol";
import {UniswapV3Adapter} from "../src/adapters/UniswapV3Adapter.sol";
import {ERC4626Adapter} from "../src/adapters/ERC4626Adapter.sol";
import {MorphoBlueAdapter} from "../src/adapters/MorphoBlueAdapter.sol";
import {AdapterBase} from "../src/adapters/AdapterBase.sol";
import {IWETH9, ISwapRouter02, IUniswapV3Factory, IMorphoBlue, MarketParams} from
    "../src/interfaces/External.sol";
import "./mocks/Mocks.sol";

contract NetronaRouterTest is Test {
    NetronaRouter router;
    MockWETH weth;
    MockERC20 usdg;
    MockERC20 tsla;
    MockSwapRouter02 v3;
    MockV3Factory factory;
    MockVault vault;
    MockMorpho morpho;
    UniswapV3Adapter v3a;
    ERC4626Adapter va;
    MorphoBlueAdapter ma;

    address owner = address(0xA11CE);
    address feeTo = address(0xFEE);
    address user = address(0xB0B);

    function setUp() public {
        weth = new MockWETH();
        usdg = new MockERC20("USDG", "USDG", 6);
        tsla = new MockERC20("TSLA", "TSLA", 18);
        router = new NetronaRouter(owner, IWETH9(address(weth)), 10, feeTo);
        v3 = new MockSwapRouter02();
        factory = new MockV3Factory();
        factory.setPool(address(usdg), address(weth), 500, address(0x1));
        factory.setPool(address(usdg), address(tsla), 3000, address(0x2));
        vault = new MockVault(IERC20(address(usdg)));
        morpho = new MockMorpho();
        v3a = new UniswapV3Adapter(address(router), ISwapRouter02(address(v3)), IUniswapV3Factory(address(factory)));
        va = new ERC4626Adapter(address(router));
        ma = new MorphoBlueAdapter(address(router), IMorphoBlue(address(morpho)));
        vm.startPrank(owner);
        router.setAdapter(address(v3a), true);
        router.setAdapter(address(va), true);
        router.setAdapter(address(ma), true);
        vm.stopPrank();
        usdg.mint(user, 1_000_000e6);
        vm.deal(user, 100 ether);
    }

    // ---------------------------------------------------------------- helpers

    function _plan(address tokenIn, uint256 amountIn, NetronaRouter.Step[] memory steps, uint256 minFinal)
        internal
        view
        returns (NetronaRouter.Plan memory)
    {
        return NetronaRouter.Plan(tokenIn, amountIn, steps, user, minFinal, block.timestamp + 600, false);
    }

    function _swapStep(address tin, address tout, uint24 fee, uint256 minOut) internal view returns (NetronaRouter.Step memory) {
        return NetronaRouter.Step(address(v3a), tin, tout, minOut, abi.encode(fee));
    }

    function _assertRouterEmpty() internal view {
        assertEq(usdg.balanceOf(address(router)), 0, "router usdg");
        assertEq(weth.balanceOf(address(router)), 0, "router weth");
        assertEq(tsla.balanceOf(address(router)), 0, "router tsla");
        assertEq(vault.balanceOf(address(router)), 0, "router shares");
        assertEq(address(router).balance, 0, "router eth");
        assertEq(usdg.balanceOf(address(v3a)) + usdg.balanceOf(address(va)) + usdg.balanceOf(address(ma)), 0, "adapter usdg");
        assertEq(usdg.allowance(address(v3a), address(v3)), 0, "v3 allowance");
        assertEq(usdg.allowance(address(va), address(vault)), 0, "vault allowance");
        assertEq(usdg.allowance(address(ma), address(morpho)), 0, "morpho allowance");
    }

    // ---------------------------------------------------------------- happy paths

    function test_swapThenDepositIntoVault() public {
        // USDG -> TSLA (v3) -> ... keep simple: USDG -> WETH (v3, x2) -> USDG (v3, x2) -> vault
        NetronaRouter.Step[] memory s = new NetronaRouter.Step[](3);
        s[0] = _swapStep(address(usdg), address(weth), 500, 1);
        s[1] = _swapStep(address(weth), address(usdg), 500, 1);
        s[2] = NetronaRouter.Step(address(va), address(usdg), address(vault), 1, "");
        uint256 amount = 1000e6;
        vm.startPrank(user);
        usdg.approve(address(router), amount);
        uint256 out = router.execute(_plan(address(usdg), amount, s, 1));
        vm.stopPrank();
        uint256 fee = amount * 10 / 10_000;
        assertEq(usdg.balanceOf(feeTo), fee);
        assertEq(out, (amount - fee) * 4);
        assertEq(vault.balanceOf(user), out);
        assertEq(usdg.allowance(user, address(router)), 0);
        _assertRouterEmpty();
    }

    function test_nativeEthInViaSwapToMorphoSupply() public {
        NetronaRouter.Step[] memory s = new NetronaRouter.Step[](2);
        s[0] = _swapStep(address(weth), address(usdg), 500, 1);
        MarketParams memory mp = MarketParams(address(usdg), address(weth), address(0x0), address(0x0), 0.86e18);
        s[1] = NetronaRouter.Step(address(ma), address(usdg), address(0), 0, abi.encode(mp));
        vm.prank(user);
        router.execute{value: 1 ether}(_plan(address(weth), 1 ether, s, 0));
        uint256 net = 1 ether - (1 ether * 10 / 10_000);
        assertEq(morpho.supplied(user), net * 2);
        assertEq(weth.balanceOf(feeTo), 1 ether * 10 / 10_000);
        _assertRouterEmpty();
    }

    function test_redeemVaultToWethAndUnwrap() public {
        // user holds vault shares; redeem -> USDG -> WETH -> native ETH
        vm.startPrank(user);
        usdg.approve(address(vault), 500e6);
        uint256 shares = vault.deposit(500e6, user);
        NetronaRouter.Step[] memory s = new NetronaRouter.Step[](2);
        s[0] = NetronaRouter.Step(address(va), address(vault), address(usdg), 1, "");
        s[1] = _swapStep(address(usdg), address(weth), 500, 1);
        vault.approve(address(router), shares);
        NetronaRouter.Plan memory p = _plan(address(vault), shares, s, 1);
        p.unwrapEth = true;
        vm.deal(address(weth), 10_000e18); // back the mock WETH for unwrap
        uint256 ethBefore = user.balance;
        uint256 out = router.execute(p);
        vm.stopPrank();
        assertEq(user.balance - ethBefore, out);
        assertGt(out, 0);
        _assertRouterEmpty();
    }

    function test_partialAdapterRefundsUnspentInput() public {
        PartialAdapter pa = new PartialAdapter();
        vm.prank(owner);
        router.setAdapter(address(pa), true);
        NetronaRouter.Step[] memory s = new NetronaRouter.Step[](1);
        s[0] = NetronaRouter.Step(address(pa), address(usdg), address(tsla), 1, "");
        uint256 amount = 100e6;
        uint256 before = usdg.balanceOf(user);
        vm.startPrank(user);
        usdg.approve(address(router), amount);
        router.execute(_plan(address(usdg), amount, s, 1));
        vm.stopPrank();
        uint256 net = amount - amount * 10 / 10_000;
        // half of the net amount comes back to the sender
        assertEq(before - usdg.balanceOf(user), amount - (net - net / 2));
        _assertRouterEmpty();
    }

    function test_donatedDustIsNotPaidOut() public {
        usdg.mint(address(router), 5e6); // someone donates
        NetronaRouter.Step[] memory s = new NetronaRouter.Step[](1);
        s[0] = _swapStep(address(usdg), address(weth), 500, 1);
        vm.startPrank(user);
        usdg.approve(address(router), 10e6);
        router.execute(_plan(address(usdg), 10e6, s, 1));
        vm.stopPrank();
        assertEq(usdg.balanceOf(address(router)), 5e6);
    }

    // ---------------------------------------------------------------- malicious and failure cases

    function test_revert_unknownAdapter() public {
        NetronaRouter.Step[] memory s = new NetronaRouter.Step[](1);
        s[0] = NetronaRouter.Step(address(0xBAD), address(usdg), address(weth), 0, "");
        vm.startPrank(user);
        usdg.approve(address(router), 1e6);
        vm.expectRevert(abi.encodeWithSelector(NetronaRouter.UnknownAdapter.selector, address(0xBAD)));
        router.execute(_plan(address(usdg), 1e6, s, 0));
        vm.stopPrank();
    }

    function test_revert_disabledAdapter() public {
        vm.prank(owner);
        router.setAdapter(address(v3a), false);
        NetronaRouter.Step[] memory s = new NetronaRouter.Step[](1);
        s[0] = _swapStep(address(usdg), address(weth), 500, 0);
        vm.startPrank(user);
        usdg.approve(address(router), 1e6);
        vm.expectRevert(abi.encodeWithSelector(NetronaRouter.UnknownAdapter.selector, address(v3a)));
        router.execute(_plan(address(usdg), 1e6, s, 0));
        vm.stopPrank();
    }

    function test_revert_lyingAdapterCaughtByBalanceCheck() public {
        EvilAdapter evil = new EvilAdapter(router);
        evil.set(false, true);
        vm.prank(owner);
        router.setAdapter(address(evil), true);
        NetronaRouter.Step[] memory s = new NetronaRouter.Step[](1);
        s[0] = NetronaRouter.Step(address(evil), address(usdg), address(tsla), 100e6, "");
        vm.startPrank(user);
        usdg.approve(address(router), 100e6);
        vm.expectRevert(); // StepSlippage: measured 49.95, claimed 100
        router.execute(_plan(address(usdg), 100e6, s, 0));
        vm.stopPrank();
    }

    function test_revert_reentrancy() public {
        EvilAdapter evil = new EvilAdapter(router);
        evil.set(true, false);
        vm.prank(owner);
        router.setAdapter(address(evil), true);
        NetronaRouter.Step[] memory s = new NetronaRouter.Step[](1);
        s[0] = NetronaRouter.Step(address(evil), address(usdg), address(tsla), 0, "");
        vm.startPrank(user);
        usdg.approve(address(router), 1e6);
        vm.expectRevert(); // ReentrancyGuardReentrantCall
        router.execute(_plan(address(usdg), 1e6, s, 0));
        vm.stopPrank();
    }

    function test_revert_adapterCalledDirectly() public {
        usdg.mint(address(v3a), 1e6);
        vm.expectRevert(AdapterBase.OnlyRouter.selector);
        v3a.execute(address(usdg), address(weth), 1e6, abi.encode(uint24(500)), user);
    }

    function test_revert_expired() public {
        NetronaRouter.Step[] memory s = new NetronaRouter.Step[](1);
        s[0] = _swapStep(address(usdg), address(weth), 500, 0);
        NetronaRouter.Plan memory p = _plan(address(usdg), 1e6, s, 0);
        p.deadline = block.timestamp - 1;
        vm.prank(user);
        vm.expectRevert(NetronaRouter.Expired.selector);
        router.execute(p);
    }

    function test_revert_brokenChain() public {
        NetronaRouter.Step[] memory s = new NetronaRouter.Step[](2);
        s[0] = _swapStep(address(usdg), address(weth), 500, 0);
        s[1] = _swapStep(address(usdg), address(tsla), 3000, 0); // input does not match previous output
        vm.startPrank(user);
        usdg.approve(address(router), 1e6);
        vm.expectRevert(abi.encodeWithSelector(NetronaRouter.BrokenChain.selector, 1));
        router.execute(_plan(address(usdg), 1e6, s, 0));
        vm.stopPrank();
    }

    function test_revert_firstStepMustUsePlanInput() public {
        NetronaRouter.Step[] memory s = new NetronaRouter.Step[](1);
        s[0] = _swapStep(address(weth), address(usdg), 500, 0);
        vm.prank(user);
        vm.expectRevert(abi.encodeWithSelector(NetronaRouter.BrokenChain.selector, 0));
        router.execute(_plan(address(usdg), 1e6, s, 0));
    }

    function test_revert_terminalStepNotLast() public {
        NetronaRouter.Step[] memory s = new NetronaRouter.Step[](2);
        MarketParams memory mp = MarketParams(address(usdg), address(weth), address(0), address(0), 0);
        s[0] = NetronaRouter.Step(address(ma), address(usdg), address(0), 0, abi.encode(mp));
        s[1] = _swapStep(address(0), address(weth), 500, 0);
        vm.startPrank(user);
        usdg.approve(address(router), 1e6);
        vm.expectRevert(abi.encodeWithSelector(NetronaRouter.BrokenChain.selector, 0));
        router.execute(_plan(address(usdg), 1e6, s, 0));
        vm.stopPrank();
    }

    function test_revert_stepSlippage() public {
        NetronaRouter.Step[] memory s = new NetronaRouter.Step[](1);
        s[0] = _swapStep(address(usdg), address(weth), 500, 3e6);
        vm.startPrank(user);
        usdg.approve(address(router), 1e6);
        vm.expectRevert();
        router.execute(_plan(address(usdg), 1e6, s, 0));
        vm.stopPrank();
    }

    function test_revert_finalSlippage() public {
        NetronaRouter.Step[] memory s = new NetronaRouter.Step[](1);
        s[0] = _swapStep(address(usdg), address(weth), 500, 0);
        vm.startPrank(user);
        usdg.approve(address(router), 1e6);
        vm.expectRevert();
        router.execute(_plan(address(usdg), 1e6, s, 2e6));
        vm.stopPrank();
    }

    function test_revert_noPool() public {
        NetronaRouter.Step[] memory s = new NetronaRouter.Step[](1);
        s[0] = _swapStep(address(usdg), address(weth), 10000, 0);
        vm.startPrank(user);
        usdg.approve(address(router), 1e6);
        vm.expectRevert(UniswapV3Adapter.NoPool.selector);
        router.execute(_plan(address(usdg), 1e6, s, 0));
        vm.stopPrank();
    }

    function test_revert_vaultAssetMismatch() public {
        NetronaRouter.Step[] memory s = new NetronaRouter.Step[](1);
        s[0] = NetronaRouter.Step(address(va), address(weth), address(vault), 0, "");
        weth.mint(user, 1e18);
        vm.startPrank(user);
        weth.approve(address(router), 1e18);
        vm.expectRevert(AdapterBase.Unsupported.selector);
        router.execute(_plan(address(weth), 1e18, s, 0));
        vm.stopPrank();
    }

    function test_revert_morphoLoanTokenMismatch() public {
        NetronaRouter.Step[] memory s = new NetronaRouter.Step[](1);
        MarketParams memory mp = MarketParams(address(weth), address(usdg), address(0), address(0), 0);
        s[0] = NetronaRouter.Step(address(ma), address(usdg), address(0), 0, abi.encode(mp));
        vm.startPrank(user);
        usdg.approve(address(router), 1e6);
        vm.expectRevert(AdapterBase.Unsupported.selector);
        router.execute(_plan(address(usdg), 1e6, s, 0));
        vm.stopPrank();
    }

    function test_revert_feeOnTransferInput() public {
        FeeToken ft = new FeeToken();
        ft.mint(user, 100e18);
        NetronaRouter.Step[] memory s = new NetronaRouter.Step[](1);
        s[0] = _swapStep(address(ft), address(weth), 500, 0);
        vm.startPrank(user);
        ft.approve(address(router), 100e18);
        vm.expectRevert(NetronaRouter.TransferAmountMismatch.selector);
        router.execute(_plan(address(ft), 100e18, s, 0));
        vm.stopPrank();
    }

    function test_revert_ethWithWrongToken() public {
        NetronaRouter.Step[] memory s = new NetronaRouter.Step[](1);
        s[0] = _swapStep(address(usdg), address(weth), 500, 0);
        vm.prank(user);
        vm.expectRevert(NetronaRouter.BadValue.selector);
        router.execute{value: 1 ether}(_plan(address(usdg), 1 ether, s, 0));
    }

    function test_revert_ethAmountMismatch() public {
        NetronaRouter.Step[] memory s = new NetronaRouter.Step[](1);
        s[0] = _swapStep(address(weth), address(usdg), 500, 0);
        factory.setPool(address(weth), address(usdg), 500, address(0x1));
        vm.prank(user);
        vm.expectRevert(NetronaRouter.BadValue.selector);
        router.execute{value: 1 ether}(_plan(address(weth), 2 ether, s, 0));
    }

    function test_revert_tooManySteps() public {
        NetronaRouter.Step[] memory s = new NetronaRouter.Step[](9);
        vm.prank(user);
        vm.expectRevert(NetronaRouter.BadSteps.selector);
        router.execute(_plan(address(usdg), 1e6, s, 0));
    }

    function test_revert_paused() public {
        vm.prank(owner);
        router.pause();
        NetronaRouter.Step[] memory s = new NetronaRouter.Step[](1);
        s[0] = _swapStep(address(usdg), address(weth), 500, 0);
        vm.prank(user);
        vm.expectRevert(Pausable.EnforcedPause.selector);
        router.execute(_plan(address(usdg), 1e6, s, 0));
    }

    function test_revert_directEthTransfer() public {
        vm.prank(user);
        (bool ok,) = address(router).call{value: 1}("");
        assertFalse(ok);
    }

    // ---------------------------------------------------------------- admin

    function test_onlyOwnerAdmin() public {
        vm.startPrank(user);
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, user));
        router.setAdapter(address(0x1234), true);
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, user));
        router.setFee(5, user);
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, user));
        router.pause();
        vm.stopPrank();
    }

    function test_feeCap() public {
        vm.prank(owner);
        vm.expectRevert(NetronaRouter.FeeTooHigh.selector);
        router.setFee(51, feeTo);
    }

    function test_ownershipTwoStep() public {
        vm.prank(owner);
        router.transferOwnership(user);
        assertEq(router.owner(), owner);
        vm.prank(user);
        router.acceptOwnership();
        assertEq(router.owner(), user);
    }

    // ---------------------------------------------------------------- fuzz

    function testFuzz_conservation(uint96 amountRaw, uint16 feeBps) public {
        uint256 amount = bound(uint256(amountRaw), 1, 1_000_000e6);
        feeBps = uint16(bound(feeBps, 0, 50));
        vm.prank(owner);
        router.setFee(feeBps, feeTo);
        NetronaRouter.Step[] memory s = new NetronaRouter.Step[](2);
        s[0] = _swapStep(address(usdg), address(weth), 500, 0);
        s[1] = NetronaRouter.Step(address(va), address(weth), address(vault), 0, "");
        // vault asset is USDG, so use a WETH vault for this path
        MockVault wv = new MockVault(IERC20(address(weth)));
        s[1].tokenOut = address(wv);
        uint256 before = usdg.balanceOf(user);
        vm.startPrank(user);
        usdg.approve(address(router), amount);
        uint256 out = router.execute(_plan(address(usdg), amount, s, 0));
        vm.stopPrank();
        uint256 fee = amount * feeBps / 10_000;
        assertEq(before - usdg.balanceOf(user), amount);
        assertEq(usdg.balanceOf(feeTo), fee);
        assertEq(wv.balanceOf(user), out);
        assertEq(out, (amount - fee) * 2);
        assertEq(weth.balanceOf(address(router)), 0);
        assertEq(wv.balanceOf(address(router)), 0);
        assertEq(usdg.balanceOf(address(router)), 0);
    }
}
