"""
Comprehensive End-to-End Verification Suite for Testplan v20 DB & API:
1. Health check & initial seed verification
2. Master Data CRUD (2x every parameter): Spec, Algorithm, Type (+ dynamic Pin add), Category
3. Module/DUT/Spec CRUD (2x every parameter): N-type & P-type DUTs, verify resolved_values & P-type -1x sign
4. Dynamic Pin Addition Safety Test: adding a pin to FET preserves Key-Value PINS_JSON on existing DUTs
5. Bulk Insert & Indexed Query Benchmark: 10,000 DUTs -> 30,000 materialized TP_PLAN_ITEM rows + EXPLAIN QUERY PLAN
6. Clean reset back to initial seed state
"""
from __future__ import annotations

import json
import sqlite3
import sys
import time
import urllib.request
from pathlib import Path

API_BASE = "http://127.0.0.1:8090"
DB_PATH = Path(__file__).resolve().parent / "testplan_v20.db"


def http_get(path: str) -> dict:
    with urllib.request.urlopen(f"{API_BASE}{path}", timeout=30) as resp:
        assert resp.status == 200, f"GET {path} failed: {resp.status}"
        return json.loads(resp.read().decode("utf-8"))


def http_post(path: str, payload: dict) -> dict:
    data = json.dumps(payload, ensure_ascii=False).encode("utf-8")
    req = urllib.request.Request(
        f"{API_BASE}{path}",
        data=data,
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=60) as resp:
        assert resp.status == 200, f"POST {path} failed: {resp.status}"
        return json.loads(resp.read().decode("utf-8"))


