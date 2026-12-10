// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

interface IOwnerOf {
    function ownerOf(uint256 agentId) external view returns (address);
}

/// @title MinimalReputationRegistry
/// @notice Fallback ERC-8004-style reputation registry for Aevum testnet (see MinimalIdentityRegistry).
/// Stores a running count and sum per agent and emits the full feedback as an event.
contract MinimalReputationRegistry {
    IOwnerOf public immutable identityRegistry;

    mapping(uint256 => uint256) public feedbackCount;
    mapping(uint256 => int256) public feedbackSum;

    event NewFeedback(
        uint256 indexed agentId,
        address indexed clientAddress,
        int128 value,
        uint8 valueDecimals,
        string tag1,
        string tag2,
        string endpoint,
        string feedbackURI,
        bytes32 feedbackHash
    );

    error SelfFeedback();

    constructor(IOwnerOf identityRegistry_) {
        identityRegistry = identityRegistry_;
    }

    function giveFeedback(
        uint256 agentId,
        int128 value,
        uint8 valueDecimals,
        string calldata tag1,
        string calldata tag2,
        string calldata endpoint,
        string calldata feedbackURI,
        bytes32 feedbackHash
    ) external {
        // ownerOf reverts for unknown agents.
        if (identityRegistry.ownerOf(agentId) == msg.sender) revert SelfFeedback();
        feedbackCount[agentId] += 1;
        feedbackSum[agentId] += value;
        emit NewFeedback(agentId, msg.sender, value, valueDecimals, tag1, tag2, endpoint, feedbackURI, feedbackHash);
    }

    function getSummary(uint256 agentId) external view returns (uint256 count, int256 sum) {
        return (feedbackCount[agentId], feedbackSum[agentId]);
    }
}
