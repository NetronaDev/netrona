// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Test, console2} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IERC4626} from "@openzeppelin/contracts/interfaces/IERC4626.sol";
import {NetronaRouter} from "../src/NetronaRouter.sol";
import {MarketParams, PoolKey} from "../src/interfaces/External.sol";
import {UniswapV4Adapter} from "../src/adapters/UniswapV4Adapter.sol";
import {Deploy} from "../script/Deploy.s.sol";
import {Rh} from "../script/Addresses.sol";

/// Runs only with FORK_URL set (a 4663 RPC, e.g. the local DoH proxy `node scripts/rpc-proxy.mjs`).
/// Real Uniswap V3, WETH, USDG and a real Morpho vault; nothing is broadcast.
contract ForkTest is Test {
    // Morpho Vault V2 with USDG as asset, found by the discovery engine (VaultV2Factory logs).
    address constant VAULT = 0x8c258F25fc6fBe3f01ccC828E2C3840A46a4a9A2;

    NetronaRouter router;
    Deploy.Out o;
    address user = address(0xC0FFEE);
    bool live;

    function setUp() public {
        string memory url = vm.envOr("FORK_URL", string(""));
        if (bytes(url).length == 0) return;
        vm.createSelectFork(url);
        live = true;
        Deploy d = new Deploy();
        o = d.deployAll(address(d), 10, address(0xFEE)); // the helper contract sends the admin calls on a fork
        router = o.router;
        vm.deal(user, 10 ether);
    }

    function _plan(address tin, uint256 amt, NetronaRouter.Step[] memory s, uint256 minOut)
        internal
        view
        returns (NetronaRouter.Plan memory)
    {
        return NetronaRouter.Plan(tin, amt, s, user, minOut, block.timestamp + 600, false);
    }

    function test_fork_ethToUsdgViaUniswapThenMorphoVault() public {
        if (!live) return;
        NetronaRouter.Step[] memory s = new NetronaRouter.Step[](2);
        s[0] = NetronaRouter.Step(address(o.uniswapV3), Rh.WETH, Rh.USDG, 1, abi.encode(uint24(500)));
        s[1] = NetronaRouter.Step(address(o.erc4626), Rh.USDG, VAULT, 1, "");
        vm.prank(user);
        uint256 shares = router.execute{value: 0.05 ether}(_plan(Rh.WETH, 0.05 ether, s, 1));
        uint256 assets = IERC4626(VAULT).convertToAssets(shares);
        console2.log("vault shares", shares);
        console2.log("USDG value of shares (6 dp)", assets);
        assertEq(IERC20(VAULT).balanceOf(user), shares);
        assertGt(assets, 0);
        assertEq(IERC20(Rh.USDG).balanceOf(address(router)), 0);
        assertEq(IERC20(Rh.WETH).balanceOf(address(router)), 0);
        assertEq(IERC20(Rh.WETH).balanceOf(address(0xFEE)), 0.05 ether * 10 / 10_000);
    }

    function test_fork_vaultRoundTrip() public {
        if (!live) return;
        deal(Rh.USDG, user, 100e6);
        NetronaRouter.Step[] memory s = new NetronaRouter.Step[](1);
        s[0] = NetronaRouter.Step(address(o.erc4626), Rh.USDG, VAULT, 1, "");
        vm.startPrank(user);
        IERC20(Rh.USDG).approve(address(router), 100e6);
        uint256 shares = router.execute(_plan(Rh.USDG, 100e6, s, 1));
        // redeem back to USDG then swap to native ETH
        NetronaRouter.Step[] memory r = new NetronaRouter.Step[](2);
        r[0] = NetronaRouter.Step(address(o.erc4626), VAULT, Rh.USDG, 1, "");
        r[1] = NetronaRouter.Step(address(o.uniswapV3), Rh.USDG, Rh.WETH, 1, abi.encode(uint24(500)));
        IERC20(VAULT).approve(address(router), shares);
        NetronaRouter.Plan memory p = _plan(VAULT, shares, r, 1);
        p.unwrapEth = true;
        uint256 ethBefore = user.balance;
        uint256 out = router.execute(p);
        vm.stopPrank();
        assertEq(user.balance - ethBefore, out);
        assertEq(IERC20(VAULT).balanceOf(address(router)), 0);
    }

    /// ETH -> Uniswap V3 -> USDG -> supplied to the largest funded USDG market on Morpho Blue (USDe collateral).
    function test_fork_ethToUsdgThenMorphoSupply() public {
        if (!live) return;
        MarketParams memory mp = MarketParams({
            loanToken: Rh.USDG,
            collateralToken: 0x5d3a1Ff2b6BAb83b63cd9AD0787074081a52ef34,
            oracle: 0xE64849bd4AD03DfaBbe02bb521de19997a19055f,
            irm: 0x2BD3d5965B26B51814AC95127B2b80dD6CcC0fa1,
            lltv: 915000000000000000
        });
        bytes32 id = keccak256(abi.encode(mp));
        assertEq(id, 0xc845da65a020ddca5f132efa8fea79676d8edfdea504226a4c01e7a9e34cddd6);
        NetronaRouter.Step[] memory s = new NetronaRouter.Step[](2);
        s[0] = NetronaRouter.Step(address(o.uniswapV3), Rh.WETH, Rh.USDG, 1, abi.encode(uint24(500)));
        s[1] = NetronaRouter.Step(address(o.morphoBlue), Rh.USDG, address(0), 0, abi.encode(mp));
        vm.prank(user);
        router.execute{value: 0.02 ether}(_plan(Rh.WETH, 0.02 ether, s, 0));
        (bool ok, bytes memory ret) = Rh.MORPHO_BLUE.staticcall(abi.encodeWithSignature("position(bytes32,address)", id, user));
        assertTrue(ok);
        (uint256 supplyShares,,) = abi.decode(ret, (uint256, uint128, uint128));
        console2.log("Morpho supply shares credited to user", supplyShares);
        assertGt(supplyShares, 0);
        assertEq(IERC20(Rh.USDG).balanceOf(address(router)), 0);
        assertEq(IERC20(Rh.USDG).balanceOf(address(o.morphoBlue)), 0);
    }

    // ------------------------------------------------------------ Uniswap V4 (hook-free pools through the PoolManager)
    address constant AAPL = 0xaF3D76f1834A1d425780943C99Ea8A608f8a93f9;

    function test_fork_usdgToAaplViaUniswapV4() public {
        if (!live) return;
        deal(Rh.USDG, user, 50e6);
        PoolKey memory key = PoolKey(Rh.USDG, AAPL, 3000, 60, address(0));
        NetronaRouter.Step[] memory s = new NetronaRouter.Step[](1);
        s[0] = NetronaRouter.Step(address(o.uniswapV4), Rh.USDG, AAPL, 1, abi.encode(key));
        vm.startPrank(user);
        IERC20(Rh.USDG).approve(address(router), 25e6);
        uint256 out = router.execute(_plan(Rh.USDG, 25e6, s, 1));
        vm.stopPrank();
        console2.log("AAPL out from Uniswap V4 for 25 USDG", out);
        assertGt(out, 0);
        assertEq(IERC20(AAPL).balanceOf(user), out);
        assertEq(IERC20(Rh.USDG).balanceOf(user), 25e6);
        assertEq(IERC20(Rh.USDG).balanceOf(address(router)), 0);
        assertEq(IERC20(AAPL).balanceOf(address(router)), 0);
        assertEq(IERC20(Rh.USDG).balanceOf(address(o.uniswapV4)), 0);
        assertEq(IERC20(AAPL).balanceOf(address(o.uniswapV4)), 0);
    }

    function test_fork_v4RefusesHookedPoolsAndOutsiders() public {
        if (!live) return;
        deal(Rh.USDG, user, 10e6);
        PoolKey memory key = PoolKey(Rh.USDG, AAPL, 3000, 60, address(0xBEEF));
        NetronaRouter.Step[] memory s = new NetronaRouter.Step[](1);
        s[0] = NetronaRouter.Step(address(o.uniswapV4), Rh.USDG, AAPL, 1, abi.encode(key));
        vm.startPrank(user);
        IERC20(Rh.USDG).approve(address(router), 10e6);
        vm.expectRevert(UniswapV4Adapter.HookedPool.selector);
        router.execute(_plan(Rh.USDG, 10e6, s, 1));
        vm.stopPrank();
        // nobody but the PoolManager can enter the callback, and nobody but the router can call execute
        vm.expectRevert(UniswapV4Adapter.NotPoolManager.selector);
        o.uniswapV4.unlockCallback(abi.encode(key, true, uint256(1)));
        vm.expectRevert();
        o.uniswapV4.execute(Rh.USDG, AAPL, 1, abi.encode(PoolKey(Rh.USDG, AAPL, 3000, 60, address(0))), user);
    }
}
