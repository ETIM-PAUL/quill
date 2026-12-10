// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

interface IERC20 {
    function balanceOf(address account) external view returns (uint256);
    function transferFrom(address from, address to, uint256 amount) external returns (bool);
}

/// EIP-2612, supported by tUSD8.
interface IERC20Permit {
    function permit(address owner, address spender, uint256 value, uint256 deadline, uint8 v, bytes32 r, bytes32 s)
        external;
}

/// The part of an ERC-8004 Identity Registry Quill needs. The registry is ERC-721 based, so
/// `ownerOf(agentId)` is the agent's controlling address and reverts for unknown ids.
interface IIdentityRegistry {
    function ownerOf(uint256 agentId) external view returns (address);
}

/// The part of an ERC-8004 Reputation Registry Quill calls. Check this signature against the
/// registry you point Quill at; Quill treats the call as best-effort so a mismatch never blocks payment.
interface IReputationRegistry {
    function giveFeedback(
        uint256 agentId,
        int128 value,
        uint8 valueDecimals,
        string calldata tag1,
        string calldata tag2,
        string calldata endpoint,
        string calldata feedbackURI,
        bytes32 feedbackHash
    ) external;
}
