// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

/// @title MinimalIdentityRegistry
/// @notice Fallback ERC-8004-style identity registry for Aevum testnet, used only because QDay has
/// not published an official registry address. It implements the subset Quill reads:
/// `register`, `ownerOf`, `tokenURI`. Ids are non-transferable and start at 1.
/// Swap it for the official registry by passing that address to InvoiceRegistry.
contract MinimalIdentityRegistry {
    uint256 public nextAgentId;
    mapping(uint256 => address) private _owners;
    mapping(uint256 => string) private _uris;

    event Registered(uint256 indexed agentId, string agentURI, address indexed owner);

    error UnknownAgent();

    function register(string calldata agentURI) external returns (uint256 agentId) {
        agentId = ++nextAgentId;
        _owners[agentId] = msg.sender;
        _uris[agentId] = agentURI;
        emit Registered(agentId, agentURI, msg.sender);
    }

    function ownerOf(uint256 agentId) external view returns (address owner_) {
        owner_ = _owners[agentId];
        if (owner_ == address(0)) revert UnknownAgent();
    }

    function tokenURI(uint256 agentId) external view returns (string memory) {
        if (_owners[agentId] == address(0)) revert UnknownAgent();
        return _uris[agentId];
    }
}
