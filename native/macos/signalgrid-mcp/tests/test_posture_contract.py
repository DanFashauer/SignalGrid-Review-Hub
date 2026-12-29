"""Cross-repo posture-report CONTRACT (producer side).

Proves ``signalgrid_posture_report()`` still EMITS the shape the SignalGrid
Review-Hub ``macos-posture`` connector consumes: every required top-level section,
and every required security control under ``security``. The connector (Review-Hub)
proves it CONSUMES that shape; this proves the server keeps PRODUCING it.

The one canonical contract file is read from this repository by relative path.
``pnpm run verify:all`` may point ``SIGNALGRID_CONTRACT_PATH`` at the contract of
the checkout it is verifying. A missing or incomplete contract fails the test.

It asserts SHAPE only (which keys are present), never values: off-macOS every
control reads unknown, and that is exactly the degradation path — the contract is
about the report's structure, which must stay stable for the connector.
"""

from __future__ import annotations

import json
import os
from datetime import datetime, timezone
from pathlib import Path

from signalgrid_mcp.tools.report import signalgrid_posture_report

_CONTRACT_PATH = Path(__file__).resolve().parents[4] / (
    "lib/integrations/src/integrations/macos-posture/contract/posture-report.contract.json"
)


def _read_contract() -> dict:
    with open(os.environ.get("SIGNALGRID_CONTRACT_PATH") or _CONTRACT_PATH, encoding="utf-8") as f:
        return json.load(f)


def _load_contract() -> tuple[list[str], list[str], dict[str, list[str]]]:
    contract = _read_contract()
    return (
        contract["requiredSections"],
        contract["requiredSecurityControls"],
        contract["requiredFields"],
    )


def _at_path(root, path):
    """Walk a dot-path to the parent dict, or None if any hop is missing/not a dict."""
    cur = root
    for seg in path.split("."):
        if not isinstance(cur, dict):
            return None
        cur = cur.get(seg)
    return cur if isinstance(cur, dict) else None


def test_posture_report_emits_the_contract_shape():
    required_sections, required_controls, required_fields = _load_contract()
    report = signalgrid_posture_report()
    # Called directly the tool returns the raw dict; via a FastMCP client it is
    # wrapped under 'result'. Handle both so the test is transport-agnostic.
    body = report.get("result", report) if isinstance(report, dict) else report
    assert isinstance(body, dict), "posture_report must return a dict"
    for section in required_sections:
        assert section in body, f"posture_report is missing contract section '{section}'"
    security = body.get("security")
    assert isinstance(security, dict), "the 'security' section must be a dict"
    for control in required_controls:
        assert control in security, f"the 'security' section is missing contract control '{control}'"
    # NESTED shape: each required parent must exist as a dict AND carry every leaf
    # key the connector reads — shape only (values are unknown off-macOS).
    for path, leaves in required_fields.items():
        parent = _at_path(body, path)
        assert parent is not None, f"posture_report is missing contract path '{path}' (or it is not a dict)"
        for leaf in leaves:
            assert leaf in parent, f"posture_report '{path}' is missing contract field '{leaf}'"


def test_posture_report_stamps_observed_at():
    """#203 / LAB_001: the envelope carries when the facts were read (aware UTC)."""
    report = signalgrid_posture_report()
    body = report.get("result", report) if isinstance(report, dict) else report
    stamp = body.get("observed_at")
    assert isinstance(stamp, str) and stamp.endswith("Z"), f"observed_at missing or not UTC-Z: {stamp!r}"
    parsed = datetime.fromisoformat(stamp.replace("Z", "+00:00"))
    assert parsed.tzinfo is not None and parsed.utcoffset() == timezone.utc.utcoffset(None)


def test_contract_declares_observed_at_as_optional():
    """The contract names the report's own timestamp, and does not require it."""
    contract = _read_contract()
    declared = contract.get("properties", {}).get("observed_at")
    assert isinstance(declared, dict), "the contract does not declare 'observed_at'"
    assert declared.get("type") == "string"
    assert declared.get("format") == "date-time"
    assert "observed_at" not in contract["requiredSections"], "'observed_at' must stay optional"
