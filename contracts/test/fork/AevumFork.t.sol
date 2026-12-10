// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Test} from "forge-std/Test.sol";
import {InvoiceRegistry} from "../../src/InvoiceRegistry.sol";
import {IERC20, IIdentityRegistry, IReputationRegistry} from "../../src/interfaces/IQuillDeps.sol";
import {MinimalIdentityRegistry} from "../../src/erc8004/MinimalIdentityRegistry.sol";
import {MinimalReputationRegistry, IOwnerOf} from "../../src/erc8004/MinimalReputationRegistry.sol";

interface ITUSD8 is IERC20 {
    function DOMAIN_SEPARATOR() external view returns (bytes32);
    function nonces(address) external view returns (uint256);
    function decimals() external view returns (uint8);
    function approve(address spender, uint256 amount) external returns (bool);
}

/// Runs Quill against the REAL tUSD8 on a fork of Aevum testnet. Skipped unless FORK=1:
///   FORK=1 forge test --match-path 'test/fork/*' --fork-url https://rpc-test.qday.info -vv
contract AevumForkTest is Test {
    ITUSD8 constant TUSD8 = ITUSD8(0x456569838f1d43009A91ebA4263147Afd7233483);
    bytes32 constant PERMIT_TYPEHASH =
        keccak256("Permit(address owner,address spender,uint256 value,uint256 nonce,uint256 deadline)");

    InvoiceRegistry reg;
    uint256 issuerPk = 0xA11CE;
    uint256 payerPk = 0xB0B;
    address issuer;
    address payer;
    uint256 constant AMOUNT = 2_500_000;

    function setUp() public {
        if (!vm.envOr("FORK", false)) vm.skip(true);
        issuer = vm.addr(issuerPk);
        payer = vm.addr(payerPk);
        MinimalIdentityRegistry ids = new MinimalIdentityRegistry();
        MinimalReputationRegistry rep = new MinimalReputationRegistry(IOwnerOf(address(ids)));
        reg = new InvoiceRegistry(IERC20(address(TUSD8)), IIdentityRegistry(address(ids)), IReputationRegistry(address(rep)));
        deal(address(TUSD8), payer, 10_000_000);
    }

    function _create() internal returns (uint256) {
        InvoiceRegistry.InvoiceInput memory i = InvoiceRegistry.InvoiceInput({
            issuer: issuer,
            payer: payer,
            amount: uint128(AMOUNT),
            dueDate: 0,
            contentHash: keccak256("fork invoice"),
            encryptedURI: "ipfs://fork",
            agentId: 0,
            nonce: 1
        });
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(issuerPk, reg.invoiceDigest(i));
        return reg.createInvoice(i, abi.encodePacked(r, s, v));
    }

    function test_fork_tokenIsAsExpected() public view {
        assertEq(TUSD8.decimals(), 6);
    }

    function test_fork_payWithApprove() public {
        uint256 id = _create();
        vm.startPrank(payer);
        TUSD8.approve(address(reg), AMOUNT);
        reg.payInvoice(id);
        vm.stopPrank();
        assertEq(TUSD8.balanceOf(issuer), AMOUNT);
    }

    function test_fork_payWithRealPermit() public {
        uint256 id = _create();
        uint256 deadline = block.timestamp + 1 hours;
        bytes32 structHash =
            keccak256(abi.encode(PERMIT_TYPEHASH, payer, address(reg), AMOUNT, TUSD8.nonces(payer), deadline));
        bytes32 digest = keccak256(abi.encodePacked("\x19\x01", TUSD8.DOMAIN_SEPARATOR(), structHash));
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(payerPk, digest);
        vm.prank(payer);
        reg.payInvoiceWithPermit(id, deadline, v, r, s);
        assertEq(TUSD8.balanceOf(issuer), AMOUNT);
    }
}
