// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Test, console2} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {NetronaRouter} from "../src/NetronaRouter.sol";
import {ISwapRouter02} from "../src/interfaces/External.sol";
import {DeltaVaultAdapter, IDeltaVaultFactory} from "../src/adapters/DeltaVaultAdapter.sol";
import {Deploy} from "../script/Deploy.s.sol";
import {Rh} from "../script/Addresses.sol";

interface IFarmView {
    function balances(address) external view returns (uint256);
    function unstake(uint256) external;
}

interface IVaultView {
    function farm() external view returns (address);
    function totalSupply() external view returns (uint256);
}

/// Delta stake vaults on a fork of Robinhood Chain. Runs only with FORK_URL set; nothing is broadcast.
/// The WETH/NVDA 0.3% vault is the one Netrona lists (docs/DECISIONS.md, Made, "Delta stakes").
contract ForkDeltaTest is Test {
    address constant FACTORY = 0x68EDc4948F60D21c4a7Dcbb8Ed4500cE6D0b153c;
    address constant VAULT = 0xfF737c78f1Ee4667019FE1D09607C0C1f2d44B2F; // DELTA-LP WETH/NVDA 0.3%
    address constant NVDA = 0xd0601CE157Db5bdC3162BbaC2a2C8aF5320D9EEC;
    address constant OTHER_VAULT = 0x1017e0c80Fcd54B82B7e6cF2Fe45a00a3acf9a5A; // WETH/DELTA, a real Delta vault
    address constant STEAKHOUSE_USDG = 0xBeEff033F34C046626B8D0A041844C5d1A5409dd; // Steakhouse USDG, an ERC-4626 vault, not Delta
    uint256 constant HALF = 0.5007e18; // about 1 / (2 - 0.3%) of the input is swapped

    NetronaRouter router;
    DeltaVaultAdapter delta;
    Deploy.Out o;
    address user = address(0xC0FFEE);
    address farm;
    bool live;

    function setUp() public {
        string memory url = vm.envOr("FORK_URL", string(""));
        if (bytes(url).length == 0) return;
        vm.createSelectFork(url);
        live = true;
        Deploy d = new Deploy();
        o = d.deployAll(address(d), 10, address(0xFEE));
        router = o.router;
        delta = new DeltaVaultAdapter(
            address(router), IDeltaVaultFactory(FACTORY), ISwapRouter02(Rh.UNI_V3_SWAP_ROUTER02)
        );
        vm.prank(address(d));
        router.setAdapter(address(delta), true);
        farm = IVaultView(VAULT).farm();
        vm.deal(user, 10 ether);
    }

    function _plan(address tin, uint256 amt, NetronaRouter.Step[] memory s, uint256 minOut)
        internal
        view
        returns (NetronaRouter.Plan memory)
    {
        return NetronaRouter.Plan(tin, amt, s, user, minOut, block.timestamp + 600, false);
    }

    function _stepIn(address tokenIn, uint256 swapWad, uint256 minShares)
        internal
        view
        returns (NetronaRouter.Step memory)
    {
        return NetronaRouter.Step(address(delta), tokenIn, address(0), 0, abi.encode(VAULT, swapWad, minShares));
    }

    function _empty() internal view {
        address[4] memory ts = [Rh.WETH, NVDA, VAULT, Rh.USDG];
        for (uint256 i; i < ts.length; ++i) {
            assertEq(IERC20(ts[i]).balanceOf(address(router)), 0, "router keeps nothing");
            assertEq(IERC20(ts[i]).balanceOf(address(delta)), 0, "adapter keeps nothing");
            assertEq(IERC20(ts[i]).allowance(address(delta), VAULT), 0, "vault approval cleared");
            assertEq(IERC20(ts[i]).allowance(address(delta), farm), 0, "farm approval cleared");
            assertEq(IERC20(ts[i]).allowance(address(delta), Rh.UNI_V3_SWAP_ROUTER02), 0, "swap approval cleared");
        }
        assertEq(address(delta).balance, 0);
    }

    function _depositEth(uint256 amount) internal returns (uint256 staked) {
        NetronaRouter.Step[] memory s = new NetronaRouter.Step[](1);
        s[0] = _stepIn(Rh.WETH, HALF, 1);
        vm.prank(user);
        router.execute{value: amount}(_plan(Rh.WETH, amount, s, 0));
        staked = IFarmView(farm).balances(user);
    }

    function test_fork_ethIntoDeltaStakedForTheUser() public {
        if (!live) return;
        uint256 vaultNvda = IERC20(NVDA).balanceOf(VAULT);
        uint256 vaultWeth = IERC20(Rh.WETH).balanceOf(VAULT);
        uint256 supply = IVaultView(VAULT).totalSupply();
        uint256 ethBefore = user.balance;
        uint256 staked = _depositEth(0.01 ether);
        console2.log("shares staked for the user from 0.01 ETH", staked);
        console2.log("vault supply before", supply);
        assertGt(staked, 0);
        assertEq(IERC20(VAULT).balanceOf(user), 0, "shares go to the farm, not the wallet");
        console2.log("WETH refunded to the payer", IERC20(Rh.WETH).balanceOf(user));
        console2.log("NVDA left to the user", IERC20(NVDA).balanceOf(user));
        assertEq(ethBefore - user.balance, 0.01 ether);
        // the vault keeps no more than a few wei of what the adapter sent
        assertLe(IERC20(NVDA).balanceOf(VAULT), vaultNvda + 1e9, "vault kept NVDA");
        assertLe(IERC20(Rh.WETH).balanceOf(VAULT), vaultWeth + 1e9, "vault kept WETH");
        _empty();
    }

    function test_fork_usdgThroughWethIntoDelta() public {
        if (!live) return;
        deal(Rh.USDG, user, 20e6);
        NetronaRouter.Step[] memory s = new NetronaRouter.Step[](2);
        s[0] = NetronaRouter.Step(address(o.uniswapV3), Rh.USDG, Rh.WETH, 1, abi.encode(uint24(500)));
        s[1] = _stepIn(Rh.WETH, HALF, 1);
        vm.startPrank(user);
        IERC20(Rh.USDG).approve(address(router), 10e6);
        router.execute(_plan(Rh.USDG, 10e6, s, 0));
        vm.stopPrank();
        uint256 staked = IFarmView(farm).balances(user);
        console2.log("shares staked for 10 USDG (USDG > WETH on V3, then Delta)", staked);
        assertGt(staked, 0);
        _empty();
    }

    function test_fork_nvdaIntoDelta() public {
        if (!live) return;
        deal(NVDA, user, 0.1e18);
        NetronaRouter.Step[] memory s = new NetronaRouter.Step[](1);
        s[0] = _stepIn(NVDA, HALF, 1);
        vm.startPrank(user);
        IERC20(NVDA).approve(address(router), 0.1e18);
        router.execute(_plan(NVDA, 0.1e18, s, 0));
        vm.stopPrank();
        uint256 staked = IFarmView(farm).balances(user);
        console2.log("shares staked for 0.1 NVDA", staked);
        assertGt(staked, 0);
        _empty();
    }

    function test_fork_withdrawToWethAndToNvda() public {
        if (!live) return;
        uint256 staked = _depositEth(0.01 ether);
        vm.startPrank(user);
        IFarmView(farm).unstake(staked);
        assertEq(IERC20(VAULT).balanceOf(user), staked);
        uint256 half = staked / 2;
        IERC20(VAULT).approve(address(router), staked);
        NetronaRouter.Step[] memory s = new NetronaRouter.Step[](1);
        s[0] = NetronaRouter.Step(address(delta), VAULT, Rh.WETH, 1, abi.encode(VAULT, uint256(0), uint256(0)));
        uint256 wethBefore = IERC20(Rh.WETH).balanceOf(user);
        uint256 weth = router.execute(_plan(VAULT, half, s, 1));
        console2.log("WETH back for half of the shares", weth);
        assertEq(IERC20(Rh.WETH).balanceOf(user) - wethBefore, weth);
        assertGt(weth, 0.0045 ether, "about half of 0.01 ETH less two pool fees");
        s[0] = NetronaRouter.Step(address(delta), VAULT, NVDA, 1, abi.encode(VAULT, uint256(0), uint256(0)));
        uint256 nvdaBefore = IERC20(NVDA).balanceOf(user);
        uint256 nvda = router.execute(_plan(VAULT, staked - half, s, 1));
        vm.stopPrank();
        console2.log("NVDA back for the other half", nvda);
        assertEq(IERC20(NVDA).balanceOf(user) - nvdaBefore, nvda);
        assertGt(nvda, 0);
        assertEq(IERC20(VAULT).balanceOf(user), 0);
        _empty();
    }

    function test_fork_minimumSharesHolds() public {
        if (!live) return;
        NetronaRouter.Step[] memory s = new NetronaRouter.Step[](1);
        s[0] = _stepIn(Rh.WETH, HALF, type(uint128).max);
        vm.prank(user);
        vm.expectRevert();
        router.execute{value: 0.001 ether}(_plan(Rh.WETH, 0.001 ether, s, 0));
    }

    function test_fork_refusesWhatIsNotADeltaVault() public {
        if (!live) return;
        NetronaRouter.Step[] memory s = new NetronaRouter.Step[](1);
        // an ERC-4626 vault is not listed by the Delta factory
        s[0] = NetronaRouter.Step(address(delta), Rh.WETH, address(0), 0, abi.encode(STEAKHOUSE_USDG, HALF, uint256(1)));
        vm.prank(user);
        vm.expectRevert(DeltaVaultAdapter.NotDeltaVault.selector);
        router.execute{value: 0.001 ether}(_plan(Rh.WETH, 0.001 ether, s, 0));
        // a plain account
        s[0] = NetronaRouter.Step(address(delta), Rh.WETH, address(0), 0, abi.encode(user, HALF, uint256(1)));
        vm.prank(user);
        vm.expectRevert(DeltaVaultAdapter.NotDeltaVault.selector);
        router.execute{value: 0.001 ether}(_plan(Rh.WETH, 0.001 ether, s, 0));
        // a token that is not one of the vault's two
        deal(Rh.USDG, user, 1e6);
        s[0] = _stepIn(Rh.USDG, HALF, 1);
        vm.startPrank(user);
        IERC20(Rh.USDG).approve(address(router), 1e6);
        vm.expectRevert(DeltaVaultAdapter.NotVaultToken.selector);
        router.execute(_plan(Rh.USDG, 1e6, s, 0));
        vm.stopPrank();
        // a withdraw whose data names another Delta vault than the shares sent
        uint256 staked = _depositEth(0.002 ether);
        vm.startPrank(user);
        IFarmView(farm).unstake(staked);
        IERC20(VAULT).approve(address(router), staked);
        s[0] = NetronaRouter.Step(address(delta), VAULT, Rh.WETH, 1, abi.encode(OTHER_VAULT, uint256(0), uint256(0)));
        vm.expectRevert(DeltaVaultAdapter.NotDeltaVault.selector);
        router.execute(_plan(VAULT, staked, s, 1));
        vm.stopPrank();
        // a swap share above 100%
        s[0] = _stepIn(Rh.WETH, 1e18 + 1, 1);
        vm.prank(user);
        vm.expectRevert(DeltaVaultAdapter.BadSwapShare.selector);
        router.execute{value: 0.001 ether}(_plan(Rh.WETH, 0.001 ether, s, 0));
        // only the router calls the adapter
        vm.expectRevert();
        delta.execute(Rh.WETH, address(0), 1, abi.encode(VAULT, HALF, uint256(1)), user);
    }
}
