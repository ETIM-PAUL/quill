import { parseAbi } from "viem";

export const invoiceRegistryAbi = parseAbi([
  "struct InvoiceInput { address issuer; address payer; uint128 amount; uint64 dueDate; bytes32 contentHash; string encryptedURI; uint256 agentId; uint256 nonce; }",
  "struct InvoiceRecord { address issuer; address payer; uint128 amount; uint64 dueDate; uint64 createdAt; uint64 paidAt; uint8 status; bool feedbackGiven; bytes32 contentHash; uint256 agentId; string encryptedURI; bytes signature; }",
  "function createInvoice(InvoiceInput inv, bytes signature) returns (uint256 id)",
  "function getInvoice(uint256 id) view returns (InvoiceRecord)",
  "function invoiceDigest(InvoiceInput inv) view returns (bytes32)",
  "function payInvoice(uint256 id)",
  "function payInvoiceWithPermit(uint256 id, uint256 deadline, uint8 v, bytes32 r, bytes32 s)",
  "function cancelInvoice(uint256 id)",
  "function nextId() view returns (uint256)",
  "event InvoiceCancelled(uint256 indexed id, address indexed issuer)",
  "event FeedbackLeft(uint256 indexed id, uint256 indexed agentId, address indexed payer, uint8 score, string feedbackURI, bytes32 feedbackHash)",
  "function leaveFeedback(uint256 id, uint8 score, string feedbackURI, bytes32 feedbackHash)",
  "event InvoicePaid(uint256 indexed id, address indexed payer, address indexed issuer, uint128 amount)",
  "error NotPayer()",
  "error NotOpen()",
  "error TransferFailed()",
  "error BadSignature()",
  "error NonceUsed()",
  "error AgentIdentityMismatch()",
  "error FeedbackAlreadyGiven()",
  "event InvoiceCreated(uint256 indexed id, address indexed issuer, address indexed payer, uint128 amount, uint64 dueDate, bytes32 contentHash, uint256 agentId, string encryptedURI)",
]);

export const STATUS = ["None", "Open", "Paid", "Cancelled"] as const;
