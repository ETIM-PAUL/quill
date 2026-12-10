#!/usr/bin/env python3
"""Compare the bytecode deployed on Aevum with this source. Run after `forge build`, from contracts/.

Immutable values are filled in at deploy time, so those byte ranges are ignored.
"""
import json
import subprocess
import sys
from pathlib import Path

root = Path(__file__).resolve().parent.parent
deployment = json.loads((root / "deployments" / "aevum.json").read_text())
contracts = {
    "InvoiceRegistry": "InvoiceRegistry",
    "MinimalIdentityRegistry": "IdentityRegistry",
    "MinimalReputationRegistry": "ReputationRegistry",
}

failed = False
for source, key in contracts.items():
    built = json.loads((root / "out" / f"{source}.sol" / f"{source}.json").read_text())["deployedBytecode"]
    local = bytearray.fromhex(built["object"][2:])
    output = subprocess.check_output(["cast", "code", deployment[key], "--rpc-url", "https://rpc-test.qday.info"])
    onchain = bytearray.fromhex(output.decode().strip()[2:])
    for ranges in built.get("immutableReferences", {}).values():
        for ref in ranges:
            for code in (local, onchain):
                code[ref["start"] : ref["start"] + ref["length"]] = bytes(ref["length"])
    match = local == onchain
    failed = failed or not match
    print(f"{'MATCH   ' if match else 'MISMATCH'} {key:<20} {deployment[key]}")

sys.exit(1 if failed else 0)
