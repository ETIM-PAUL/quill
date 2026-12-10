// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Test} from "forge-std/Test.sol";
import {InvoiceRegistry} from "../src/InvoiceRegistry.sol";
import {IERC20, IIdentityRegistry, IReputationRegistry} from "../src/interfaces/IQuillDeps.sol";
import {MinimalIdentityRegistry} from "../src/erc8004/MinimalIdentityRegistry.sol";
import {MinimalReputationRegistry, IOwnerOf} from "../src/erc8004/MinimalReputationRegistry.sol";
import {MockUSD8} from "./mocks/MockUSD8.sol";

contract RevertingReputation {
    function giveFeedback(uint256, int128, uint8, string calldata, string calldata, string calldata, string calldata, bytes32)
        external
        pure
    {
        revert("nope");
    }
}

contract InvoiceRegistryTest is Test {
    InvoiceRegistry reg;
    MockUSD8 usd;
    MinimalIdentityRegistry ids;
    MinimalReputationRegistry rep;

    uint256 issuerPk = 0xA11CE;
    uint256 payerPk = 0xB0B;
    address issuer;
    address payer;
    address stranger = address(0xBAD);
    address relayer = address(0xFEE);

    uint256 constant AMOUNT = 2_500_000; // 2.5 tUSD8
    bytes32 constant HASH = keccak256("canonical invoice json");
    string constant URI = "ipfs://bafy-quill-ciphertext";

    event InvoiceCreated(
        uint256 indexed id,
        address indexed issuer,
        address indexed payer,
        uint128 amount,
        uint64 dueDate,
        bytes32 contentHash,
        uint256 agentId,
        string encryptedURI
    );
    event InvoicePaid(uint256 indexed id, address indexed payer, address indexed issuer, uint128 amount);
    event InvoiceCancelled(uint256 indexed id, address indexed issuer);
    event FeedbackLeft(
        uint256 indexed id, uint256 indexed agentId, address indexed payer, uint8 score, string feedbackURI, bytes32 feedbackHash
    );

    function setUp() public {
        vm.warp(1_800_000_000);
        issuer = vm.addr(issuerPk);
        payer = vm.addr(payerPk);
        usd = new MockUSD8();
        ids = new MinimalIdentityRegistry();
        rep = new MinimalReputationRegistry(IOwnerOf(address(ids)));
        reg = new InvoiceRegistry(IERC20(address(usd)), IIdentityRegistry(address(ids)), IReputationRegistry(address(rep)));
        usd.mint(payer, 100_000_000);
    }

    // ------------------------------------------------------------- helpers

    function _input(uint256 nonce, uint256 agentId) internal view returns (InvoiceRegistry.InvoiceInput memory) {
        return InvoiceRegistry.InvoiceInput({
            issuer: issuer,
            payer: payer,
            amount: uint128(AMOUNT),
            dueDate: uint64(block.timestamp + 7 days),
            contentHash: HASH,
            encryptedURI: URI,
            agentId: agentId,
            nonce: nonce
        });
    }

    /// Independent EIP-712 implementation so the test does not just echo the contract.
    function _digest(InvoiceRegistry.InvoiceInput memory i) internal view returns (bytes32) {
        bytes32 domain = keccak256(
            abi.encode(
                keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)"),
                keccak256("Quill"),
                keccak256("1"),
                block.chainid,
                address(reg)
            )
        );
        bytes32 structHash = keccak256(
            abi.encode(
                keccak256(
                    "Invoice(address issuer,address payer,uint128 amount,uint64 dueDate,bytes32 contentHash,bytes32 uriHash,uint256 agentId,uint256 nonce)"
                ),
                i.issuer,
                i.payer,
                i.amount,
                i.dueDate,
                i.contentHash,
                keccak256(bytes(i.encryptedURI)),
                i.agentId,
                i.nonce
            )
        );
        return keccak256(abi.encodePacked("\x19\x01", domain, structHash));
    }

    function _sign(uint256 pk, InvoiceRegistry.InvoiceInput memory i) internal view returns (bytes memory) {
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(pk, _digest(i));
        return abi.encodePacked(r, s, v);
    }

    function _create(uint256 nonce) internal returns (uint256 id) {
        InvoiceRegistry.InvoiceInput memory i = _input(nonce, 0);
        id = reg.createInvoice(i, _sign(issuerPk, i));
    }

    function _approve() internal {
        vm.prank(payer);
        usd.approve(address(reg), type(uint256).max);
    }

    function _registerAgent() internal returns (uint256 agentId) {
        vm.prank(issuer);
        agentId = ids.register("ipfs://agent-card");
    }

    // -------------------------------------------------------------- create

    function test_digestMatchesIndependentImplementation() public view {
        InvoiceRegistry.InvoiceInput memory i = _input(1, 0);
        assertEq(reg.invoiceDigest(i), _digest(i));
    }

    function test_create_storesAndEmits() public {
        InvoiceRegistry.InvoiceInput memory i = _input(1, 0);
        bytes memory sig = _sign(issuerPk, i);
        vm.expectEmit(true, true, true, true);
        emit InvoiceCreated(1, issuer, payer, i.amount, i.dueDate, HASH, 0, URI);
        vm.prank(relayer); // anyone can relay a signed invoice
        uint256 id = reg.createInvoice(i, sig);

        assertEq(id, 1);
        InvoiceRegistry.Invoice memory inv = reg.getInvoice(id);
        assertEq(inv.issuer, issuer);
        assertEq(inv.payer, payer);
        assertEq(inv.amount, AMOUNT);
        assertEq(inv.dueDate, i.dueDate);
        assertEq(inv.contentHash, HASH);
        assertEq(inv.encryptedURI, URI);
        assertEq(inv.signature, sig);
        assertEq(uint8(inv.status), uint8(InvoiceRegistry.Status.Open));
        assertTrue(reg.nonceUsed(issuer, 1));
    }

    function test_create_badSignature_wrongSigner() public {
        InvoiceRegistry.InvoiceInput memory i = _input(1, 0);
        bytes memory sig = _sign(payerPk, i); // payer signs as if issuer
        vm.expectRevert(InvoiceRegistry.BadSignature.selector);
        reg.createInvoice(i, sig);
    }

    function test_create_badSignature_tamperedFields() public {
        InvoiceRegistry.InvoiceInput memory i = _input(1, 0);
        bytes memory sig = _sign(issuerPk, i);
        i.amount = 1; // payer-friendly edit after signing
        vm.expectRevert(InvoiceRegistry.BadSignature.selector);
        reg.createInvoice(i, sig);

        i = _input(1, 0);
        i.encryptedURI = "ipfs://swapped";
        vm.expectRevert(InvoiceRegistry.BadSignature.selector);
        reg.createInvoice(i, sig);

        i = _input(1, 0);
        i.contentHash = keccak256("other");
        vm.expectRevert(InvoiceRegistry.BadSignature.selector);
        reg.createInvoice(i, sig);
    }

    function test_create_badSignature_malformed() public {
        InvoiceRegistry.InvoiceInput memory i = _input(1, 0);
        vm.expectRevert(InvoiceRegistry.BadSignature.selector);
        reg.createInvoice(i, hex"1234");
        vm.expectRevert(InvoiceRegistry.BadSignature.selector);
        reg.createInvoice(i, new bytes(65)); // v = 0, r = s = 0
    }

    function test_create_rejectsMalleableHighS() public {
        InvoiceRegistry.InvoiceInput memory i = _input(1, 0);
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(issuerPk, _digest(i));
        uint256 n = 0xFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFEBAAEDCE6AF48A03BBFD25E8CD0364141;
        bytes32 highS = bytes32(n - uint256(s));
        uint8 flippedV = v == 27 ? 28 : 27;
        vm.expectRevert(InvoiceRegistry.BadSignature.selector);
        reg.createInvoice(i, abi.encodePacked(r, highS, flippedV));
    }

    function test_create_nonceReplayReverts() public {
        InvoiceRegistry.InvoiceInput memory i = _input(7, 0);
        bytes memory sig = _sign(issuerPk, i);
        reg.createInvoice(i, sig);
        vm.expectRevert(InvoiceRegistry.NonceUsed.selector);
        reg.createInvoice(i, sig);
        assertEq(reg.nextId(), 1);
    }

    function test_create_signatureNotValidOnOtherDeployment() public {
        InvoiceRegistry.InvoiceInput memory i = _input(1, 0);
        bytes memory sig = _sign(issuerPk, i);
        InvoiceRegistry other =
            new InvoiceRegistry(IERC20(address(usd)), IIdentityRegistry(address(ids)), IReputationRegistry(address(rep)));
        vm.expectRevert(InvoiceRegistry.BadSignature.selector);
        other.createInvoice(i, sig);
    }

    function test_create_validation() public {
        InvoiceRegistry.InvoiceInput memory i;

        i = _input(1, 0);
        i.amount = 0;
        vm.expectRevert(InvoiceRegistry.ZeroAmount.selector);
        reg.createInvoice(i, _sign(issuerPk, i));

        i = _input(1, 0);
        i.payer = issuer;
        vm.expectRevert(InvoiceRegistry.InvalidParty.selector);
        reg.createInvoice(i, _sign(issuerPk, i));

        i = _input(1, 0);
        i.payer = address(0);
        vm.expectRevert(InvoiceRegistry.InvalidParty.selector);
        reg.createInvoice(i, _sign(issuerPk, i));

        i = _input(1, 0);
        i.contentHash = bytes32(0);
        vm.expectRevert(InvoiceRegistry.InvalidContentHash.selector);
        reg.createInvoice(i, _sign(issuerPk, i));

        i = _input(1, 0);
        i.encryptedURI = "";
        vm.expectRevert(InvoiceRegistry.InvalidURI.selector);
        reg.createInvoice(i, _sign(issuerPk, i));

        i = _input(1, 0);
        i.encryptedURI = string(new bytes(513));
        vm.expectRevert(InvoiceRegistry.InvalidURI.selector);
        reg.createInvoice(i, _sign(issuerPk, i));

        i = _input(1, 0);
        i.dueDate = uint64(block.timestamp - 1);
        vm.expectRevert(InvoiceRegistry.DueDateInPast.selector);
        reg.createInvoice(i, _sign(issuerPk, i));
    }

    function test_create_noDueDateAllowed() public {
        InvoiceRegistry.InvoiceInput memory i = _input(1, 0);
        i.dueDate = 0;
        uint256 id = reg.createInvoice(i, _sign(issuerPk, i));
        assertEq(reg.getInvoice(id).dueDate, 0);
    }

    // ------------------------------------------------------------ ERC-8004

    function test_create_agentIdentity_ok() public {
        uint256 agentId = _registerAgent();
        InvoiceRegistry.InvoiceInput memory i = _input(1, agentId);
        uint256 id = reg.createInvoice(i, _sign(issuerPk, i));
        assertEq(reg.getInvoice(id).agentId, agentId);
    }

    function test_create_agentIdentity_notOwner() public {
        vm.prank(stranger);
        uint256 strangersAgent = ids.register("ipfs://other");
        InvoiceRegistry.InvoiceInput memory i = _input(1, strangersAgent); // issuer claims someone else's agent
        bytes memory sig = _sign(issuerPk, i);
        vm.expectRevert(InvoiceRegistry.AgentIdentityMismatch.selector);
        reg.createInvoice(i, sig);
    }

    function test_create_agentIdentity_unknownId() public {
        InvoiceRegistry.InvoiceInput memory i = _input(1, 999);
        bytes memory sig = _sign(issuerPk, i);
        vm.expectRevert(InvoiceRegistry.AgentIdentityMismatch.selector);
        reg.createInvoice(i, sig);
    }

    // ----------------------------------------------------------------- pay

    function test_happyPath_create_pay_feedback() public {
        uint256 agentId = _registerAgent();
        InvoiceRegistry.InvoiceInput memory i = _input(1, agentId);
        uint256 id = reg.createInvoice(i, _sign(issuerPk, i));
        _approve();

        uint256 payerBefore = usd.balanceOf(payer);
        vm.expectEmit(true, true, true, true);
        emit InvoicePaid(id, payer, issuer, uint128(AMOUNT));
        vm.prank(payer);
        reg.payInvoice(id);

        assertEq(usd.balanceOf(issuer), AMOUNT);
        assertEq(usd.balanceOf(payer), payerBefore - AMOUNT);
        assertEq(usd.balanceOf(address(reg)), 0, "registry never holds funds");
        InvoiceRegistry.Invoice memory inv = reg.getInvoice(id);
        assertEq(uint8(inv.status), uint8(InvoiceRegistry.Status.Paid));
        assertEq(inv.paidAt, block.timestamp);

        vm.expectEmit(true, true, true, true);
        emit FeedbackLeft(id, agentId, payer, 95, "ipfs://fb", keccak256("fb"));
        vm.prank(payer);
        reg.leaveFeedback(id, 95, "ipfs://fb", keccak256("fb"));

        (uint256 count, int256 sum) = rep.getSummary(agentId);
        assertEq(count, 1);
        assertEq(sum, 95);
        assertTrue(reg.getInvoice(id).feedbackGiven);
    }

    function test_pay_doublePaymentReverts() public {
        uint256 id = _create(1);
        _approve();
        vm.prank(payer);
        reg.payInvoice(id);
        vm.prank(payer);
        vm.expectRevert(InvoiceRegistry.NotOpen.selector);
        reg.payInvoice(id);
        assertEq(usd.balanceOf(issuer), AMOUNT, "paid exactly once");
    }

    function test_pay_wrongPayerReverts() public {
        uint256 id = _create(1);
        usd.mint(stranger, AMOUNT);
        vm.startPrank(stranger);
        usd.approve(address(reg), type(uint256).max);
        vm.expectRevert(InvoiceRegistry.NotPayer.selector);
        reg.payInvoice(id);
        vm.stopPrank();

        vm.prank(issuer); // issuer cannot pay their own invoice either
        vm.expectRevert(InvoiceRegistry.NotPayer.selector);
        reg.payInvoice(id);
    }

    function test_pay_unknownInvoice() public {
        vm.prank(payer);
        vm.expectRevert(InvoiceRegistry.UnknownInvoice.selector);
        reg.payInvoice(42);
    }

    function test_pay_withoutAllowanceReverts() public {
        uint256 id = _create(1);
        vm.prank(payer);
        vm.expectRevert(InvoiceRegistry.TransferFailed.selector);
        reg.payInvoice(id);
        assertEq(uint8(reg.getInvoice(id).status), uint8(InvoiceRegistry.Status.Open), "state rolled back");
    }

    function test_pay_insufficientBalanceReverts() public {
        uint256 id = _create(1);
        _approve();
        uint256 bal = usd.balanceOf(payer);
        vm.prank(payer);
        usd.transfer(stranger, bal); // drain
        vm.prank(payer);
        vm.expectRevert(InvoiceRegistry.TransferFailed.selector);
        reg.payInvoice(id);
    }

    function test_pay_feeOnTransferTokenReverts() public {
        uint256 id = _create(1);
        _approve();
        usd.setSkim(1);
        vm.prank(payer);
        vm.expectRevert(InvoiceRegistry.TransferFailed.selector);
        reg.payInvoice(id);
    }

    function test_pay_afterDueDateStillAllowed() public {
        uint256 id = _create(1);
        _approve();
        vm.warp(block.timestamp + 30 days);
        vm.prank(payer);
        reg.payInvoice(id);
        assertEq(usd.balanceOf(issuer), AMOUNT);
    }

    function testFuzz_pay_movesExactAmount(uint128 amount) public {
        amount = uint128(bound(amount, 1, 100_000_000));
        InvoiceRegistry.InvoiceInput memory i = _input(1, 0);
        i.amount = amount;
        uint256 id = reg.createInvoice(i, _sign(issuerPk, i));
        _approve();
        vm.prank(payer);
        reg.payInvoice(id);
        assertEq(usd.balanceOf(issuer), amount);
    }

    // -------------------------------------------------------------- permit

    function _permitSig(uint256 pk, address owner_, uint256 value, uint256 deadline)
        internal
        view
        returns (uint8 v, bytes32 r, bytes32 s)
    {
        bytes32 structHash = keccak256(
            abi.encode(usd.PERMIT_TYPEHASH(), owner_, address(reg), value, usd.nonces(owner_), deadline)
        );
        bytes32 digest = keccak256(abi.encodePacked("\x19\x01", usd.DOMAIN_SEPARATOR(), structHash));
        (v, r, s) = vm.sign(pk, digest);
    }

    function test_payWithPermit_noPriorApproval() public {
        uint256 id = _create(1);
        uint256 deadline = block.timestamp + 1 hours;
        (uint8 v, bytes32 r, bytes32 s) = _permitSig(payerPk, payer, AMOUNT, deadline);
        vm.prank(payer);
        reg.payInvoiceWithPermit(id, deadline, v, r, s);
        assertEq(usd.balanceOf(issuer), AMOUNT);
        assertEq(uint8(reg.getInvoice(id).status), uint8(InvoiceRegistry.Status.Paid));
    }

    function test_payWithPermit_frontRunPermitStillPays() public {
        uint256 id = _create(1);
        uint256 deadline = block.timestamp + 1 hours;
        (uint8 v, bytes32 r, bytes32 s) = _permitSig(payerPk, payer, AMOUNT, deadline);
        usd.permit(payer, address(reg), AMOUNT, deadline, v, r, s); // attacker consumes the permit first
        vm.prank(payer);
        reg.payInvoiceWithPermit(id, deadline, v, r, s);
        assertEq(usd.balanceOf(issuer), AMOUNT);
    }

    function test_payWithPermit_badPermitAndNoAllowanceReverts() public {
        uint256 id = _create(1);
        uint256 deadline = block.timestamp + 1 hours;
        (uint8 v, bytes32 r, bytes32 s) = _permitSig(issuerPk, payer, AMOUNT, deadline); // wrong signer
        vm.prank(payer);
        vm.expectRevert(InvoiceRegistry.TransferFailed.selector);
        reg.payInvoiceWithPermit(id, deadline, v, r, s);
    }

    function test_payWithPermit_wrongPayerReverts() public {
        uint256 id = _create(1);
        uint256 deadline = block.timestamp + 1 hours;
        (uint8 v, bytes32 r, bytes32 s) = _permitSig(payerPk, payer, AMOUNT, deadline);
        vm.prank(stranger);
        vm.expectRevert(InvoiceRegistry.NotPayer.selector);
        reg.payInvoiceWithPermit(id, deadline, v, r, s);
    }

    // -------------------------------------------------------------- cancel

    function test_cancel_open() public {
        uint256 id = _create(1);
        vm.expectEmit(true, true, false, true);
        emit InvoiceCancelled(id, issuer);
        vm.prank(issuer);
        reg.cancelInvoice(id);
        assertEq(uint8(reg.getInvoice(id).status), uint8(InvoiceRegistry.Status.Cancelled));
    }

    function test_cancel_afterPayReverts() public {
        uint256 id = _create(1);
        _approve();
        vm.prank(payer);
        reg.payInvoice(id);
        vm.prank(issuer);
        vm.expectRevert(InvoiceRegistry.NotOpen.selector);
        reg.cancelInvoice(id);
        assertEq(uint8(reg.getInvoice(id).status), uint8(InvoiceRegistry.Status.Paid));
    }

    function test_cancel_notIssuerReverts() public {
        uint256 id = _create(1);
        vm.prank(payer);
        vm.expectRevert(InvoiceRegistry.NotIssuer.selector);
        reg.cancelInvoice(id);
        vm.prank(stranger);
        vm.expectRevert(InvoiceRegistry.NotIssuer.selector);
        reg.cancelInvoice(id);
    }

    function test_cancel_twiceReverts() public {
        uint256 id = _create(1);
        vm.startPrank(issuer);
        reg.cancelInvoice(id);
        vm.expectRevert(InvoiceRegistry.NotOpen.selector);
        reg.cancelInvoice(id);
        vm.stopPrank();
    }

    function test_pay_afterCancelReverts() public {
        uint256 id = _create(1);
        vm.prank(issuer);
        reg.cancelInvoice(id);
        _approve();
        vm.prank(payer);
        vm.expectRevert(InvoiceRegistry.NotOpen.selector);
        reg.payInvoice(id);
    }

    function test_cancel_unknownReverts() public {
        vm.prank(issuer);
        vm.expectRevert(InvoiceRegistry.UnknownInvoice.selector);
        reg.cancelInvoice(1);
    }

    // ------------------------------------------------------------ feedback

    function _paidAgentInvoice() internal returns (uint256 id, uint256 agentId) {
        agentId = _registerAgent();
        InvoiceRegistry.InvoiceInput memory i = _input(1, agentId);
        id = reg.createInvoice(i, _sign(issuerPk, i));
        _approve();
        vm.prank(payer);
        reg.payInvoice(id);
    }

    function test_feedback_beforePayReverts() public {
        uint256 agentId = _registerAgent();
        InvoiceRegistry.InvoiceInput memory i = _input(1, agentId);
        uint256 id = reg.createInvoice(i, _sign(issuerPk, i));
        vm.prank(payer);
        vm.expectRevert(InvoiceRegistry.NotPaid.selector);
        reg.leaveFeedback(id, 80, "", bytes32(0));
    }

    function test_feedback_onlyPayer() public {
        (uint256 id,) = _paidAgentInvoice();
        vm.prank(stranger);
        vm.expectRevert(InvoiceRegistry.NotPayer.selector);
        reg.leaveFeedback(id, 80, "", bytes32(0));
        vm.prank(issuer); // issuer cannot rate themselves
        vm.expectRevert(InvoiceRegistry.NotPayer.selector);
        reg.leaveFeedback(id, 100, "", bytes32(0));
    }

    function test_feedback_onlyOnce() public {
        (uint256 id,) = _paidAgentInvoice();
        vm.startPrank(payer);
        reg.leaveFeedback(id, 80, "", bytes32(0));
        vm.expectRevert(InvoiceRegistry.FeedbackAlreadyGiven.selector);
        reg.leaveFeedback(id, 10, "", bytes32(0));
        vm.stopPrank();
    }

    function test_feedback_scoreRange() public {
        (uint256 id,) = _paidAgentInvoice();
        vm.prank(payer);
        vm.expectRevert(InvoiceRegistry.InvalidScore.selector);
        reg.leaveFeedback(id, 101, "", bytes32(0));
        vm.prank(payer);
        reg.leaveFeedback(id, 100, "", bytes32(0)); // boundary ok
    }

    function test_feedback_humanIssuerHasNoAgent() public {
        uint256 id = _create(1);
        _approve();
        vm.prank(payer);
        reg.payInvoice(id);
        vm.prank(payer);
        vm.expectRevert(InvoiceRegistry.NoAgentIdentity.selector);
        reg.leaveFeedback(id, 80, "", bytes32(0));
    }

    function test_feedback_reputationRegistryFailureDoesNotBlock() public {
        InvoiceRegistry r2 = new InvoiceRegistry(
            IERC20(address(usd)), IIdentityRegistry(address(ids)), IReputationRegistry(address(new RevertingReputation()))
        );
        uint256 agentId = _registerAgent();
        InvoiceRegistry.InvoiceInput memory i = _input(1, agentId);
        (uint8 v, bytes32 rr, bytes32 s) = vm.sign(issuerPk, _digestFor(r2, i));
        uint256 id = r2.createInvoice(i, abi.encodePacked(rr, s, v));
        vm.startPrank(payer);
        usd.approve(address(r2), type(uint256).max);
        r2.payInvoice(id);
        r2.leaveFeedback(id, 70, "", bytes32(0));
        vm.stopPrank();
        assertTrue(r2.getInvoice(id).feedbackGiven, "recorded even though registry reverted");
    }

    function test_feedback_noReputationRegistryConfigured() public {
        InvoiceRegistry r2 =
            new InvoiceRegistry(IERC20(address(usd)), IIdentityRegistry(address(ids)), IReputationRegistry(address(0)));
        uint256 agentId = _registerAgent();
        InvoiceRegistry.InvoiceInput memory i = _input(1, agentId);
        (uint8 v, bytes32 rr, bytes32 s) = vm.sign(issuerPk, _digestFor(r2, i));
        uint256 id = r2.createInvoice(i, abi.encodePacked(rr, s, v));
        vm.startPrank(payer);
        usd.approve(address(r2), type(uint256).max);
        r2.payInvoice(id);
        r2.leaveFeedback(id, 70, "", bytes32(0));
        vm.stopPrank();
        assertTrue(r2.getInvoice(id).feedbackGiven);
    }

    function _digestFor(InvoiceRegistry r, InvoiceRegistry.InvoiceInput memory i) internal view returns (bytes32) {
        return r.invoiceDigest(i);
    }

    // --------------------------------------------------------- constructor

    function test_constructor_rejectsBadDeps() public {
        vm.expectRevert(InvoiceRegistry.ZeroAddress.selector);
        new InvoiceRegistry(IERC20(address(0)), IIdentityRegistry(address(ids)), IReputationRegistry(address(0)));
        vm.expectRevert(InvoiceRegistry.ZeroAddress.selector);
        new InvoiceRegistry(IERC20(address(usd)), IIdentityRegistry(address(0)), IReputationRegistry(address(0)));
        vm.expectRevert(InvoiceRegistry.NotAContract.selector);
        new InvoiceRegistry(IERC20(address(0x1234)), IIdentityRegistry(address(ids)), IReputationRegistry(address(0)));
        vm.expectRevert(InvoiceRegistry.NotAContract.selector);
        new InvoiceRegistry(IERC20(address(usd)), IIdentityRegistry(address(ids)), IReputationRegistry(address(0x1234)));
    }

    function test_domainSeparatorFollowsChainId() public {
        bytes32 before = reg.DOMAIN_SEPARATOR();
        vm.chainId(999);
        assertTrue(reg.DOMAIN_SEPARATOR() != before, "no cross-chain replay after a fork");
    }
}
