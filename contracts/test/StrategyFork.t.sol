// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Test} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IERC4626} from "@openzeppelin/contracts/interfaces/IERC4626.sol";
import {NetronaStrategyFactory} from "../src/features/NetronaStrategyFactory.sol";
import {NetronaStrategyVault} from "../src/features/NetronaStrategyVault.sol";
import {ICuratedList, INetronaRegistryView} from "../src/features/IFeatureExternal.sol";

/// Runs only with FORK_URL set (a 4663 RPC). A Strategy Vault over two real curated Morpho Vault V2 vaults, which
/// report 0 from every max function, must still invest every deposit and pay it back. Nothing is broadcast.
contract StrategyForkTest is Test {
    address constant REGISTRY = 0x2FE0bEE0A2e32350a04FecB61Ba5FedAd625d633;
    address constant CURATED = 0xa2dfeec984E5909300e6b09313024DDa5877081b;
    address constant USDG = 0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168;
    address constant STEAKHOUSE = 0xBeEff033F34C046626B8D0A041844C5d1A5409dd;
    address constant MEV = 0x9e3a02c5b5AF0844E3DcD62c388db6cb89E7aACE;
    address constant USDG_HOLDER = 0x9D53d5E3bd5E8d4Cbfa6DB1ca238AEA02E651010; // Morpho Blue
    address author = address(0xA07);
    address alice = address(0xA11CE);
    bool live;

    function setUp() public {
        string memory url = vm.envOr("FORK_URL", string(""));
        if (bytes(url).length == 0) return;
        vm.createSelectFork(url);
        live = true;
    }

    function test_realMorphoVaultsTakeAndReturnEveryDeposit() public {
        if (!live) return;
        assertEq(IERC4626(STEAKHOUSE).maxDeposit(address(this)), 0, "Morpho Vault V2 reports 0");
        NetronaStrategyFactory factory = new NetronaStrategyFactory(INetronaRegistryView(REGISTRY), ICuratedList(CURATED));
        vm.prank(author);
        (bool ok, bytes memory ret) = REGISTRY.call(abi.encodeWithSignature("publishWorkflow(string,uint256)", '{"spec":"netrona.workflow/1","name":"fork"}', uint256(0)));
        assertTrue(ok);
        uint256 wid = abi.decode(ret, (uint256));
        address[] memory ts = new address[](2);
        ts[0] = STEAKHOUSE;
        ts[1] = MEV;
        uint16[] memory ws = new uint16[](2);
        ws[0] = 5_000;
        ws[1] = 5_000;
        vm.prank(author);
        NetronaStrategyVault v = NetronaStrategyVault(factory.create(wid, IERC20(USDG), ts, ws, 0, "Fork Split", "fk"));

        uint256 amt = 50e6;
        vm.prank(USDG_HOLDER);
        IERC20(USDG).transfer(alice, amt);
        vm.startPrank(alice);
        IERC20(USDG).approve(address(v), amt);
        v.deposit(amt, alice);
        vm.stopPrank();

        assertLe(IERC20(USDG).balanceOf(address(v)), 2, "deposit is invested, not left idle");
        assertGt(IERC4626(STEAKHOUSE).balanceOf(address(v)), 0);
        assertGt(IERC4626(MEV).balanceOf(address(v)), 0);
        assertApproxEqAbs(v.totalAssets(), amt, 4);

        vm.warp(block.timestamp + 1 days);
        uint256 shares = v.balanceOf(alice);
        vm.prank(alice);
        uint256 back = v.redeem(shares, alice, alice);
        assertGe(back + 6, amt, "the deposit comes back, less target rounding");
        assertEq(IERC20(USDG).balanceOf(alice), back);
        uint256 dust = IERC4626(STEAKHOUSE).previewRedeem(IERC4626(STEAKHOUSE).balanceOf(address(v)))
            + IERC4626(MEV).previewRedeem(IERC4626(MEV).balanceOf(address(v)));
        assertLe(dust, 4, "only rounding dust stays in the targets");
    }
}
