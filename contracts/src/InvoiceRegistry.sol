// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {IERC20, IERC20Permit, IIdentityRegistry, IReputationRegistry} from "./interfaces/IQuillDeps.sol";

/// @title InvoiceRegistry (Quill)
/// @notice Anchors issuer-signed invoices on Aevum and settles them in tUSD8.
///
/// The invoice details stay off-chain, encrypted to the payer. Chain holds only a content hash,
/// a pointer to the ciphertext and the issuer's EIP-712 signature, so the payer can prove the
/// decrypted invoice is the one the issuer signed (see docs/invoice-spec.md).
///
/// Trust model:
///  - Only the issuer's EIP-712 signature creates an invoice. Anyone may relay it.
///  - Only the named payer can pay. Funds go payer -> issuer in one transferFrom; the registry
///    never holds tokens.
///  - `amount` and `dueDate` are signed but the contract cannot see the encrypted payload, so
///    payers must compare them with the decrypted invoice before paying.
///  - Nothing here uses Cancun opcodes (Aevum is Shanghai).
contract InvoiceRegistry {
    enum Status {
        None, // id does not exist
        Open,
        Paid,
        Cancelled
    }

    struct InvoiceInput {
        address issuer;
        address payer;
        uint128 amount;
        uint64 dueDate; // unix seconds, 0 = none
        bytes32 contentHash;
        string encryptedURI;
        uint256 agentId; // ERC-8004 id owned by `issuer`, 0 = human issuer
        uint256 nonce;
    }

    struct Invoice {
        address issuer;
        address payer;
        uint128 amount;
        uint64 dueDate;
        uint64 createdAt;
        uint64 paidAt;
        Status status;
        bool feedbackGiven;
        bytes32 contentHash;
        uint256 agentId;
        string encryptedURI;
        bytes signature;
    }

    uint256 public constant MAX_URI_LENGTH = 512;
    uint8 public constant MAX_SCORE = 100;

    bytes32 public constant INVOICE_TYPEHASH = keccak256(
        "Invoice(address issuer,address payer,uint128 amount,uint64 dueDate,bytes32 contentHash,bytes32 uriHash,uint256 agentId,uint256 nonce)"
    );
    bytes32 private constant DOMAIN_TYPEHASH =
        keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)");
    // secp256k1n / 2: reject malleable signatures.
    uint256 private constant HALF_N = 0x7FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF5D576E7357A4501DDFE92F46681B20A0;

    IERC20 public immutable token;
    IIdentityRegistry public immutable identityRegistry;
    /// Optional. address(0) disables forwarding; feedback is still recorded here.
    IReputationRegistry public immutable reputationRegistry;

    uint256 private immutable _cachedChainId;
    bytes32 private immutable _cachedDomainSeparator;

    uint256 public nextId;
    mapping(uint256 => Invoice) private _invoices;
    mapping(address => mapping(uint256 => bool)) public nonceUsed;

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
        uint256 indexed id,
        uint256 indexed agentId,
        address indexed payer,
        uint8 score,
        string feedbackURI,
        bytes32 feedbackHash
    );

    error ZeroAddress();
    error NotAContract();
    error InvalidParty();
    error ZeroAmount();
    error InvalidContentHash();
    error InvalidURI();
    error DueDateInPast();
    error NonceUsed();
    error BadSignature();
    error AgentIdentityMismatch();
    error UnknownInvoice();
    error NotPayer();
    error NotIssuer();
    error NotOpen();
    error TransferFailed();
    error NotPaid();
    error NoAgentIdentity();
    error FeedbackAlreadyGiven();
    error InvalidScore();

    constructor(IERC20 token_, IIdentityRegistry identityRegistry_, IReputationRegistry reputationRegistry_) {
        if (address(token_) == address(0) || address(identityRegistry_) == address(0)) revert ZeroAddress();
        // High-level calls to an address without code revert outside try/catch, so reject that here.
        if (address(token_).code.length == 0 || address(identityRegistry_).code.length == 0) revert NotAContract();
        if (address(reputationRegistry_) != address(0) && address(reputationRegistry_).code.length == 0) {
            revert NotAContract();
        }
        token = token_;
        identityRegistry = identityRegistry_;
        reputationRegistry = reputationRegistry_;
        _cachedChainId = block.chainid;
        _cachedDomainSeparator = _buildDomainSeparator();
    }

    // ---------------------------------------------------------------- create

    /// @notice Anchors an invoice. Authorised by the issuer's EIP-712 signature, not by msg.sender.
    /// @param signature 65 bytes r || s || v from `inv.issuer` over `invoiceDigest(inv)`.
    function createInvoice(InvoiceInput calldata inv, bytes calldata signature) external returns (uint256 id) {
        if (inv.issuer == address(0) || inv.payer == address(0) || inv.issuer == inv.payer) revert InvalidParty();
        if (inv.amount == 0) revert ZeroAmount();
        if (inv.contentHash == bytes32(0)) revert InvalidContentHash();
        uint256 uriLen = bytes(inv.encryptedURI).length;
        if (uriLen == 0 || uriLen > MAX_URI_LENGTH) revert InvalidURI();
        if (inv.dueDate != 0 && inv.dueDate < block.timestamp) revert DueDateInPast();
        if (nonceUsed[inv.issuer][inv.nonce]) revert NonceUsed();

        if (_recover(invoiceDigest(inv), signature) != inv.issuer) revert BadSignature();
        nonceUsed[inv.issuer][inv.nonce] = true;

        if (inv.agentId != 0) {
            // ERC-8004: the signer must control the agent id it claims. ownerOf reverts for unknown ids.
            try identityRegistry.ownerOf(inv.agentId) returns (address owner_) {
                if (owner_ != inv.issuer) revert AgentIdentityMismatch();
            } catch {
                revert AgentIdentityMismatch();
            }
        }

        id = ++nextId;
        Invoice storage s = _invoices[id];
        s.issuer = inv.issuer;
        s.payer = inv.payer;
        s.amount = inv.amount;
        s.dueDate = inv.dueDate;
        s.createdAt = uint64(block.timestamp);
        s.status = Status.Open;
        s.contentHash = inv.contentHash;
        s.agentId = inv.agentId;
        s.encryptedURI = inv.encryptedURI;
        s.signature = signature;

        emit InvoiceCreated(
            id, inv.issuer, inv.payer, inv.amount, inv.dueDate, inv.contentHash, inv.agentId, inv.encryptedURI
        );
    }

    // ------------------------------------------------------------------- pay

    /// @notice Pays an Open invoice in tUSD8. The payer must have approved this contract for `amount`.
    function payInvoice(uint256 id) external {
        _pay(id);
    }

    /// @notice Same as `payInvoice`, granting the allowance with an EIP-2612 permit in the same transaction.
    /// A failed permit is ignored because someone may have front-run it with the same signature;
    /// if the allowance is then still missing, the transfer reverts.
    function payInvoiceWithPermit(uint256 id, uint256 deadline, uint8 v, bytes32 r, bytes32 s) external {
        Invoice storage inv = _invoices[id];
        if (inv.status == Status.None) revert UnknownInvoice();
        if (msg.sender != inv.payer) revert NotPayer();
        try IERC20Permit(address(token)).permit(msg.sender, address(this), inv.amount, deadline, v, r, s) {} catch {}
        _pay(id);
    }

    function _pay(uint256 id) private {
        Invoice storage inv = _invoices[id];
        if (inv.status == Status.None) revert UnknownInvoice();
        if (msg.sender != inv.payer) revert NotPayer();
        if (inv.status != Status.Open) revert NotOpen();

        address issuer = inv.issuer;
        uint128 amount = inv.amount;

        // Effects before the external call.
        inv.status = Status.Paid;
        inv.paidAt = uint64(block.timestamp);

        uint256 balanceBefore = token.balanceOf(issuer);
        _safeTransferFrom(msg.sender, issuer, amount);
        // The issuer must receive the full amount (rejects fee-on-transfer tokens).
        if (token.balanceOf(issuer) - balanceBefore != amount) revert TransferFailed();

        emit InvoicePaid(id, msg.sender, issuer, amount);
    }

    // ---------------------------------------------------------------- cancel

    /// @notice Issuer withdraws an Open invoice. Paid invoices cannot be cancelled.
    function cancelInvoice(uint256 id) external {
        Invoice storage inv = _invoices[id];
        if (inv.status == Status.None) revert UnknownInvoice();
        if (msg.sender != inv.issuer) revert NotIssuer();
        if (inv.status != Status.Open) revert NotOpen();
        inv.status = Status.Cancelled;
        emit InvoiceCancelled(id, msg.sender);
    }

    // -------------------------------------------------------------- feedback

    /// @notice After paying an invoice from an agent issuer, the payer rates the agent (0 to 100), once.
    /// Only payers who actually settled an invoice can leave feedback, which is the point of the hook.
    /// Forwarded best-effort to the ERC-8004 reputation registry: a failure there never blocks the
    /// record kept here. Note the registry sees this contract as the feedback giver; per-payer
    /// detail is in the `FeedbackLeft` event.
    function leaveFeedback(uint256 id, uint8 score, string calldata feedbackURI, bytes32 feedbackHash) external {
        Invoice storage inv = _invoices[id];
        if (inv.status == Status.None) revert UnknownInvoice();
        if (msg.sender != inv.payer) revert NotPayer();
        if (inv.status != Status.Paid) revert NotPaid();
        if (inv.agentId == 0) revert NoAgentIdentity();
        if (inv.feedbackGiven) revert FeedbackAlreadyGiven();
        if (score > MAX_SCORE) revert InvalidScore();
        if (bytes(feedbackURI).length > MAX_URI_LENGTH) revert InvalidURI();

        inv.feedbackGiven = true;
        uint256 agentId = inv.agentId;
        emit FeedbackLeft(id, agentId, msg.sender, score, feedbackURI, feedbackHash);

        if (address(reputationRegistry) != address(0)) {
            try reputationRegistry.giveFeedback(
                agentId, int128(uint128(score)), 0, "quill", "invoice-paid", "", feedbackURI, feedbackHash
            ) {} catch {}
        }
    }

    // ----------------------------------------------------------------- views

    function getInvoice(uint256 id) external view returns (Invoice memory) {
        return _invoices[id];
    }

    function DOMAIN_SEPARATOR() public view returns (bytes32) {
        return block.chainid == _cachedChainId ? _cachedDomainSeparator : _buildDomainSeparator();
    }

    /// @notice The EIP-712 digest the issuer signs. Use it to check a signature off-chain.
    function invoiceDigest(InvoiceInput calldata inv) public view returns (bytes32) {
        bytes32 structHash = keccak256(
            abi.encode(
                INVOICE_TYPEHASH,
                inv.issuer,
                inv.payer,
                inv.amount,
                inv.dueDate,
                inv.contentHash,
                keccak256(bytes(inv.encryptedURI)),
                inv.agentId,
                inv.nonce
            )
        );
        return keccak256(abi.encodePacked("\x19\x01", DOMAIN_SEPARATOR(), structHash));
    }

    // -------------------------------------------------------------- internal

    function _buildDomainSeparator() private view returns (bytes32) {
        return keccak256(
            abi.encode(DOMAIN_TYPEHASH, keccak256("Quill"), keccak256("1"), block.chainid, address(this))
        );
    }

    function _recover(bytes32 digest, bytes calldata sig) private pure returns (address signer) {
        if (sig.length != 65) revert BadSignature();
        bytes32 r;
        bytes32 s;
        uint8 v;
        assembly {
            r := calldataload(sig.offset)
            s := calldataload(add(sig.offset, 32))
            v := byte(0, calldataload(add(sig.offset, 64)))
        }
        if (uint256(s) > HALF_N || (v != 27 && v != 28)) revert BadSignature();
        signer = ecrecover(digest, v, r, s);
        if (signer == address(0)) revert BadSignature();
    }

    /// Accepts tokens that return nothing or true; rejects false and reverts.
    function _safeTransferFrom(address from, address to, uint256 amount) private {
        (bool ok, bytes memory ret) = address(token).call(abi.encodeCall(IERC20.transferFrom, (from, to, amount)));
        if (!ok || (ret.length != 0 && (ret.length != 32 || abi.decode(ret, (uint256)) != 1))) {
            revert TransferFailed();
        }
    }
}
