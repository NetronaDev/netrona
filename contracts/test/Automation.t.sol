// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Test} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {NetronaRouter} from "../src/NetronaRouter.sol";
import {NetronaAutomation} from "../src/NetronaAutomation.sol";
import {NetronaRegistry} from "../src/NetronaRegistry.sol";
import {ERC4626Adapter} from "../src/adapters/ERC4626Adapter.sol";
import {UniswapV3Adapter} from "../src/adapters/UniswapV3Adapter.sol";
import {IWETH9, ISwapRouter02, IUniswapV3Factory} from "../src/interfaces/External.sol";
import "./mocks/Mocks.sol";

contract AutomationTest is Test {
    NetronaRouter router;
    NetronaAutomation auto_;
    MockWETH weth;
    MockERC20 usdg;
    MockVault vault;
    MockSwapRouter02 v3;
    MockV3Factory factory;
    ERC4626Adapter va;
    UniswapV3Adapter v3a;

    address owner = address(0xA11CE);
    address feeTo = address(0xFEE);
    address user = address(0xB0B);
    address keeper = address(0xCAFE);

    function setUp() public {
        vm.warp(1_000_000);
        weth = new MockWETH();
        usdg = new MockERC20("USDG", "USDG", 6);
        router = new NetronaRouter(owner, IWETH9(address(weth)), 10, feeTo);
        vault = new MockVault(IERC20(address(usdg)));
        va = new ERC4626Adapter(address(router));
        v3 = new MockSwapRouter02();
        factory = new MockV3Factory();
        factory.setPool(address(usdg), address(weth), 500, address(0x1));
        v3a = new UniswapV3Adapter(address(router), ISwapRouter02(address(v3)), IUniswapV3Factory(address(factory)));
        vm.startPrank(owner);
        router.setAdapter(address(va), true);
        router.setAdapter(address(v3a), true);
        vm.stopPrank();
        auto_ = new NetronaAutomation(owner, router);
        usdg.mint(user, 1_000e6);
    }

    function _vaultSteps() internal view returns (NetronaRouter.Step[] memory s) {
        s = new NetronaRouter.Step[](1);
        s[0] = NetronaRouter.Step(address(va), address(usdg), address(vault), 0, "");
    }

    function _params(uint256 amount, uint256 minOut, uint32 runs) internal view returns (NetronaAutomation.RuleParams memory) {
        return NetronaAutomation.RuleParams({
            tokenIn: address(usdg),
            amountPerRun: amount,
            minOutPerRun: minOut,
            maxRuns: runs,
            interval: 3600,
            start: 0,
            expiry: uint64(block.timestamp + 30 days),
            unwrapEth: false
        });
    }

    function _create(uint256 amount, uint256 minOut, uint32 runs) internal returns (uint256 id) {
        vm.startPrank(user);
        usdg.approve(address(auto_), amount * runs);
        id = auto_.createRule(_params(amount, minOut, runs), _vaultSteps());
        vm.stopPrank();
    }

    function test_runsOnScheduleAndPaysTheOwner() public {
        uint256 id = _create(10e6, 9e6, 3);
        vm.prank(keeper);
        uint256 out = auto_.run(id, _vaultSteps());
        assertEq(out, 9.99e6, "10 USDG minus the 0.1% router fee");
        assertEq(vault.balanceOf(user), 9.99e6);
        assertEq(vault.balanceOf(keeper), 0);
        assertEq(usdg.balanceOf(address(auto_)), 0, "automation keeps nothing");
        assertEq(usdg.balanceOf(address(router)), 0, "router keeps nothing");
        assertEq(usdg.allowance(address(auto_), address(router)), 0, "approval cleared");
        assertEq(usdg.allowance(user, address(auto_)), 20e6, "budget left for two runs");

        uint256 t = 1_000_000;
        vm.expectRevert(abi.encodeWithSelector(NetronaAutomation.NotDue.selector, t + 3600));
        auto_.run(id, _vaultSteps());

        vm.warp(t + 3600);
        auto_.run(id, _vaultSteps());
        vm.warp(t + 7200);
        auto_.run(id, _vaultSteps());
        vm.warp(t + 10_800);
        vm.expectRevert(NetronaAutomation.Inactive.selector);
        auto_.run(id, _vaultSteps());
        assertEq(usdg.allowance(user, address(auto_)), 0, "exact budget used up");
    }

    function test_rejectsAnyOtherRoute() public {
        uint256 id = _create(10e6, 9e6, 1);
        NetronaRouter.Step[] memory s = _vaultSteps();
        s[0].minOut = 1; // any byte changed
        vm.expectRevert(NetronaAutomation.WrongRoute.selector);
        auto_.run(id, s);
    }

    function test_priceFloorBlocksABadRun() public {
        uint256 id = _create(10e6, 10e6, 1); // floor above what the route returns after the fee
        vm.expectRevert(abi.encodeWithSelector(NetronaRouter.FinalSlippage.selector, 9.99e6, 10e6));
        auto_.run(id, _vaultSteps());
        assertEq(usdg.balanceOf(user), 1_000e6, "nothing moved");
    }

    function test_swapRouteRespectsTheFloor() public {
        // USDG -> WETH at the mock's rate
        NetronaRouter.Step[] memory s = new NetronaRouter.Step[](1);
        s[0] = NetronaRouter.Step(address(v3a), address(usdg), address(weth), 0, abi.encode(uint24(500)));
        weth.mint(address(v3), 100 ether);
        v3.setRate(1e12, 4000); // 4000 USDG per WETH, 6 to 18 decimals
        vm.startPrank(user);
        usdg.approve(address(auto_), 40e6);
        NetronaAutomation.RuleParams memory p = _params(40e6, 0.0099 ether, 1);
        uint256 id = auto_.createRule(p, s);
        vm.stopPrank();
        uint256 out = auto_.run(id, s);
        assertEq(weth.balanceOf(user), out);
        assertGe(out, 0.0099 ether);
    }

    function test_ownerCancelsEvenWhenPaused() public {
        uint256 id = _create(10e6, 9e6, 3);
        vm.prank(owner);
        auto_.pause();
        vm.expectRevert();
        auto_.run(id, _vaultSteps());
        vm.prank(keeper);
        vm.expectRevert(NetronaAutomation.NotOwner.selector);
        auto_.cancelRule(id);
        vm.prank(user);
        auto_.cancelRule(id);
        vm.prank(owner);
        auto_.unpause();
        vm.expectRevert(NetronaAutomation.Inactive.selector);
        auto_.run(id, _vaultSteps());
    }

    function test_expiryStopsRuns() public {
        uint256 id = _create(10e6, 9e6, 3);
        vm.warp(block.timestamp + 31 days);
        vm.expectRevert(NetronaAutomation.Expired.selector);
        auto_.run(id, _vaultSteps());
    }

    function test_createChecksTheRoute() public {
        NetronaRouter.Step[] memory s = _vaultSteps();
        s[0].adapter = address(0xBAD);
        vm.prank(user);
        vm.expectRevert(abi.encodeWithSelector(NetronaAutomation.UnknownAdapter.selector, address(0xBAD)));
        auto_.createRule(_params(10e6, 9e6, 1), s);

        s = _vaultSteps();
        s[0].tokenIn = address(weth);
        vm.prank(user);
        vm.expectRevert(NetronaAutomation.BadSteps.selector);
        auto_.createRule(_params(10e6, 9e6, 1), s);

        vm.prank(user);
        vm.expectRevert(NetronaAutomation.BadParams.selector);
        auto_.createRule(_params(10e6, 0, 1), _vaultSteps()); // no price floor
    }

    function test_noAllowanceMeansNoRun() public {
        vm.prank(user);
        uint256 id = auto_.createRule(_params(10e6, 9e6, 1), _vaultSteps());
        vm.expectRevert();
        auto_.run(id, _vaultSteps());
    }

    function testFuzz_runNeverLeavesFunds(uint96 amount) public {
        vm.assume(amount >= 1e4 && amount <= 1_000e6);
        uint256 id = _create(amount, 1, 1);
        auto_.run(id, _vaultSteps());
        assertEq(usdg.balanceOf(address(auto_)), 0);
        assertEq(usdg.balanceOf(address(router)), 0);
        assertEq(vault.balanceOf(address(auto_)), 0);
    }
}

