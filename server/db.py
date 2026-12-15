"""
Lumos-style SQLite3 database layer for Testplan v20 (100% Oracle-compatible schema).
- Uses Key-Value JSON maps for pins_json & specs_json so dynamic pin/spec additions never shift data.
- Materializes TP_PLAN_ITEM with composite indexes for 100,000+ row scalability.
- Supports atomic incremental DUT updates and high-speed bulk inserts.
"""
from __future__ import annotations

import json
import math
import re
import sqlite3
import time
from datetime import datetime
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

BASE_DIR = Path(__file__).resolve().parent
DB_PATH = BASE_DIR / "testplan_v20.db"
SEED_JSON_PATH = BASE_DIR.parent / "src" / "testplan-v20" / "seedData.json"

DUMMY_DEFAULTS = {"i_comp": "0.001", "vstart": "0", "vstep": "0.1", "vstop": "2"}
VALID_PIN_RE = re.compile(r"^[1-9]\d*(_[1-9]\d*)*$")
SAFE_EXPR_RE = re.compile(r"^[\w\s.+\-*/()]*$")
IDENT_RE = re.compile(r"^[A-Za-z_]\w*$")


def now_iso() -> str:
    return datetime.now().strftime("%Y-%m-%d %H:%M:%S")


def split_list(s: Any) -> List[str]:
    if not s:
        return []
    return [x.strip() for x in re.split(r"[,;\n]", str(s)) if x.strip()]


def kv_lines(text: Any) -> List[Tuple[str, str]]:
    out: List[Tuple[str, str]] = []
    for line in str(text or "").splitlines():
        if "=" in line:
            k, v = line.split("=", 1)
            k = k.strip()
            v = v.strip()
            if k:
                out.append((k, v))
    return out


def parse_kv(text: Any) -> Dict[str, str]:
    out: Dict[str, str] = {}
    for part in re.split(r"[;\n]", str(text or "")):
        if "=" in part:
            k, v = part.split("=", 1)
            k = k.strip()
            v = v.strip()
            if k:
                out[k] = v
    return out


def to_num(v: Any) -> Optional[float]:
    s = str(v if v is not None else "").strip()
    if not s:
        return None
    try:
        n = float(s)
        return n if math.isfinite(n) else None
    except ValueError:
        return None


def eval_expr(expr: str, env: Dict[str, float]) -> float:
    if not SAFE_EXPR_RE.match(expr):
        raise ValueError("식 오류")
    res = eval(expr, {"__builtins__": {}}, env)  # noqa: S307
    if not isinstance(res, (int, float)) or not math.isfinite(res):
        raise ValueError("식 오류")
    return float(res)


def r12(x: float) -> float:
    return float(f"{x:.12g}")


def format_typed(ptype: str, val: Any) -> Any:
    if ptype == "REAL" and isinstance(val, (int, float)):
        return r12(float(val))
    if ptype == "INTEGER" and isinstance(val, (int, float)):
        return int(round(val))
    if ptype == "NUM_STRING" and isinstance(val, (int, float)):
        s = str(r12(float(val)))
        return "0" if s == "-0" else s
    return str(val)


