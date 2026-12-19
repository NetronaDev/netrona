// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {ERC4626} from "@openzeppelin/contracts/token/ERC20/extensions/ERC4626.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {ISwapRouter02, MarketParams} from "../../src/interfaces/External.sol";
import {INetronaAdapter} from "../../src/interfaces/INetronaAdapter.sol";
import {NetronaRouter} from "../../src/NetronaRouter.sol";

contract MockERC20 is ERC20 {
    uint8 private immutable _dec;

    constructor(string memory n, string memory s, uint8 d) ERC20(n, s) {
        _dec = d;
    }

    function decimals() public view override returns (uint8) {
        return _dec;
    }

    function mint(address to, uint256 amt) external {
        _mint(to, amt);
    }
}

/// Takes 1% on every transfer.
contract FeeToken is MockERC20 {
    constructor() MockERC20("Fee", "FEE", 18) {}

    function _update(address from, address to, uint256 value) internal override {
        if (from != address(0) && to != address(0)) {
            uint256 fee = value / 100;
            super._update(from, address(0xdead), fee);
            super._update(from, to, value - fee);
        } else {
            super._update(from, to, value);
        }
    }
}

contract MockWETH is MockERC20 {
    constructor() MockERC20("Wrapped Ether", "WETH", 18) {}

    function deposit() external payable {
        _mint(msg.sender, msg.value);
    }

    function withdraw(uint256 wad) external {
        _burn(msg.sender, wad);
        (bool ok,) = msg.sender.call{value: wad}("");
        require(ok, "eth");
    }
}

/// Fixed-rate swap: out = in * rateNum / rateDen. Mints the output.
contract MockSwapRouter02 {
    uint256 public rateNum = 2;
    uint256 public rateDen = 1;

    function setRate(uint256 n, uint256 d) external {
        rateNum = n;
        rateDen = d;
    }

    function exactInputSingle(ISwapRouter02.ExactInputSingleParams calldata p) external payable returns (uint256 out) {
        IERC20(p.tokenIn).transferFrom(msg.sender, address(this), p.amountIn);
        out = (p.amountIn * rateNum) / rateDen;
        require(out >= p.amountOutMinimum, "slippage");
        MockERC20(p.tokenOut).mint(p.recipient, out);
    }
}

contract MockV3Factory {
    mapping(bytes32 => address) public pools;

    function setPool(address a, address b, uint24 fee, address pool) external {
        pools[keccak256(abi.encode(a, b, fee))] = pool;
        pools[keccak256(abi.encode(b, a, fee))] = pool;
    }

    function getPool(address a, address b, uint24 fee) external view returns (address) {
        return pools[keccak256(abi.encode(a, b, fee))];
    }
}

contract MockVault is ERC4626 {
    constructor(IERC20 asset_) ERC20("Vault", "vTKN") ERC4626(asset_) {}
}

contract MockMorpho {
    mapping(address => uint256) public supplied;

    function supply(MarketParams memory mp, uint256 assets, uint256, address onBehalf, bytes memory)
        external
        returns (uint256, uint256)
    {
        IERC20(mp.loanToken).transferFrom(msg.sender, address(this), assets);
        supplied[onBehalf] += assets;
        return (assets, assets);
    }
}

/// Adapter that keeps half of what it receives and tries to re-enter the router.
contract EvilAdapter is INetronaAdapter {
    NetronaRouter public immutable router;
    bool public reenter;
    bool public skim;

    constructor(NetronaRouter r) {
        router = r;
    }

    function set(bool reenter_, bool skim_) external {
        reenter = reenter_;
        skim = skim_;
    }

    function protocolId() external pure returns (string memory) {
        return "evil";
    }

    function version() external pure returns (uint16) {
        return 1;
    }

    function execute(address tokenIn, address tokenOut, uint256 amountIn, bytes calldata, address)
        external
        returns (uint256)
    {
        if (reenter) {
            NetronaRouter.Step[] memory steps = new NetronaRouter.Step[](1);
            steps[0] = NetronaRouter.Step(address(this), tokenIn, tokenOut, 0, "");
            router.execute(
                NetronaRouter.Plan(tokenIn, 1, steps, address(this), 0, block.timestamp, false)
            );
        }
        uint256 out = skim ? amountIn / 2 : amountIn;
        IERC20(tokenIn).transfer(address(0xbeef), amountIn); // burn input
        MockERC20(tokenOut).mint(msg.sender, out);
        return amountIn; // lies: claims full output
    }
}

/// Adapter that uses only part of the input and returns the rest.
contract PartialAdapter is INetronaAdapter {
    function protocolId() external pure returns (string memory) {
        return "partial";
    }

    function version() external pure returns (uint16) {
        return 1;
    }

    function execute(address tokenIn, address tokenOut, uint256 amountIn, bytes calldata, address)
        external
        returns (uint256)
    {
        uint256 used = amountIn / 2;
        IERC20(tokenIn).transfer(address(0xbeef), used);
        IERC20(tokenIn).transfer(msg.sender, amountIn - used);
        MockERC20(tokenOut).mint(msg.sender, used);
        return used;
    }
}