contract RegistryTest is Test {
    NetronaRegistry reg;
    address owner = address(0xA11CE);
    address alice = address(0xA1);
    address bob = address(0xB2);
    MockERC20 someContract;

    function setUp() public {
        reg = new NetronaRegistry(owner);
        someContract = new MockERC20("X", "X", 18);
    }

    function test_publishForkAndWithdraw() public {
        vm.prank(alice);
        uint256 a = reg.publishWorkflow('{"spec":"netrona.workflow/1"}', 0);
        vm.prank(bob);
        uint256 b = reg.publishWorkflow('{"spec":"netrona.workflow/1","name":"fork"}', a);
        assertEq(b, 2);
        vm.prank(bob);
        vm.expectRevert(NetronaRegistry.NotAuthor.selector);
        reg.withdrawWorkflow(a);
        vm.prank(alice);
        reg.withdrawWorkflow(a);
        (,, bool withdrawn,) = reg.workflows(a);
        assertTrue(withdrawn);
    }

    function test_publishLimits() public {
        vm.expectRevert(NetronaRegistry.EmptySpec.selector);
        reg.publishWorkflow("", 0);
        vm.expectRevert(NetronaRegistry.UnknownWorkflow.selector);
        reg.publishWorkflow("{}", 5);
        vm.expectRevert(NetronaRegistry.SpecTooLarge.selector);
        reg.publishWorkflow(string(new bytes(16_385)), 0);
    }

    function test_adapterTiers() public {
        vm.prank(alice);
        reg.submitAdapter(address(someContract), "my-dex", "https://example.org/adapter");
        (address sub,, NetronaRegistry.Tier tier, string memory pid) = reg.adapters(address(someContract));
        assertEq(sub, alice);
        assertEq(uint8(tier), uint8(NetronaRegistry.Tier.Community));
        assertEq(pid, "my-dex");

        vm.prank(alice);
        vm.expectRevert();
        reg.setTier(address(someContract), NetronaRegistry.Tier.Maintained);
        vm.prank(owner);
        reg.setTier(address(someContract), NetronaRegistry.Tier.Tested);
        (,, tier,) = reg.adapters(address(someContract));
        assertEq(uint8(tier), uint8(NetronaRegistry.Tier.Tested));

        vm.expectRevert(NetronaRegistry.AlreadySubmitted.selector);
        reg.submitAdapter(address(someContract), "my-dex", "");
    }

    function test_adapterChecks() public {
        vm.expectRevert(NetronaRegistry.NoCode.selector);
        reg.submitAdapter(address(0x1234), "x", "");
        vm.expectRevert(NetronaRegistry.BadProtocolId.selector);
        reg.submitAdapter(address(someContract), "Bad Id", "");
        vm.expectRevert(NetronaRegistry.BadProtocolId.selector);
        reg.submitAdapter(address(someContract), "", "");
    }
}
