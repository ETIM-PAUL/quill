// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Script, console2} from "forge-std/Script.sol";
import {InvoiceRegistry} from "../src/InvoiceRegistry.sol";
import {IERC20, IIdentityRegistry, IReputationRegistry} from "../src/interfaces/IQuillDeps.sol";
import {MinimalIdentityRegistry} from "../src/erc8004/MinimalIdentityRegistry.sol";
import {MinimalReputationRegistry, IOwnerOf} from "../src/erc8004/MinimalReputationRegistry.sol";

/// Deploys Quill to Aevum testnet (chain 44005).
///
///   forge script script/DeployQuill.s.sol --rpc-url aevum --account <keystore> --broadcast --legacy
///
/// Env (all optional):
///   TOKEN                 default: real tUSD8 on Aevum
///   IDENTITY_REGISTRY     an existing ERC-8004 identity registry. If unset, deploys MinimalIdentityRegistry.
///   REPUTATION_REGISTRY   an existing ERC-8004 reputation registry. If unset, deploys MinimalReputationRegistry
///                         on top of whichever identity registry is used.
contract Deploy is Script {
    address constant TUSD8 = 0x456569838f1d43009A91ebA4263147Afd7233483;

    function run() external {
        address token = vm.envOr("TOKEN", TUSD8);
        address identity = vm.envOr("IDENTITY_REGISTRY", address(0));
        address reputation = vm.envOr("REPUTATION_REGISTRY", address(0));

        vm.startBroadcast();
        if (identity == address(0)) identity = address(new MinimalIdentityRegistry());
        if (reputation == address(0)) reputation = address(new MinimalReputationRegistry(IOwnerOf(identity)));
        InvoiceRegistry registry =
            new InvoiceRegistry(IERC20(token), IIdentityRegistry(identity), IReputationRegistry(reputation));
        vm.stopBroadcast();

        console2.log("chain id           ", block.chainid);
        console2.log("deploy block       ", block.number);
        console2.log("tUSD8              ", token);
        console2.log("IdentityRegistry   ", identity);
        console2.log("ReputationRegistry ", reputation);
        console2.log("InvoiceRegistry    ", address(registry));
    }
}