def main() -> None:
    print("=== [1] Health & Initial Seed Check ===")
    health = http_get("/api/testplan/health")
    assert health["ok"] is True
    print(f"Health OK: counts={health['counts']}")
    assert health["counts"]["types"] == 19
    assert health["counts"]["items"] == 31
    assert health["counts"]["algs"] == 37
    assert health["counts"]["specs"] == 8
    assert health["counts"]["duts"] == 22

    # Reset clean before starting
    http_post("/api/testplan/reset", {})
    loaded = http_get("/api/testplan/state")
    state = loaded["state"]

    print("\n=== [2] Master Data (Spec, Algorithm, Type, Category) — 2x All Parameters ===")
    # 2x Specs
    for round_no in (1, 2):
        state["specs"].append(
            {"id": f"e2e-spec-{round_no}", "name": f"e2e_vbias_{round_no}", "unit": "V", "def": f"{0.5 * round_no}"}
        )
        # 2x Algorithms (all fields)
        state["algs"].append(
            {
                "id": f"e2e-alg-{round_no}",
                "algorithm": f"e2e_sdk_{round_no} / e2e_var_{round_no}",
                "pins": "PIN_A\nPIN_B",
                "params": f"V_FORCE : REAL [device] ±\nI_COMP : REAL [test]\nMODE_STR : STRING [test]",
                "outputs": f"OUT_RAW_{round_no}",
                "memo": f"E2E Alg round {round_no}",
            }
        )
        # 2x Categories (all fields)
        state["items"].append(
            {
                "id": f"e2e-cat-{round_no}",
                "item": f"E2E_CAT_{round_no}",
                "use_pins": "PA,PB",
                "required_specs": f"polarity,e2e_vbias_{round_no}",
                "optional_specs": "i_force",
                "algorithm": f"e2e_sdk_{round_no} / e2e_var_{round_no}",
                "pin_map": "PIN_A=PA\nPIN_B=PB",
                "params": f"V_FORCE=e2e_vbias_{round_no} * 2\nI_COMP=0.002\nMODE_STR=AUTO_{round_no}",
                "output_map": f"OUT_RAW_{round_no}=E2E_MEAS_{round_no}",
                "memo": f"E2E Cat round {round_no}",
                "signedParams": ["V_FORCE"],
            }
        )
        # 2x Types (all fields)
        state["types"].append(
            {
                "id": f"e2e-type-{round_no}",
                "type": f"E2E_TYPE_{round_no}",
                "subtypes": f"SUB_{round_no}",
                "pin_order": "PA,PB",
                "optional_pins": "PGUARD",
                "categories": f"E2E_CAT_{round_no}",
                "polarity": "N/P",
                "specs": f"polarity,e2e_vbias_{round_no},i_force",
                "memo": f"E2E Type round {round_no}",
            }
        )
        res = http_post("/api/testplan/state/sync", {"state": state})
        assert res["ok"] is True
        reloaded = http_get("/api/testplan/state")["state"]
        assert any(s["name"] == f"e2e_vbias_{round_no}" for s in reloaded["specs"])
        assert any(a["algorithm"] == f"e2e_sdk_{round_no} / e2e_var_{round_no}" for a in reloaded["algs"])
        assert any(it["item"] == f"E2E_CAT_{round_no}" for it in reloaded["items"])
        assert any(t["type"] == f"E2E_TYPE_{round_no}" for t in reloaded["types"])
        state = reloaded
        print(f"  Master Data Round {round_no} persisted & reloaded OK!")

    print("\n=== [3] Module/DUT/Spec CRUD (N-type & P-type) — 2x All Parameters + Math Check ===")
    for round_no, pol in ((1, "N"), (2, "P")):
        dut_id = f"e2e-dut-{round_no}"
        state["duts"].append(
            {
                "id": dut_id,
                "module": f"E2E_MOD_{round_no}",
                "dut": f"E2E_DUT_{pol}_{round_no}",
                "group": f"GRP_{round_no}",
                "type": f"E2E_TYPE_{round_no}",
                "subtype": f"SUB_{round_no}",
                "pins": ["11", "12", "13"],
                "items": f"E2E_CAT_{round_no}",
                "specValues": {
                    "polarity": pol,
                    f"e2e_vbias_{round_no}": "1.25",
                    "i_force": "0.001",
                },
            }
        )
        sync_res = http_post("/api/testplan/state/sync", {"state": state})
        assert sync_res["ok"] is True

        # Verify materialized TP_PLAN_ITEM in DB directly
        plan_res = http_get(f"/api/testplan/plan?q=E2E_DUT_{pol}_{round_no}")
        assert plan_res["total"] == 1, f"Expected 1 plan row, got {plan_res['total']}"
        prow = plan_res["rows"][0]
        rv = json.loads(prow["RESOLVED_VALUES_JSON"])
        outs = json.loads(prow["OUTPUTS_JSON"])
        expected_vforce = 2.5 if pol == "N" else -2.5
        assert rv["V_FORCE"] == expected_vforce, f"Expected V_FORCE={expected_vforce}, got {rv['V_FORCE']}"
        assert rv["PIN_A"] == "11" and rv["PIN_B"] == "12"
        assert outs[0]["name"] == f"E2E_DUT_{pol}_{round_no}~E2E_MEAS_{round_no}_GRP_{round_no}"
        assert prow["ERR_CNT"] == 0, f"Unexpected errors: {prow['ERRS_JSON']}"
        print(f"  DUT Round {round_no} ({pol}-type): V_FORCE={rv['V_FORCE']}, output={outs[0]['name']} OK!")

    print("\n=== [4] Dynamic Pin Addition Safety Test (Key-Value PINS_JSON No-Shift Check) ===")
    fet_type = next(t for t in state["types"] if t["type"] == "FET")
    fet_type["optional_pins"] = "GUARD_EXTRA"
    http_post("/api/testplan/state/sync", {"state": state})
    with sqlite3.connect(str(DB_PATH)) as conn:
        row = conn.execute("SELECT PINS_JSON FROM TP_DUT WHERE DUT_NAME = 'NFET_01' LIMIT 1").fetchone()
        pins_kv = json.loads(row[0])
        assert pins_kv["DRAIN"] == "1" and pins_kv["GATE"] == "2" and pins_kv["SOURCE"] == "3" and pins_kv["BULK"] == "4"
        print(f"  Existing NFET_01 Key-Value pins preserved intact: {pins_kv} OK!")

    print("\n=== [5] Bulk Insert & Query Stress Test (10,000 DUTs -> 30,000 Plan Items) ===")
    bulk_duts = []
    for i in range(1, 10001):
        pol = "N" if i % 2 == 1 else "P"
        bulk_duts.append(
            {
                "dut_id": f"bulk-dut-{i:05d}",
                "module": f"MOD_{(i % 50) + 1:02d}",
                "dut": f"BULK_FET_{i:05d}",
                "group": "NOM" if i % 3 != 0 else "HV",
                "type_code": "FET",
                "subtype": "DEFAULT",
                "polarity": pol,
                "pins": {"DRAIN": "1", "GATE": "2", "SOURCE": "3", "BULK": "4"},
                "specs": {
                    "polarity": pol,
                    "vdd": "0.8" if i % 3 != 0 else "1.2",
                    "width": "1",
                    "length": "0.1",
                    "num": "1",
                    "vd_lin": "0.05",
                    "vd_sat": "0.8",
                    "i_target": "1e-7",
                },
                "selected_cats": ["IOFF", "VT", "IDSAT"],
            }
        )

    bulk_res = http_post("/api/testplan/duts/bulk", {"duts": bulk_duts})
    print(
        f"  Bulk Insert: {bulk_res['inserted_duts']:,} DUTs -> "
        f"{bulk_res['inserted_plan_items']:,} TP_PLAN_ITEM rows in {bulk_res['elapsed_ms']} ms"
    )
    assert bulk_res["inserted_duts"] == 10000
    assert bulk_res["inserted_plan_items"] == 30000

    # Indexed paginated queries over 30,000+ rows
    q1 = http_get("/api/testplan/plan?page=1&page_size=50&type=FET&meas_code=VT")
    print(f"  Query (type=FET, meas_code=VT): total={q1['total']:,}, returned={len(q1['rows'])}, elapsed={q1['elapsed_ms']} ms")
    assert q1["total"] >= 10000 and len(q1["rows"]) == 50

    q2 = http_get("/api/testplan/plan?page=200&page_size=50&type=FET&meas_code=IDSAT")
    print(f"  Deep Page Query (page=200, IDSAT): total={q2['total']:,}, returned={len(q2['rows'])}, elapsed={q2['elapsed_ms']} ms")
    assert len(q2["rows"]) == 50

    # Check SQLite EXPLAIN QUERY PLAN for index usage
    with sqlite3.connect(str(DB_PATH)) as conn:
        plan_sql = conn.execute(
            "EXPLAIN QUERY PLAN SELECT * FROM TP_PLAN_ITEM WHERE REV_ID = 1 AND DUT_TYPE = 'FET' AND MEAS_CODE = 'VT' AND ERR_CNT = 0"
        ).fetchall()
        plan_text = " | ".join(str(r[3]) for r in plan_sql)
        print(f"  EXPLAIN QUERY PLAN: {plan_text}")
        assert "INDEX" in plan_text.upper(), f"Expected index scan, got: {plan_text}"

    print("\n=== [6] Clean Reset Back to Seed State ===")
    reset_res = http_post("/api/testplan/reset", {})
    assert reset_res["ok"] is True
    assert reset_res["counts"]["duts"] == 22
    print(f"  Reset OK: restored {reset_res['counts']}")
    print("\nALL E2E TESTS PASSED!")


if __name__ == "__main__":
    main()