class TestplanDB:
    def __init__(self, db_path: Path = DB_PATH):
        self.db_path = Path(db_path)
        self.db_path.parent.mkdir(parents=True, exist_ok=True)
        self.init_schema()
        if self.count_table("TP_TYPE") == 0:
            self.seed_from_json()

    def connect(self) -> sqlite3.Connection:
        conn = sqlite3.connect(str(self.db_path), timeout=30.0)
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA foreign_keys = ON;")
        conn.execute("PRAGMA journal_mode = WAL;")
        conn.execute("PRAGMA synchronous = NORMAL;")
        return conn

    def count_table(self, table: str) -> int:
        with self.connect() as conn:
            return conn.execute(f"SELECT COUNT(*) FROM {table}").fetchone()[0]

    def init_schema(self) -> None:
        ddl = """
        CREATE TABLE IF NOT EXISTS TP_SPEC_DEF (
            SPEC_KEY        TEXT PRIMARY KEY,
            UNIT            TEXT DEFAULT '',
            DEFAULT_VAL     TEXT DEFAULT '',
            CREATED_AT      TEXT NOT NULL,
            UPDATED_AT      TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS TP_TYPE (
            TYPE_CODE       TEXT PRIMARY KEY,
            SUBTYPES        TEXT DEFAULT '',
            POLARITY_RULE   TEXT DEFAULT '',
            SPECS_CSV       TEXT DEFAULT '',
            MEMO            TEXT DEFAULT '',
            CREATED_AT      TEXT NOT NULL,
            UPDATED_AT      TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS TP_TYPE_PIN (
            TYPE_CODE       TEXT NOT NULL,
            PIN_NAME        TEXT NOT NULL,
            SORT_ORDER      INTEGER NOT NULL,
            IS_REQUIRED     INTEGER NOT NULL DEFAULT 1 CHECK (IS_REQUIRED IN (0, 1)),
            PRIMARY KEY (TYPE_CODE, PIN_NAME),
            FOREIGN KEY (TYPE_CODE) REFERENCES TP_TYPE(TYPE_CODE) ON DELETE CASCADE
        );

        CREATE TABLE IF NOT EXISTS TP_ALGORITHM (
            ALGORITHM_ID    TEXT PRIMARY KEY,
            SDK_NAME        TEXT NOT NULL,
            VARIANT         TEXT DEFAULT '',
            PINS_DEF        TEXT DEFAULT '',
            PARAMS_DEF      TEXT DEFAULT '',
            OUTPUTS_DEF     TEXT DEFAULT '',
            MEMO            TEXT DEFAULT '',
            CREATED_AT      TEXT NOT NULL,
            UPDATED_AT      TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS TP_CATEGORY (
            CATEGORY_CODE       TEXT PRIMARY KEY,
            ALGORITHM_ID        TEXT,
            USE_PINS            TEXT DEFAULT '',
            REQUIRED_SPECS      TEXT DEFAULT '',
            OPTIONAL_SPECS      TEXT DEFAULT '',
            PIN_MAP             TEXT DEFAULT '',
            PARAMS_EXPR         TEXT DEFAULT '',
            OUTPUT_MAP          TEXT DEFAULT '',
            SIGNED_PARAMS_JSON  TEXT DEFAULT '[]',
            MEMO                TEXT DEFAULT '',
            CREATED_AT          TEXT NOT NULL,
            UPDATED_AT          TEXT NOT NULL,
            FOREIGN KEY (ALGORITHM_ID) REFERENCES TP_ALGORITHM(ALGORITHM_ID) ON DELETE SET NULL
        );

        CREATE TABLE IF NOT EXISTS TP_TYPE_CATEGORY (
            TYPE_CODE       TEXT NOT NULL,
            CATEGORY_CODE   TEXT NOT NULL,
            SORT_ORDER      INTEGER NOT NULL DEFAULT 1,
            PRIMARY KEY (TYPE_CODE, CATEGORY_CODE),
            FOREIGN KEY (TYPE_CODE) REFERENCES TP_TYPE(TYPE_CODE) ON DELETE CASCADE,
            FOREIGN KEY (CATEGORY_CODE) REFERENCES TP_CATEGORY(CATEGORY_CODE) ON DELETE CASCADE
        );

        CREATE TABLE IF NOT EXISTS TP_PLAN_REVISION (
            REV_ID          INTEGER PRIMARY KEY AUTOINCREMENT,
            REV_NAME        TEXT NOT NULL,
            STATUS          TEXT NOT NULL DEFAULT 'DRAFT' CHECK (STATUS IN ('DRAFT', 'RELEASED', 'ARCHIVED')),
            CREATED_AT      TEXT NOT NULL,
            UPDATED_AT      TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS TP_DUT (
            DUT_ID                  TEXT PRIMARY KEY,
            REV_ID                  INTEGER NOT NULL,
            MODULE_NAME             TEXT NOT NULL,
            DUT_NAME                TEXT NOT NULL,
            GRP_NAME                TEXT NOT NULL DEFAULT 'DEFAULT',
            TYPE_CODE               TEXT NOT NULL,
            SUBTYPE                 TEXT NOT NULL DEFAULT 'DEFAULT',
            POLARITY                TEXT DEFAULT '',
            PINS_JSON               TEXT NOT NULL DEFAULT '{}',
            SPECS_JSON              TEXT NOT NULL DEFAULT '{}',
            SELECTED_CATS_JSON      TEXT NOT NULL DEFAULT '[]',
            CREATED_AT              TEXT NOT NULL,
            UPDATED_AT              TEXT NOT NULL,
            FOREIGN KEY (REV_ID) REFERENCES TP_PLAN_REVISION(REV_ID) ON DELETE CASCADE,
            FOREIGN KEY (TYPE_CODE) REFERENCES TP_TYPE(TYPE_CODE),
            UNIQUE (REV_ID, MODULE_NAME, DUT_NAME, GRP_NAME)
        );

        CREATE TABLE IF NOT EXISTS TP_PLAN_ITEM (
            PLAN_ITEM_ID            TEXT PRIMARY KEY,
            REV_ID                  INTEGER NOT NULL,
            DUT_ID                  TEXT NOT NULL,
            SEQ_NO                  INTEGER NOT NULL,
            ITEM_KEY                TEXT NOT NULL,
            MODULE_NAME             TEXT NOT NULL,
            DUT_NAME                TEXT NOT NULL,
            GRP_NAME                TEXT NOT NULL,
            DUT_TYPE                TEXT NOT NULL,
            SUBTYPE                 TEXT,
            POLARITY                TEXT DEFAULT '',
            MEAS_CODE               TEXT NOT NULL,
            SDK_ALGORITHM           TEXT DEFAULT '',
            OUTPUTS_JSON            TEXT NOT NULL DEFAULT '[]',
            RESOLVED_VALUES_JSON    TEXT NOT NULL DEFAULT '{}',
            PARAM_OWNERS_JSON       TEXT NOT NULL DEFAULT '{}',
            ERR_CNT                 INTEGER NOT NULL DEFAULT 0,
            ERRS_JSON               TEXT DEFAULT '[]',
            WARNS_JSON              TEXT DEFAULT '[]',
            CREATED_AT              TEXT NOT NULL,
            FOREIGN KEY (REV_ID) REFERENCES TP_PLAN_REVISION(REV_ID) ON DELETE CASCADE,
            FOREIGN KEY (DUT_ID) REFERENCES TP_DUT(DUT_ID) ON DELETE CASCADE
        );

        CREATE TABLE IF NOT EXISTS TP_CHANGE_LOG (
            LOG_ID          INTEGER PRIMARY KEY AUTOINCREMENT,
            ENTITY_TYPE     TEXT NOT NULL,
            ENTITY_KEY      TEXT NOT NULL,
            ACTION          TEXT NOT NULL,
            PAYLOAD_JSON    TEXT DEFAULT '{}',
            CREATED_AT      TEXT NOT NULL
        );

        CREATE INDEX IF NOT EXISTS IDX_TP_DUT_REV_TYPE    ON TP_DUT (REV_ID, TYPE_CODE);
        CREATE INDEX IF NOT EXISTS IDX_TP_DUT_REV_MOD     ON TP_DUT (REV_ID, MODULE_NAME, DUT_NAME);
        CREATE INDEX IF NOT EXISTS IDX_TP_PLAN_REV_SEQ    ON TP_PLAN_ITEM (REV_ID, SEQ_NO);
        CREATE INDEX IF NOT EXISTS IDX_TP_PLAN_REV_FILTER ON TP_PLAN_ITEM (REV_ID, DUT_TYPE, MEAS_CODE, ERR_CNT);
        CREATE INDEX IF NOT EXISTS IDX_TP_PLAN_DUT        ON TP_PLAN_ITEM (DUT_ID);
        CREATE INDEX IF NOT EXISTS IDX_TP_PLAN_ITEM_KEY   ON TP_PLAN_ITEM (REV_ID, ITEM_KEY);
        CREATE INDEX IF NOT EXISTS IDX_TP_CAT_ALG         ON TP_CATEGORY (ALGORITHM_ID);
        """
        with self.connect() as conn:
            conn.executescript(ddl)

    def get_active_rev_id(self, conn: sqlite3.Connection) -> int:
        row = conn.execute(
            "SELECT REV_ID FROM TP_PLAN_REVISION WHERE STATUS = 'DRAFT' ORDER BY REV_ID DESC LIMIT 1"
        ).fetchone()
        if row:
            return int(row["REV_ID"])
        ts = now_iso()
        cur = conn.execute(
            "INSERT INTO TP_PLAN_REVISION (REV_NAME, STATUS, CREATED_AT, UPDATED_AT) VALUES (?, 'DRAFT', ?, ?)",
            ("v20_DRAFT_01", ts, ts),
        )
        return int(cur.lastrowid)

    def seed_from_json(self, seed_path: Path = SEED_JSON_PATH) -> Dict[str, int]:
        raw = json.loads(Path(seed_path).read_text(encoding="utf-8"))
        ts = now_iso()
        with self.connect() as conn:
            conn.execute("PRAGMA foreign_keys = OFF;")
            for tbl in (
                "TP_PLAN_ITEM",
                "TP_DUT",
                "TP_TYPE_CATEGORY",
                "TP_CATEGORY",
                "TP_ALGORITHM",
                "TP_TYPE_PIN",
                "TP_TYPE",
                "TP_SPEC_DEF",
                "TP_PLAN_REVISION",
            ):
                conn.execute(f"DELETE FROM {tbl}")
            conn.execute("PRAGMA foreign_keys = ON;")

            rev_id = self.get_active_rev_id(conn)

            # 1. Specs
            for s in raw.get("specs", []):
                conn.execute(
                    "INSERT OR REPLACE INTO TP_SPEC_DEF (SPEC_KEY, UNIT, DEFAULT_VAL, CREATED_AT, UPDATED_AT) VALUES (?,?,?,?,?)",
                    (str(s.get("name", "")).strip(), str(s.get("unit", "")), str(s.get("def", "")), ts, ts),
                )

            # 2. Algorithms (normV19: SDK 이름(슬래시 앞부분) 단위로 병합 정규화)
            raw_algs = raw.get("algs", [])
            raw_alg_by_exact: Dict[str, Dict[str, Any]] = {}
            sdk_order: List[str] = []
            by_sdk: Dict[str, List[Dict[str, Any]]] = {}

            def _sdk_name(val: Any) -> str:
                return str(val or "").split(" / ")[0].strip()

            def _split_kl(val: Any) -> List[str]:
                return [x.strip() for x in re.split(r"[,\n]", str(val or "")) if x.strip()]

            def _parse_alg_pars(text: str) -> List[Dict[str, Any]]:
                dom = "test"
                res: List[Dict[str, Any]] = []
                for raw_line in str(text or "").splitlines():
                    line = raw_line.strip()
                    if not line:
                        continue
                    if line == "[소자]":
                        dom = "device"
                        continue
                    if line == "[테스트]":
                        dom = "test"
                        continue
                    if ":" in line:
                        nm, rest_str = line.split(":", 1)
                        rest = rest_str.split(":")
                    else:
                        nm, rest = line, [""]
                    nm = nm.strip()
                    ty = (rest[0] or "").strip() or "STRING"
                    signed = len(rest) > 1 and rest[1].strip() == "±"
                    if nm:
                        res.append({"name": nm, "type": ty, "domain": dom, "signed": signed})
                return res

            def _maj(vals: List[str]) -> str:
                counts: Dict[str, int] = {}
                best = vals[0] if vals else ""
                for v in vals:
                    counts[v] = counts.get(v, 0) + 1
                    if counts[v] > counts.get(best, 0):
                        best = v
                return best

            for a in raw_algs:
                exact = str(a.get("algorithm", "")).strip()
                if exact and exact not in raw_alg_by_exact:
                    raw_alg_by_exact[exact] = a
                sdk = _sdk_name(exact)
                if not sdk:
                    continue
                if sdk not in by_sdk:
                    by_sdk[sdk] = []
                    sdk_order.append(sdk)
                by_sdk[sdk].append(a)

            alg_ids = set()
            for sdk in sdk_order:
                group_rows = by_sdk[sdk]
                p_names: List[str] = []
                p_info: Dict[str, Dict[str, List[str]]] = {}
                pins_u: List[str] = []
                outs_u: List[str] = []
                for r in group_rows:
                    for p in _parse_alg_pars(str(r.get("params", ""))):
                        if p["name"] not in p_info:
                            p_info[p["name"]] = {"types": [], "doms": []}
                            p_names.append(p["name"])
                        p_info[p["name"]]["types"].append(p["type"])
                        p_info[p["name"]]["doms"].append(p["domain"])
                    for k in _split_kl(r.get("pin_keys", r.get("pins", ""))):
                        if k not in pins_u:
                            pins_u.append(k)
                    for k in _split_kl(r.get("outputs", "")):
                        if k not in outs_u:
                            outs_u.append(k)
                dev_lines = [f"{n}:{_maj(p_info[n]['types'])}" for n in p_names if _maj(p_info[n]["doms"]) == "device"]
                test_lines = [f"{n}:{_maj(p_info[n]['types'])}" for n in p_names if _maj(p_info[n]["doms"]) != "device"]
                ser_lines: List[str] = []
                if dev_lines:
                    ser_lines.append("[소자]")
                    ser_lines.extend(dev_lines)
                if test_lines:
                    ser_lines.append("[테스트]")
                    ser_lines.extend(test_lines)
                alg_ids.add(sdk)
                conn.execute(
                    """INSERT OR REPLACE INTO TP_ALGORITHM
                       (ALGORITHM_ID, SDK_NAME, VARIANT, PINS_DEF, PARAMS_DEF, OUTPUTS_DEF, MEMO, CREATED_AT, UPDATED_AT)
                       VALUES (?,?,?,?,?,?,?,?,?)""",
                    (
                        sdk,
                        sdk,
                        "",
                        ", ".join(pins_u),
                        "\n".join(ser_lines),
                        ", ".join(outs_u),
                        str(group_rows[0].get("memo", "")),
                        ts,
                        ts,
                    ),
                )

            # 3. Types + Pins
            type_pins_map: Dict[str, List[str]] = {}
            for t in raw.get("types", []):
                tc = str(t.get("type", "")).strip()
                if not tc:
                    continue
                conn.execute(
                    """INSERT OR REPLACE INTO TP_TYPE
                       (TYPE_CODE, SUBTYPES, POLARITY_RULE, SPECS_CSV, MEMO, CREATED_AT, UPDATED_AT)
                       VALUES (?,?,?,?,?,?,?)""",
                    (tc, str(t.get("subtypes", "")), str(t.get("polarity", "")), str(t.get("specs", "")), str(t.get("memo", "")), ts, ts),
                )
                req_pins = split_list(t.get("pin_order", ""))
                opt_pins = split_list(t.get("optional_pins", ""))
                all_pins = req_pins + opt_pins
                type_pins_map[tc] = all_pins
                for idx, pn in enumerate(req_pins, start=1):
                    conn.execute(
                        "INSERT OR REPLACE INTO TP_TYPE_PIN (TYPE_CODE, PIN_NAME, SORT_ORDER, IS_REQUIRED) VALUES (?,?,?,1)",
                        (tc, pn, idx),
                    )
                for idx, pn in enumerate(opt_pins, start=len(req_pins) + 1):
                    conn.execute(
                        "INSERT OR REPLACE INTO TP_TYPE_PIN (TYPE_CODE, PIN_NAME, SORT_ORDER, IS_REQUIRED) VALUES (?,?,?,0)",
                        (tc, pn, idx),
                    )

            # 4. Categories
            cat_codes = set()
            for it in raw.get("items", []):
                cc = str(it.get("item", "")).strip()
                if not cc:
                    continue
                orig_alg = str(it.get("algorithm", "")).strip()
                alg = _sdk_name(orig_alg) or None
                if alg and alg not in alg_ids:
                    alg = None
                src_alg = raw_alg_by_exact.get(orig_alg)
                sg_from_src = [p["name"] for p in _parse_alg_pars(str(src_alg.get("params", ""))) if p["signed"]] if src_alg else []
                sg_list = it.get("_sg") or sg_from_src
                cat_codes.add(cc)
                conn.execute(
                    """INSERT OR REPLACE INTO TP_CATEGORY
                       (CATEGORY_CODE, ALGORITHM_ID, USE_PINS, REQUIRED_SPECS, OPTIONAL_SPECS, PIN_MAP, PARAMS_EXPR, OUTPUT_MAP, SIGNED_PARAMS_JSON, MEMO, CREATED_AT, UPDATED_AT)
                       VALUES (?,?,?,?,?,?,?,?,?,?,?,?)""",
                    (
                        cc,
                        alg,
                        str(it.get("use_pins", "")),
                        str(it.get("required_specs", "")),
                        str(it.get("optional_specs", "")),
                        str(it.get("pin_map", "")),
                        str(it.get("params", "")),
                        str(it.get("output_map", "")),
                        json.dumps(sg_list, ensure_ascii=False),
                        str(it.get("memo", "")),
                        ts,
                        ts,
                    ),
                )

            # 5. Type <-> Category N:M
            for t in raw.get("types", []):
                tc = str(t.get("type", "")).strip()
                for idx, cc in enumerate(split_list(t.get("categories", "")), start=1):
                    if cc in cat_codes:
                        conn.execute(
                            "INSERT OR REPLACE INTO TP_TYPE_CATEGORY (TYPE_CODE, CATEGORY_CODE, SORT_ORDER) VALUES (?,?,?)",
                            (tc, cc, idx),
                        )

            # 6. DUTs (convert positional pins array -> Key-Value map!)
            for idx, d in enumerate(raw.get("duts", []), start=1):
                tc = str(d.get("type", "")).strip()
                slots = type_pins_map.get(tc, [])
                raw_pins = d.get("pins", []) or []
                pins_obj: Dict[str, str] = {}
                for si, slot_name in enumerate(slots):
                    if si < len(raw_pins) and str(raw_pins[si]).strip():
                        pins_obj[slot_name] = str(raw_pins[si]).strip()

                sv = dict(d.get("sv", {})) if isinstance(d.get("sv"), dict) else parse_kv(d.get("spec", ""))
                pol = str(sv.get("polarity") or d.get("pol") or "").strip()
                if pol:
                    sv["polarity"] = pol
                selected_cats = split_list(d.get("items", ""))

                conn.execute(
                    """INSERT INTO TP_DUT
                       (DUT_ID, REV_ID, MODULE_NAME, DUT_NAME, GRP_NAME, TYPE_CODE, SUBTYPE, POLARITY, PINS_JSON, SPECS_JSON, SELECTED_CATS_JSON, CREATED_AT, UPDATED_AT)
                       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)""",
                    (
                        f"dut-{idx}",
                        rev_id,
                        str(d.get("module", "")).strip(),
                        str(d.get("dut", "")).strip(),
                        str(d.get("group", "") or "DEFAULT").strip(),
                        tc,
                        str(d.get("subtype", "") or "DEFAULT").strip(),
                        pol,
                        json.dumps(pins_obj, ensure_ascii=False),
                        json.dumps(sv, ensure_ascii=False),
                        json.dumps(selected_cats, ensure_ascii=False),
                        ts,
                        ts,
                    ),
                )

            plan_count = self.rebuild_plan_for_rev(conn, rev_id)
            conn.commit()
            return {"duts": len(raw.get("duts", [])), "plan_items": plan_count}

    def _load_master_cache(self, conn: sqlite3.Connection) -> Dict[str, Any]:
        types = {r["TYPE_CODE"]: dict(r) for r in conn.execute("SELECT * FROM TP_TYPE")}
        type_pins: Dict[str, List[Tuple[str, int]]] = {}
        for r in conn.execute("SELECT TYPE_CODE, PIN_NAME, IS_REQUIRED FROM TP_TYPE_PIN ORDER BY TYPE_CODE, SORT_ORDER"):
            type_pins.setdefault(r["TYPE_CODE"], []).append((r["PIN_NAME"], int(r["IS_REQUIRED"])))
        type_cats: Dict[str, List[str]] = {}
        for r in conn.execute("SELECT TYPE_CODE, CATEGORY_CODE FROM TP_TYPE_CATEGORY ORDER BY TYPE_CODE, SORT_ORDER"):
            type_cats.setdefault(r["TYPE_CODE"], []).append(r["CATEGORY_CODE"])
        cats = {r["CATEGORY_CODE"]: dict(r) for r in conn.execute("SELECT * FROM TP_CATEGORY")}
        algs = {r["ALGORITHM_ID"]: dict(r) for r in conn.execute("SELECT * FROM TP_ALGORITHM")}
        return {"types": types, "type_pins": type_pins, "type_cats": type_cats, "cats": cats, "algs": algs}

    def _compute_plan_rows_for_dut(self, dut_row: Dict[str, Any], master: Dict[str, Any], seq_start: int = 1) -> List[Dict[str, Any]]:
        tc = dut_row["TYPE_CODE"]
        td = master["types"].get(tc)
        if not td:
            return []

        pin_defs = master["type_pins"].get(tc, [])
        req_pins = [p for p, req in pin_defs if req == 1]
        pins_map: Dict[str, str] = json.loads(dut_row["PINS_JSON"] or "{}")
        specs_map: Dict[str, str] = json.loads(dut_row["SPECS_JSON"] or "{}")
        selected_cats: List[str] = json.loads(dut_row["SELECTED_CATS_JSON"] or "[]")
        pol = str(dut_row.get("POLARITY") or specs_map.get("polarity") or "").strip()

        base_errs: List[str] = []
        for pn in req_pins:
            pv = str(pins_map.get(pn, "")).strip()
            if not pv:
                base_errs.append(f"핀 미입력 ({pn})")
            elif not VALID_PIN_RE.match(pv):
                base_errs.append(f"핀 형식 오류 ({pn}={pv})")

        vars_env: Dict[str, float] = {"sign": -1.0 if pol == "P" else 1.0}
        for k, v in specs_map.items():
            n = to_num(v)
            if n is not None and IDENT_RE.match(k):
                vars_env[k.lower()] = n

        allowed = master["type_cats"].get(tc, [])
        active_cats = [c for c in allowed if c in selected_cats]
        out_rows: List[Dict[str, Any]] = []
        seq = seq_start

        for cc in active_cats:
            cat = master["cats"].get(cc)
            if not cat:
                continue
            errs = list(base_errs)
            alg = master["algs"].get(cat["ALGORITHM_ID"]) if cat["ALGORITHM_ID"] else None
            ipins = split_list(cat["USE_PINS"]) or req_pins
            pmap = {v: k for k, v in kv_lines(cat["PIN_MAP"])}
            rv: Dict[str, Any] = {}
            owners: Dict[str, str] = {}

            for pn in ipins:
                akey = pmap.get(pn)
                if not akey:
                    errs.append(f"핀 맵핑 없음: {pn}")
                    continue
                pval = str(pins_map.get(pn, "")).strip()
                if pval:
                    rv[akey] = pval.replace("_", " ")

            # Parse algorithm param metadata
            alg_meta: Dict[str, Tuple[str, str, bool]] = {}
            signed_list = set(json.loads(cat.get("SIGNED_PARAMS_JSON") or "[]"))
            if alg:
                for line in str(alg.get("PARAMS_DEF") or "").splitlines():
                    ln = line.strip()
                    if not ln:
                        continue
                    pname = re.split(r"[:|\s±]", ln, maxsplit=1)[0].strip()
                    if not pname:
                        continue
                    tm = re.search(r"\b(REAL_LIST|REAL|INTEGER|NUM_STRING|STRING)\b", ln)
                    dm = re.search(r"\b(device|test)\b", ln, re.IGNORECASE)
                    alg_meta[pname] = (
                        tm.group(1) if tm else "STRING",
                        dm.group(1).lower() if dm else "test",
                        ("±" in ln) or (pname in signed_list),
                    )

            plist = kv_lines(cat["PARAMS_EXPR"])
            if not plist:
                for k, v in specs_map.items():
                    if k == "polarity" or not str(v).strip():
                        continue
                    n = to_num(v)
                    rv[k] = n if n is not None else str(v).strip()
                    owners[k] = "device"
            else:
                for pname, expr in plist:
                    ptype, domain, is_signed = alg_meta.get(pname, ("STRING", "test", False))
                    sg = vars_env["sign"] if is_signed else 1.0
                    try:
                        if ptype == "REAL_LIST":
                            vals = []
                            for tok in split_list(expr):
                                n = to_num(tok)
                                v0 = n if n is not None else eval_expr(tok, vars_env)
                                vals.append(str(format_typed("REAL", v0 * sg)))
                            rv[pname] = ",".join(vals)
                        elif ptype == "STRING":
                            rv[pname] = expr
                        else:
                            n = to_num(expr)
                            v0 = n if n is not None else eval_expr(expr, vars_env)
                            rv[pname] = format_typed(ptype, v0 * sg)
                        owners[pname] = domain
                    except Exception as exc:
                        errs.append(f"인자 계산 실패: {pname} ({exc})")

            grp = dut_row["GRP_NAME"]
            dname = dut_row["DUT_NAME"]
            outputs = []
            for sk, ocode in kv_lines(cat["OUTPUT_MAP"]):
                oname = f"{dname}~{ocode}" if grp == "DEFAULT" else f"{dname}~{ocode}_{grp}"
                outputs.append({"code": ocode, "name": oname, "source_key": sk, "enabled": True})

            sdk_alg = alg["SDK_NAME"] if alg else ""
            out_rows.append(
                {
                    "PLAN_ITEM_ID": f"{dut_row['DUT_ID']}__{cc}",
                    "REV_ID": dut_row["REV_ID"],
                    "DUT_ID": dut_row["DUT_ID"],
                    "SEQ_NO": seq,
                    "ITEM_KEY": f"{dut_row['MODULE_NAME']}.{dname}.{grp}.{cc}",
                    "MODULE_NAME": dut_row["MODULE_NAME"],
                    "DUT_NAME": dname,
                    "GRP_NAME": grp,
                    "DUT_TYPE": tc,
                    "SUBTYPE": None if dut_row["SUBTYPE"] == "DEFAULT" else dut_row["SUBTYPE"],
                    "POLARITY": pol,
                    "MEAS_CODE": cc,
                    "SDK_ALGORITHM": sdk_alg,
                    "OUTPUTS_JSON": json.dumps(outputs, ensure_ascii=False),
                    "RESOLVED_VALUES_JSON": json.dumps(rv, ensure_ascii=False),
                    "PARAM_OWNERS_JSON": json.dumps(owners, ensure_ascii=False),
                    "ERR_CNT": len(errs),
                    "ERRS_JSON": json.dumps(errs, ensure_ascii=False),
                    "WARNS_JSON": "[]",
                    "CREATED_AT": now_iso(),
                }
            )
            seq += 1
        return out_rows

    def rebuild_plan_for_rev(self, conn: sqlite3.Connection, rev_id: int) -> int:
        master = self._load_master_cache(conn)
        conn.execute("DELETE FROM TP_PLAN_ITEM WHERE REV_ID = ?", (rev_id,))
        duts = [dict(r) for r in conn.execute("SELECT * FROM TP_DUT WHERE REV_ID = ? ORDER BY ROWID", (rev_id,))]
        batch: List[Tuple[Any, ...]] = []
        seq = 1
        for d in duts:
            rows = self._compute_plan_rows_for_dut(d, master, seq_start=seq)
            for r in rows:
                batch.append(
                    (
                        r["PLAN_ITEM_ID"], r["REV_ID"], r["DUT_ID"], r["SEQ_NO"], r["ITEM_KEY"],
                        r["MODULE_NAME"], r["DUT_NAME"], r["GRP_NAME"], r["DUT_TYPE"], r["SUBTYPE"],
                        r["POLARITY"], r["MEAS_CODE"], r["SDK_ALGORITHM"], r["OUTPUTS_JSON"],
                        r["RESOLVED_VALUES_JSON"], r["PARAM_OWNERS_JSON"], r["ERR_CNT"],
                        r["ERRS_JSON"], r["WARNS_JSON"], r["CREATED_AT"],
                    )
                )
            seq += len(rows)

        if batch:
            conn.executemany(
                """INSERT INTO TP_PLAN_ITEM
                   (PLAN_ITEM_ID, REV_ID, DUT_ID, SEQ_NO, ITEM_KEY, MODULE_NAME, DUT_NAME, GRP_NAME,
                    DUT_TYPE, SUBTYPE, POLARITY, MEAS_CODE, SDK_ALGORITHM, OUTPUTS_JSON,
                    RESOLVED_VALUES_JSON, PARAM_OWNERS_JSON, ERR_CNT, ERRS_JSON, WARNS_JSON, CREATED_AT)
                   VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)""",
                batch,
            )
        return len(batch)

    def get_frontend_state(self) -> Dict[str, Any]:
        with self.connect() as conn:
            rev_id = self.get_active_rev_id(conn)
            specs = [
                {"id": f"spec-{i+1}", "name": r["SPEC_KEY"], "unit": r["UNIT"], "def": r["DEFAULT_VAL"]}
                for i, r in enumerate(conn.execute("SELECT * FROM TP_SPEC_DEF ORDER BY ROWID"))
            ]
            algs = [
                {
                    "id": f"alg-{i+1}",
                    "algorithm": r["ALGORITHM_ID"],
                    "pins": r["PINS_DEF"],
                    "params": r["PARAMS_DEF"],
                    "outputs": r["OUTPUTS_DEF"],
                    "memo": r["MEMO"],
                }
                for i, r in enumerate(conn.execute("SELECT * FROM TP_ALGORITHM ORDER BY ROWID"))
            ]

            pins_by_type: Dict[str, Tuple[List[str], List[str]]] = {}
            for r in conn.execute("SELECT TYPE_CODE, PIN_NAME, IS_REQUIRED FROM TP_TYPE_PIN ORDER BY TYPE_CODE, SORT_ORDER"):
                req_l, opt_l = pins_by_type.setdefault(r["TYPE_CODE"], ([], []))
                (req_l if r["IS_REQUIRED"] == 1 else opt_l).append(r["PIN_NAME"])

            cats_by_type: Dict[str, List[str]] = {}
            for r in conn.execute("SELECT TYPE_CODE, CATEGORY_CODE FROM TP_TYPE_CATEGORY ORDER BY TYPE_CODE, SORT_ORDER"):
                cats_by_type.setdefault(r["TYPE_CODE"], []).append(r["CATEGORY_CODE"])

            types = []
            for i, r in enumerate(conn.execute("SELECT * FROM TP_TYPE ORDER BY ROWID")):
                tc = r["TYPE_CODE"]
                req_l, opt_l = pins_by_type.get(tc, ([], []))
                types.append(
                    {
                        "id": f"type-{i+1}",
                        "type": tc,
                        "subtypes": r["SUBTYPES"],
                        "pin_order": ",".join(req_l),
                        "optional_pins": ",".join(opt_l),
                        "categories": ",".join(cats_by_type.get(tc, [])),
                        "polarity": r["POLARITY_RULE"],
                        "specs": r["SPECS_CSV"],
                        "memo": r["MEMO"],
                    }
                )

            items = [
                {
                    "id": f"item-{i+1}",
                    "item": r["CATEGORY_CODE"],
                    "use_pins": r["USE_PINS"],
                    "required_specs": r["REQUIRED_SPECS"],
                    "optional_specs": r["OPTIONAL_SPECS"],
                    "algorithm": r["ALGORITHM_ID"] or "",
                    "params": r["PARAMS_EXPR"],
                    "pin_map": r["PIN_MAP"],
                    "output_map": r["OUTPUT_MAP"],
                    "memo": r["MEMO"],
                    "signedParams": json.loads(r["SIGNED_PARAMS_JSON"] or "[]"),
                }
                for i, r in enumerate(conn.execute("SELECT * FROM TP_CATEGORY ORDER BY ROWID"))
            ]

            duts = []
            for r in conn.execute("SELECT * FROM TP_DUT WHERE REV_ID = ? ORDER BY ROWID LIMIT 500", (rev_id,)):
                tc = r["TYPE_CODE"]
                req_l, opt_l = pins_by_type.get(tc, ([], []))
                slots = req_l + opt_l
                pmap = json.loads(r["PINS_JSON"] or "{}")
                duts.append(
                    {
                        "id": r["DUT_ID"],
                        "module": r["MODULE_NAME"],
                        "dut": r["DUT_NAME"],
                        "group": r["GRP_NAME"],
                        "type": tc,
                        "subtype": r["SUBTYPE"],
                        "pins": [str(pmap.get(sn, "")) for sn in slots],
                        "items": ",".join(json.loads(r["SELECTED_CATS_JSON"] or "[]")),
                        "specValues": json.loads(r["SPECS_JSON"] or "{}"),
                    }
                )

            total_duts = conn.execute("SELECT COUNT(*) FROM TP_DUT WHERE REV_ID = ?", (rev_id,)).fetchone()[0]
            total_plan = conn.execute("SELECT COUNT(*) FROM TP_PLAN_ITEM WHERE REV_ID = ?", (rev_id,)).fetchone()[0]
            return {
                "rev_id": rev_id,
                "counts": {"duts": total_duts, "plan_items": total_plan, "types": len(types), "items": len(items), "algs": len(algs), "specs": len(specs)},
                "state": {"types": types, "items": items, "algs": algs, "specs": specs, "duts": duts},
            }

    def sync_frontend_state(self, state: Dict[str, Any]) -> Dict[str, Any]:
        ts = now_iso()
        with self.connect() as conn:
            rev_id = self.get_active_rev_id(conn)
            conn.execute("PRAGMA foreign_keys = OFF;")
            for tbl in ("TP_PLAN_ITEM", "TP_DUT", "TP_TYPE_CATEGORY", "TP_CATEGORY", "TP_ALGORITHM", "TP_TYPE_PIN", "TP_TYPE", "TP_SPEC_DEF"):
                conn.execute(f"DELETE FROM {tbl}" + (" WHERE REV_ID = ?" if tbl in ("TP_DUT", "TP_PLAN_ITEM") else ""), (rev_id,) if tbl in ("TP_DUT", "TP_PLAN_ITEM") else ())
            conn.execute("PRAGMA foreign_keys = ON;")

            for s in state.get("specs", []):
                sk = str(s.get("name", "")).strip()
                if sk:
                    conn.execute(
                        "INSERT OR REPLACE INTO TP_SPEC_DEF (SPEC_KEY, UNIT, DEFAULT_VAL, CREATED_AT, UPDATED_AT) VALUES (?,?,?,?,?)",
                        (sk, str(s.get("unit", "")), str(s.get("def", "")), ts, ts),
                    )

            alg_ids = set()
            for a in state.get("algs", []):
                aid = str(a.get("algorithm", "")).strip()
                if not aid:
                    continue
                parts = [p.strip() for p in aid.split("/", 1)]
                alg_ids.add(aid)
                conn.execute(
                    """INSERT OR REPLACE INTO TP_ALGORITHM
                       (ALGORITHM_ID, SDK_NAME, VARIANT, PINS_DEF, PARAMS_DEF, OUTPUTS_DEF, MEMO, CREATED_AT, UPDATED_AT)
                       VALUES (?,?,?,?,?,?,?,?,?)""",
                    (aid, parts[0], parts[1] if len(parts) > 1 else "", str(a.get("pins", "")), str(a.get("params", "")), str(a.get("outputs", "")), str(a.get("memo", "")), ts, ts),
                )

            type_pins_map: Dict[str, List[str]] = {}
            for t in state.get("types", []):
                tc = str(t.get("type", "")).strip()
                if not tc:
                    continue
                conn.execute(
                    """INSERT OR REPLACE INTO TP_TYPE
                       (TYPE_CODE, SUBTYPES, POLARITY_RULE, SPECS_CSV, MEMO, CREATED_AT, UPDATED_AT)
                       VALUES (?,?,?,?,?,?,?)""",
                    (tc, str(t.get("subtypes", "")), str(t.get("polarity", "")), str(t.get("specs", "")), str(t.get("memo", "")), ts, ts),
                )
                req_p = split_list(t.get("pin_order", ""))
                opt_p = split_list(t.get("optional_pins", ""))
                type_pins_map[tc] = req_p + opt_p
                for i, pn in enumerate(req_p, start=1):
                    conn.execute("INSERT OR REPLACE INTO TP_TYPE_PIN (TYPE_CODE, PIN_NAME, SORT_ORDER, IS_REQUIRED) VALUES (?,?,?,1)", (tc, pn, i))
                for i, pn in enumerate(opt_p, start=len(req_p) + 1):
                    conn.execute("INSERT OR REPLACE INTO TP_TYPE_PIN (TYPE_CODE, PIN_NAME, SORT_ORDER, IS_REQUIRED) VALUES (?,?,?,0)", (tc, pn, i))

            cat_codes = set()
            for it in state.get("items", []):
                cc = str(it.get("item", "")).strip()
                if not cc:
                    continue
                alg = str(it.get("algorithm", "")).strip() or None
                if alg and alg not in alg_ids:
                    alg = None
                cat_codes.add(cc)
                conn.execute(
                    """INSERT OR REPLACE INTO TP_CATEGORY
                       (CATEGORY_CODE, ALGORITHM_ID, USE_PINS, REQUIRED_SPECS, OPTIONAL_SPECS, PIN_MAP, PARAMS_EXPR, OUTPUT_MAP, SIGNED_PARAMS_JSON, MEMO, CREATED_AT, UPDATED_AT)
                       VALUES (?,?,?,?,?,?,?,?,?,?,?,?)""",
                    (
                        cc, alg, str(it.get("use_pins", "")), str(it.get("required_specs", "")),
                        str(it.get("optional_specs", "")), str(it.get("pin_map", "")), str(it.get("params", "")),
                        str(it.get("output_map", "")), json.dumps(it.get("signedParams", []), ensure_ascii=False),
                        str(it.get("memo", "")), ts, ts,
                    ),
                )

            for t in state.get("types", []):
                tc = str(t.get("type", "")).strip()
                for i, cc in enumerate(split_list(t.get("categories", "")), start=1):
                    if cc in cat_codes:
                        conn.execute("INSERT OR REPLACE INTO TP_TYPE_CATEGORY (TYPE_CODE, CATEGORY_CODE, SORT_ORDER) VALUES (?,?,?)", (tc, cc, i))

            for idx, d in enumerate(state.get("duts", []), start=1):
                tc = str(d.get("type", "")).strip()
                if tc not in type_pins_map:
                    continue
                slots = type_pins_map[tc]
                raw_pins = d.get("pins", []) or []
                pins_obj = {sn: str(raw_pins[si]).strip() for si, sn in enumerate(slots) if si < len(raw_pins) and str(raw_pins[si]).strip()}
                sv = d.get("specValues", {}) or {}
                pol = str(sv.get("polarity", "")).strip()
                conn.execute(
                    """INSERT OR REPLACE INTO TP_DUT
                       (DUT_ID, REV_ID, MODULE_NAME, DUT_NAME, GRP_NAME, TYPE_CODE, SUBTYPE, POLARITY, PINS_JSON, SPECS_JSON, SELECTED_CATS_JSON, CREATED_AT, UPDATED_AT)
                       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)""",
                    (
                        str(d.get("id") or f"dut-{idx}"),
                        rev_id,
                        str(d.get("module", "")).strip(),
                        str(d.get("dut", "")).strip(),
                        str(d.get("group", "") or "DEFAULT").strip(),
                        tc,
                        str(d.get("subtype", "") or "DEFAULT").strip(),
                        pol,
                        json.dumps(pins_obj, ensure_ascii=False),
                        json.dumps(sv, ensure_ascii=False),
                        json.dumps(split_list(d.get("items", "")), ensure_ascii=False),
                        ts,
                        ts,
                    ),
                )

            plan_count = self.rebuild_plan_for_rev(conn, rev_id)
            conn.execute(
                "INSERT INTO TP_CHANGE_LOG (ENTITY_TYPE, ENTITY_KEY, ACTION, PAYLOAD_JSON, CREATED_AT) VALUES ('STATE', ?, 'SYNC', ?, ?)",
                (f"rev-{rev_id}", json.dumps({"duts": len(state.get("duts", [])), "plan_items": plan_count}), ts),
            )
            conn.commit()
            return {"ok": True, "rev_id": rev_id, "duts": len(state.get("duts", [])), "plan_items": plan_count, "saved_at": ts}

    def bulk_insert_duts(self, dut_records: List[Dict[str, Any]]) -> Dict[str, Any]:
        """High-speed transactional bulk insert of DUTs + materialized TP_PLAN_ITEM rows."""
        t0 = time.perf_counter()
        ts = now_iso()
        with self.connect() as conn:
            rev_id = self.get_active_rev_id(conn)
            master = self._load_master_cache(conn)
            cur_max_seq = conn.execute(
                "SELECT COALESCE(MAX(SEQ_NO), 0) FROM TP_PLAN_ITEM WHERE REV_ID = ?", (rev_id,)
            ).fetchone()[0]
            seq = int(cur_max_seq) + 1

            dut_tuples: List[Tuple[Any, ...]] = []
            plan_tuples: List[Tuple[Any, ...]] = []

            for rec in dut_records:
                dut_row = {
                    "DUT_ID": rec["dut_id"],
                    "REV_ID": rev_id,
                    "MODULE_NAME": rec["module"],
                    "DUT_NAME": rec["dut"],
                    "GRP_NAME": rec.get("group", "DEFAULT"),
                    "TYPE_CODE": rec["type_code"],
                    "SUBTYPE": rec.get("subtype", "DEFAULT"),
                    "POLARITY": rec.get("polarity", ""),
                    "PINS_JSON": json.dumps(rec.get("pins", {}), ensure_ascii=False),
                    "SPECS_JSON": json.dumps(rec.get("specs", {}), ensure_ascii=False),
                    "SELECTED_CATS_JSON": json.dumps(rec.get("selected_cats", []), ensure_ascii=False),
                }
                dut_tuples.append(
                    (
                        dut_row["DUT_ID"], rev_id, dut_row["MODULE_NAME"], dut_row["DUT_NAME"],
                        dut_row["GRP_NAME"], dut_row["TYPE_CODE"], dut_row["SUBTYPE"], dut_row["POLARITY"],
                        dut_row["PINS_JSON"], dut_row["SPECS_JSON"], dut_row["SELECTED_CATS_JSON"], ts, ts,
                    )
                )
                prows = self._compute_plan_rows_for_dut(dut_row, master, seq_start=seq)
                for r in prows:
                    plan_tuples.append(
                        (
                            r["PLAN_ITEM_ID"], r["REV_ID"], r["DUT_ID"], r["SEQ_NO"], r["ITEM_KEY"],
                            r["MODULE_NAME"], r["DUT_NAME"], r["GRP_NAME"], r["DUT_TYPE"], r["SUBTYPE"],
                            r["POLARITY"], r["MEAS_CODE"], r["SDK_ALGORITHM"], r["OUTPUTS_JSON"],
                            r["RESOLVED_VALUES_JSON"], r["PARAM_OWNERS_JSON"], r["ERR_CNT"],
                            r["ERRS_JSON"], r["WARNS_JSON"], r["CREATED_AT"],
                        )
                    )
                seq += len(prows)

            conn.executemany(
                """INSERT OR REPLACE INTO TP_DUT
                   (DUT_ID, REV_ID, MODULE_NAME, DUT_NAME, GRP_NAME, TYPE_CODE, SUBTYPE, POLARITY,
                    PINS_JSON, SPECS_JSON, SELECTED_CATS_JSON, CREATED_AT, UPDATED_AT)
                   VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)""",
                dut_tuples,
            )
            conn.executemany(
                """INSERT OR REPLACE INTO TP_PLAN_ITEM
                   (PLAN_ITEM_ID, REV_ID, DUT_ID, SEQ_NO, ITEM_KEY, MODULE_NAME, DUT_NAME, GRP_NAME,
                    DUT_TYPE, SUBTYPE, POLARITY, MEAS_CODE, SDK_ALGORITHM, OUTPUTS_JSON,
                    RESOLVED_VALUES_JSON, PARAM_OWNERS_JSON, ERR_CNT, ERRS_JSON, WARNS_JSON, CREATED_AT)
                   VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)""",
                plan_tuples,
            )
            conn.commit()
        elapsed_ms = round((time.perf_counter() - t0) * 1000, 2)
        return {"inserted_duts": len(dut_tuples), "inserted_plan_items": len(plan_tuples), "elapsed_ms": elapsed_ms}

    def query_plan_paginated(
        self,
        page: int = 1,
        page_size: int = 50,
        dut_type: Optional[str] = None,
        meas_code: Optional[str] = None,
        err_only: bool = False,
        q: Optional[str] = None,
    ) -> Dict[str, Any]:
        t0 = time.perf_counter()
        with self.connect() as conn:
            rev_id = self.get_active_rev_id(conn)
            where = ["REV_ID = ?"]
            params: List[Any] = [rev_id]
            if dut_type:
                where.append("DUT_TYPE = ?")
                params.append(dut_type)
            if meas_code:
                where.append("MEAS_CODE = ?")
                params.append(meas_code)
            if err_only:
                where.append("ERR_CNT > 0")
            if q:
                where.append("ITEM_KEY LIKE ?")
                params.append(f"%{q}%")

            where_sql = " AND ".join(where)
            total = conn.execute(f"SELECT COUNT(*) FROM TP_PLAN_ITEM WHERE {where_sql}", params).fetchone()[0]
            offset = max(0, (page - 1) * page_size)
            rows = [
                dict(r)
                for r in conn.execute(
                    f"SELECT * FROM TP_PLAN_ITEM WHERE {where_sql} ORDER BY SEQ_NO LIMIT ? OFFSET ?",
                    params + [page_size, offset],
                )
            ]
        elapsed_ms = round((time.perf_counter() - t0) * 1000, 2)
        return {"total": total, "page": page, "page_size": page_size, "elapsed_ms": elapsed_ms, "rows": rows}
