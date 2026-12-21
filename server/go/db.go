package main

import (
	"database/sql"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"

	_ "modernc.org/sqlite"
)

type TestplanDB struct {
	DBPath   string
	SeedPath string
	db       *sql.DB
	mu       sync.RWMutex
}

func nowISO() string {
	return time.Now().Format("2006-01-02T15:04:05")
}

func OpenTestplanDB(dbPath, seedPath string) (*TestplanDB, error) {
	if err := os.MkdirAll(filepath.Dir(dbPath), 0o755); err != nil {
		return nil, fmt.Errorf("mkdir db dir: %w", err)
	}
	dsn := fmt.Sprintf("file:%s?_pragma=journal_mode(WAL)&_pragma=synchronous(NORMAL)&_pragma=foreign_keys(ON)&_pragma=busy_timeout(5000)", filepath.ToSlash(dbPath))
	sqlDB, err := sql.Open("sqlite", dsn)
	if err != nil {
		return nil, fmt.Errorf("open sqlite: %w", err)
	}
	// Single writer connection prevents SQLITE_BUSY under concurrent Go goroutines
	sqlDB.SetMaxOpenConns(1)

	store := &TestplanDB{
		DBPath:   dbPath,
		SeedPath: seedPath,
		db:       sqlDB,
	}
	if err := store.InitSchema(); err != nil {
		_ = sqlDB.Close()
		return nil, err
	}
	if err := store.InitApprovalSchema(); err != nil {
		_ = sqlDB.Close()
		return nil, err
	}
	if err := store.InitHierarchySchema(); err != nil {
		_ = sqlDB.Close()
		return nil, err
	}

	// Auto-seed if empty
	var cnt int
	if err := sqlDB.QueryRow(`SELECT COUNT(*) FROM TP_TYPE`).Scan(&cnt); err == nil && cnt == 0 && seedPath != "" {
		if _, err := os.Stat(seedPath); err == nil {
			if _, err := store.SeedFromJSON(seedPath); err != nil {
				_ = sqlDB.Close()
				return nil, fmt.Errorf("auto-seed: %w", err)
			}
		}
	}
	return store, nil
}

func (s *TestplanDB) Close() error {
	return s.db.Close()
}

func (s *TestplanDB) InitSchema() error {
	s.mu.Lock()
	defer s.mu.Unlock()

	ddl := `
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
    REV_NO          INTEGER NOT NULL DEFAULT 1,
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
    REV_NO          INTEGER NOT NULL DEFAULT 1,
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
    REV_NO              INTEGER NOT NULL DEFAULT 1,
    CREATED_AT          TEXT NOT NULL,
    UPDATED_AT          TEXT NOT NULL,
    FOREIGN KEY (ALGORITHM_ID) REFERENCES TP_ALGORITHM(ALGORITHM_ID) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS TP_TYPE_CATEGORY (
    TYPE_CODE       TEXT NOT NULL,
    CATEGORY_CODE   TEXT NOT NULL,
    SORT_ORDER      INTEGER NOT NULL DEFAULT 0,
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
    SORT_ORDER              INTEGER NOT NULL DEFAULT 0,
    REV_NO                  INTEGER NOT NULL DEFAULT 1,
    CREATED_AT              TEXT NOT NULL,
    UPDATED_AT              TEXT NOT NULL,
    FOREIGN KEY (REV_ID) REFERENCES TP_PLAN_REVISION(REV_ID) ON DELETE CASCADE,
    FOREIGN KEY (TYPE_CODE) REFERENCES TP_TYPE(TYPE_CODE),
    UNIQUE (REV_ID, MODULE_NAME, DUT_NAME, GRP_NAME, TYPE_CODE, SUBTYPE)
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
`
	if _, err := s.db.Exec(ddl); err != nil {
		return err
	}
	// Safe idempotent migration for existing SQLite files missing REV_NO / SORT_ORDER
	for _, tbl := range []string{"TP_TYPE", "TP_ALGORITHM", "TP_CATEGORY", "TP_DUT"} {
		_, _ = s.db.Exec(fmt.Sprintf(`ALTER TABLE %s ADD COLUMN REV_NO INTEGER NOT NULL DEFAULT 1`, tbl))
	}
	_, _ = s.db.Exec(`ALTER TABLE TP_DUT ADD COLUMN SORT_ORDER INTEGER NOT NULL DEFAULT 0`)

	// Safe idempotent migration: expand TP_DUT UNIQUE key to (REV_ID, MODULE_NAME, DUT_NAME, GRP_NAME, TYPE_CODE, SUBTYPE)
	var dutDDL string
	_ = s.db.QueryRow(`SELECT COALESCE(sql, '') FROM sqlite_master WHERE type='table' AND name='TP_DUT'`).Scan(&dutDDL)
	if dutDDL != "" && !strings.Contains(dutDDL, "GRP_NAME, TYPE_CODE, SUBTYPE") {
		_, _ = s.db.Exec(`PRAGMA foreign_keys = OFF;`)
		_, _ = s.db.Exec(`
			CREATE TABLE TP_DUT_NEW (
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
				SORT_ORDER              INTEGER NOT NULL DEFAULT 0,
				REV_NO                  INTEGER NOT NULL DEFAULT 1,
				CREATED_AT              TEXT NOT NULL,
				UPDATED_AT              TEXT NOT NULL,
				FOREIGN KEY (REV_ID) REFERENCES TP_PLAN_REVISION(REV_ID) ON DELETE CASCADE,
				FOREIGN KEY (TYPE_CODE) REFERENCES TP_TYPE(TYPE_CODE),
				UNIQUE (REV_ID, MODULE_NAME, DUT_NAME, GRP_NAME, TYPE_CODE, SUBTYPE)
			);
			INSERT INTO TP_DUT_NEW (
				DUT_ID, REV_ID, MODULE_NAME, DUT_NAME, GRP_NAME, TYPE_CODE, SUBTYPE,
				POLARITY, PINS_JSON, SPECS_JSON, SELECTED_CATS_JSON, SORT_ORDER, REV_NO, CREATED_AT, UPDATED_AT
			)
			SELECT
				DUT_ID, REV_ID, MODULE_NAME, DUT_NAME, GRP_NAME, TYPE_CODE, SUBTYPE,
				POLARITY, PINS_JSON, SPECS_JSON, SELECTED_CATS_JSON, COALESCE(SORT_ORDER, 0), COALESCE(REV_NO, 1), CREATED_AT, UPDATED_AT
			FROM TP_DUT;
			DROP TABLE TP_DUT;
			ALTER TABLE TP_DUT_NEW RENAME TO TP_DUT;
			CREATE INDEX IF NOT EXISTS IDX_TP_DUT_REV_TYPE ON TP_DUT (REV_ID, TYPE_CODE);
			CREATE INDEX IF NOT EXISTS IDX_TP_DUT_REV_MOD  ON TP_DUT (REV_ID, MODULE_NAME, DUT_NAME);
		`)
		_, _ = s.db.Exec(`PRAGMA foreign_keys = ON;`)
	}
	return nil
}

func (s *TestplanDB) getActiveRevIDTx(tx *sql.Tx) (int64, error) {
	var revID int64
	err := tx.QueryRow(`SELECT REV_ID FROM TP_PLAN_REVISION WHERE STATUS = 'DRAFT' ORDER BY REV_ID ASC LIMIT 1`).Scan(&revID)
	if err == nil {
		return revID, nil
	}
	ts := nowISO()
	res, err := tx.Exec(
		`INSERT INTO TP_PLAN_REVISION (REV_NAME, STATUS, CREATED_AT, UPDATED_AT) VALUES (?, 'DRAFT', ?, ?)`,
		"v20_DRAFT_01", ts, ts,
	)
	if err != nil {
		return 0, err
	}
	return res.LastInsertId()
}

func (s *TestplanDB) getActiveRevID() (int64, error) {
	var revID int64
	err := s.db.QueryRow(`SELECT REV_ID FROM TP_PLAN_REVISION WHERE STATUS = 'DRAFT' ORDER BY REV_ID ASC LIMIT 1`).Scan(&revID)
	if err == nil {
		return revID, nil
	}
	ts := nowISO()
	res, err := s.db.Exec(
		`INSERT INTO TP_PLAN_REVISION (REV_NAME, STATUS, CREATED_AT, UPDATED_AT) VALUES (?, 'DRAFT', ?, ?)`,
		"v20_DRAFT_01", ts, ts,
	)
	if err != nil {
		return 0, err
	}
	return res.LastInsertId()
}

// Raw seedData.json payload
type rawSeedPayload struct {
	Specs []struct {
		Name string `json:"name"`
		Unit string `json:"unit"`
		Def  string `json:"def"`
	} `json:"specs"`
	Algs []struct {
		Algorithm string `json:"algorithm"`
		PinKeys   string `json:"pin_keys"`
		Pins      string `json:"pins"`
		Params    string `json:"params"`
		Outputs   string `json:"outputs"`
		Memo      string `json:"memo"`
	} `json:"algs"`
	Types []struct {
		Type         string `json:"type"`
		Subtypes     string `json:"subtypes"`
		PinOrder     string `json:"pin_order"`
		OptionalPins string `json:"optional_pins"`
		Categories   string `json:"categories"`
		Polarity     string `json:"polarity"`
		Specs        string `json:"specs"`
		Memo         string `json:"memo"`
	} `json:"types"`
	Items []struct {
		Item          string   `json:"item"`
		UsePins       string   `json:"use_pins"`
		RequiredSpecs string   `json:"required_specs"`
		OptionalSpecs string   `json:"optional_specs"`
		Algorithm     string   `json:"algorithm"`
		Params        string   `json:"params"`
		PinMap        string   `json:"pin_map"`
		OutputMap     string   `json:"output_map"`
		Memo          string   `json:"memo"`
		SG            []string `json:"_sg"`
	} `json:"items"`
	Duts []struct {
		Module   string            `json:"module"`
		Dut      string            `json:"dut"`
		Group    string            `json:"group"`
		Type     string            `json:"type"`
		Subtype  string            `json:"subtype"`
		Polarity string            `json:"polarity"`
		Pol      string            `json:"pol"`
		Pins     []string          `json:"pins"`
		Items    string            `json:"items"`
		Spec     string            `json:"spec"`
		SV       map[string]string `json:"sv"`
	} `json:"duts"`
}

func (s *TestplanDB) SeedFromJSON(seedPath string) (map[string]int, error) {
	if seedPath == "" {
		seedPath = s.SeedPath
	}
	rawBytes, err := os.ReadFile(seedPath)
	if err != nil {
		return nil, fmt.Errorf("read seed json: %w", err)
	}
	var raw rawSeedPayload
	if err := json.Unmarshal(rawBytes, &raw); err != nil {
		return nil, fmt.Errorf("parse seed json: %w", err)
	}

	s.mu.Lock()
	defer s.mu.Unlock()

	ts := nowISO()
	if _, err := s.db.Exec(`PRAGMA foreign_keys = OFF;`); err != nil {
		return nil, err
	}
	tx, err := s.db.Begin()
	if err != nil {
		_, _ = s.db.Exec(`PRAGMA foreign_keys = ON;`)
		return nil, err
	}
	defer func() {
		_ = tx.Rollback()
		_, _ = s.db.Exec(`PRAGMA foreign_keys = ON;`)
	}()

	for _, tbl := range []string{
		"TP_PLAN_ITEM", "TP_DUT", "TP_TYPE_CATEGORY", "TP_CATEGORY",
		"TP_ALGORITHM", "TP_TYPE_PIN", "TP_TYPE", "TP_SPEC_DEF", "TP_PLAN_REVISION",
	} {
		if _, err := tx.Exec("DELETE FROM " + tbl); err != nil {
			return nil, err
		}
	}

	revID, err := s.getActiveRevIDTx(tx)
	if err != nil {
		return nil, err
	}

	// 1. Specs
	for _, sp := range raw.Specs {
		sk := strings.TrimSpace(sp.Name)
		if sk == "" {
			continue
		}
		if _, err := tx.Exec(
			`INSERT OR REPLACE INTO TP_SPEC_DEF (SPEC_KEY, UNIT, DEFAULT_VAL, CREATED_AT, UPDATED_AT) VALUES (?,?,?,?,?)`,
			sk, sp.Unit, sp.Def, ts, ts,
		); err != nil {
			return nil, err
		}
	}

	// 2. Algorithms (normV19: merge by SDK prefix before " / ")
	type rawAlgEntry struct {
		Params  string
		PinKeys string
		Outputs string
		Memo    string
	}
	rawAlgByExact := make(map[string]rawAlgEntry)
	var sdkOrder []string
	bySDK := make(map[string][]rawAlgEntry)

	for _, a := range raw.Algs {
		exact := strings.TrimSpace(a.Algorithm)
		pk := a.PinKeys
		if pk == "" {
			pk = a.Pins
		}
		entry := rawAlgEntry{Params: a.Params, PinKeys: pk, Outputs: a.Outputs, Memo: a.Memo}
		if exact != "" {
			if _, exists := rawAlgByExact[exact]; !exists {
				rawAlgByExact[exact] = entry
			}
		}
		sdk := sdkNameOf(exact)
		if sdk == "" {
			continue
		}
		if _, exists := bySDK[sdk]; !exists {
			sdkOrder = append(sdkOrder, sdk)
		}
		bySDK[sdk] = append(bySDK[sdk], entry)
	}

	algIDs := make(map[string]bool)
	for _, sdk := range sdkOrder {
		rows := bySDK[sdk]
		var pNames []string
		pTypes := make(map[string][]string)
		pDoms := make(map[string][]string)
		var pinsU, outsU []string
		pinSeen := make(map[string]bool)
		outSeen := make(map[string]bool)

		for _, r := range rows {
			for _, p := range parseAlgParamsDef(r.Params) {
				if _, ok := pTypes[p.Name]; !ok {
					pNames = append(pNames, p.Name)
				}
				pTypes[p.Name] = append(pTypes[p.Name], p.Type)
				pDoms[p.Name] = append(pDoms[p.Name], p.Domain)
			}
			for _, k := range splitKeyList(r.PinKeys) {
				if !pinSeen[k] {
					pinSeen[k] = true
					pinsU = append(pinsU, k)
				}
			}
			for _, k := range splitKeyList(r.Outputs) {
				if !outSeen[k] {
					outSeen[k] = true
					outsU = append(outsU, k)
				}
			}
		}

		var devLines, testLines []string
		for _, n := range pNames {
			line := fmt.Sprintf("%s:%s", n, majorityStr(pTypes[n]))
			if majorityStr(pDoms[n]) == "device" {
				devLines = append(devLines, line)
			} else {
				testLines = append(testLines, line)
			}
		}
		var serLines []string
		if len(devLines) > 0 {
			serLines = append(serLines, "[소자]")
			serLines = append(serLines, devLines...)
		}
		if len(testLines) > 0 {
			serLines = append(serLines, "[테스트]")
			serLines = append(serLines, testLines...)
		}
		algIDs[sdk] = true
		if _, err := tx.Exec(
			`INSERT OR REPLACE INTO TP_ALGORITHM (ALGORITHM_ID, SDK_NAME, VARIANT, PINS_DEF, PARAMS_DEF, OUTPUTS_DEF, MEMO, CREATED_AT, UPDATED_AT) VALUES (?,?,?,?,?,?,?,?,?)`,
			sdk, sdk, "", strings.Join(pinsU, ", "), strings.Join(serLines, "\n"), strings.Join(outsU, ", "), rows[0].Memo, ts, ts,
		); err != nil {
			return nil, err
		}
	}

	// 3. Types + Pins
	typePinsMap := make(map[string][]string)
	for _, t := range raw.Types {
		tc := strings.TrimSpace(t.Type)
		if tc == "" {
			continue
		}
		if _, err := tx.Exec(
			`INSERT OR REPLACE INTO TP_TYPE (TYPE_CODE, SUBTYPES, POLARITY_RULE, SPECS_CSV, MEMO, CREATED_AT, UPDATED_AT) VALUES (?,?,?,?,?,?,?)`,
			tc, t.Subtypes, t.Polarity, t.Specs, t.Memo, ts, ts,
		); err != nil {
			return nil, err
		}
		reqP := splitList(t.PinOrder)
		optP := splitList(t.OptionalPins)
		typePinsMap[tc] = append(append([]string{}, reqP...), optP...)
		for i, pn := range reqP {
			if _, err := tx.Exec(`INSERT OR REPLACE INTO TP_TYPE_PIN (TYPE_CODE, PIN_NAME, SORT_ORDER, IS_REQUIRED) VALUES (?,?,?,1)`, tc, pn, i+1); err != nil {
				return nil, err
			}
		}
		for i, pn := range optP {
			if _, err := tx.Exec(`INSERT OR REPLACE INTO TP_TYPE_PIN (TYPE_CODE, PIN_NAME, SORT_ORDER, IS_REQUIRED) VALUES (?,?,?,0)`, tc, pn, len(reqP)+i+1); err != nil {
				return nil, err
			}
		}
	}

	// 4. Categories
	catCodes := make(map[string]bool)
	for _, it := range raw.Items {
		cc := strings.TrimSpace(it.Item)
		if cc == "" {
			continue
		}
		origAlg := strings.TrimSpace(it.Algorithm)
		alg := sdkNameOf(origAlg)
		var algArg any
		if alg != "" && algIDs[alg] {
			algArg = alg
		}
		sgList := it.SG
		if len(sgList) == 0 {
			if src, ok := rawAlgByExact[origAlg]; ok {
				for _, p := range parseAlgParamsDef(src.Params) {
					if p.Signed {
						sgList = append(sgList, p.Name)
					}
				}
			}
		}
		if sgList == nil {
			sgList = []string{}
		}
		sgJSON, _ := json.Marshal(sgList)
		catCodes[cc] = true
		if _, err := tx.Exec(
			`INSERT OR REPLACE INTO TP_CATEGORY (CATEGORY_CODE, ALGORITHM_ID, USE_PINS, REQUIRED_SPECS, OPTIONAL_SPECS, PIN_MAP, PARAMS_EXPR, OUTPUT_MAP, SIGNED_PARAMS_JSON, MEMO, CREATED_AT, UPDATED_AT) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
			cc, algArg, it.UsePins, it.RequiredSpecs, it.OptionalSpecs, it.PinMap, it.Params, it.OutputMap, string(sgJSON), it.Memo, ts, ts,
		); err != nil {
			return nil, err
		}
	}

	// 5. Type <-> Category N:M
	for _, t := range raw.Types {
		tc := strings.TrimSpace(t.Type)
		for i, cc := range splitList(t.Categories) {
			if catCodes[cc] {
				if _, err := tx.Exec(`INSERT OR REPLACE INTO TP_TYPE_CATEGORY (TYPE_CODE, CATEGORY_CODE, SORT_ORDER) VALUES (?,?,?)`, tc, cc, i+1); err != nil {
					return nil, err
				}
			}
		}
	}

	// 6. DUTs
	for i, d := range raw.Duts {
		tc := strings.TrimSpace(d.Type)
		slots := typePinsMap[tc]
		pinsObj := make(map[string]string)
		for si, sn := range slots {
			if si < len(d.Pins) && strings.TrimSpace(d.Pins[si]) != "" {
				pinsObj[sn] = strings.TrimSpace(d.Pins[si])
			}
		}
		sv := make(map[string]string)
		if len(d.SV) > 0 {
			for k, v := range d.SV {
				sv[k] = v
			}
		} else {
			sv = parseKV(d.Spec)
		}
		pol := strings.TrimSpace(sv["polarity"])
		if pol == "" {
			pol = strings.TrimSpace(d.Polarity)
		}
		if pol == "" {
			pol = strings.TrimSpace(d.Pol)
		}
		if pol != "" {
			sv["polarity"] = pol
		}
		grp := strings.TrimSpace(d.Group)
		if grp == "" {
			grp = "DEFAULT"
		}
		sub := strings.TrimSpace(d.Subtype)
		if sub == "" {
			sub = "DEFAULT"
		}
		pinsJSON, _ := json.Marshal(pinsObj)
		specsJSON, _ := json.Marshal(sv)
		catsJSON, _ := json.Marshal(splitList(d.Items))

		if _, err := tx.Exec(
			`INSERT INTO TP_DUT (DUT_ID, REV_ID, MODULE_NAME, DUT_NAME, GRP_NAME, TYPE_CODE, SUBTYPE, POLARITY, PINS_JSON, SPECS_JSON, SELECTED_CATS_JSON, CREATED_AT, UPDATED_AT) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
			fmt.Sprintf("dut-%d", i+1), revID, strings.TrimSpace(d.Module), strings.TrimSpace(d.Dut), grp, tc, sub, pol, string(pinsJSON), string(specsJSON), string(catsJSON), ts, ts,
		); err != nil {
			return nil, err
		}
	}

	planCount, err := s.rebuildPlanForRevTx(tx, revID)
	if err != nil {
		return nil, err
	}
	if err := tx.Commit(); err != nil {
		return nil, err
	}
	_, _ = s.db.Exec(`PRAGMA foreign_keys = ON;`)
	// Reset baseline & pending approvals and re-initialize default Process / Part Master hierarchy
	_, _ = s.db.Exec(`DELETE FROM TP_APPROVAL_LOCK; DELETE FROM TP_APPROVAL_CHANGE; DELETE FROM TP_APPROVAL_STEP; DELETE FROM TP_APPROVAL_REQUEST;`)
	_, _ = s.db.Exec(`DELETE FROM TP_PART_MASTER; DELETE FROM TP_PROCESS;`)
	_ = s.ensureDefaultHierarchyLocked()
	return map[string]int{"duts": len(raw.Duts), "plan_items": planCount}, nil
}

type masterPinDef struct {
	Name     string
	Required bool
}

type masterCatRow struct {
	CategoryCode  string
	AlgorithmID   string
	UsePins       string
	RequiredSpecs string
	PinMap        string
	ParamsExpr    string
	OutputMap     string
	SignedParams  []string
}

type masterAlgRow struct {
	AlgorithmID string
	SDKName     string
	ParamsDef   string
}

type masterCache struct {
	Types    map[string]bool
	TypePins map[string][]masterPinDef
	TypeCats map[string][]string
	Cats     map[string]masterCatRow
	Algs     map[string]masterAlgRow

	// 파싱 캐시: 같은 카테고리/타입을 쓰는 DUT가 수천 개여도
	// params·pin_map·output_map·Algorithm 파라미터 정의는 한 번만 파싱한다.
	// 단일 트랜잭션 안에서만 쓰므로 별도 동기화는 필요 없다.
	parsedCats  map[string]*parsedCat
	parsedTypes map[string]*parsedTypePins
}

type parsedTypePins struct {
	reqPins   []string
	reqPinSet map[string]bool
	optPinSet map[string]bool
}

type algParamMeta struct {
	ptype  string
	domain string
	signed bool
}

type parsedCat struct {
	plist          [][2]string
	explicitParams map[string]bool
	usePins        []string
	pinMap         map[string]string
	outputPairs    [][2]string
	requiredSpecs  []string
	signedSet      map[string]bool
	algParams      []parsedAlgParam
	algMeta        map[string]algParamMeta
}

func (mc *masterCache) typePins(typeCode string) *parsedTypePins {
	if mc.parsedTypes == nil {
		mc.parsedTypes = make(map[string]*parsedTypePins)
	}
	if p, ok := mc.parsedTypes[typeCode]; ok {
		return p
	}
	p := &parsedTypePins{
		reqPinSet: make(map[string]bool),
		optPinSet: make(map[string]bool),
	}
	for _, pd := range mc.TypePins[typeCode] {
		if pd.Required {
			p.reqPins = append(p.reqPins, pd.Name)
			p.reqPinSet[pd.Name] = true
		} else {
			p.optPinSet[pd.Name] = true
		}
	}
	mc.parsedTypes[typeCode] = p
	return p
}

func (mc *masterCache) parsedCategory(cat masterCatRow) *parsedCat {
	if mc.parsedCats == nil {
		mc.parsedCats = make(map[string]*parsedCat)
	}
	if p, ok := mc.parsedCats[cat.CategoryCode]; ok {
		return p
	}
	p := &parsedCat{
		plist:          kvLines(cat.ParamsExpr),
		explicitParams: make(map[string]bool),
		usePins:        splitList(cat.UsePins),
		pinMap:         make(map[string]string),
		outputPairs:    kvLines(cat.OutputMap),
		requiredSpecs:  splitList(cat.RequiredSpecs),
		signedSet:      make(map[string]bool, len(cat.SignedParams)),
		algMeta:        make(map[string]algParamMeta),
	}
	for _, pair := range p.plist {
		p.explicitParams[strings.ToLower(strings.TrimSpace(pair[0]))] = true
	}
	for _, pair := range kvLines(cat.PinMap) {
		p.pinMap[pair[1]] = pair[0]
	}
	for _, sp := range cat.SignedParams {
		p.signedSet[sp] = true
	}
	if alg, hasAlg := mc.Algs[cat.AlgorithmID]; hasAlg {
		p.algParams = parseAlgParamsDef(alg.ParamsDef)
		for _, ap := range p.algParams {
			p.algMeta[ap.Name] = algParamMeta{
				ptype:  ap.Type,
				domain: ap.Domain,
				signed: ap.Signed || p.signedSet[ap.Name],
			}
		}
	}
	mc.parsedCats[cat.CategoryCode] = p
	return p
}

func (s *TestplanDB) loadMasterCacheTx(tx *sql.Tx) (*masterCache, error) {
	mc := &masterCache{
		Types:    make(map[string]bool),
		TypePins: make(map[string][]masterPinDef),
		TypeCats: make(map[string][]string),
		Cats:     make(map[string]masterCatRow),
		Algs:     make(map[string]masterAlgRow),
	}

	rows, err := tx.Query(`SELECT TYPE_CODE FROM TP_TYPE`)
	if err != nil {
		return nil, err
	}
	for rows.Next() {
		var tc string
		if err := rows.Scan(&tc); err == nil {
			mc.Types[tc] = true
		}
	}
	_ = rows.Close()

	rows, err = tx.Query(`SELECT TYPE_CODE, PIN_NAME, IS_REQUIRED FROM TP_TYPE_PIN ORDER BY TYPE_CODE, SORT_ORDER`)
	if err != nil {
		return nil, err
	}
	for rows.Next() {
		var tc, pn string
		var req int
		if err := rows.Scan(&tc, &pn, &req); err == nil {
			mc.TypePins[tc] = append(mc.TypePins[tc], masterPinDef{Name: pn, Required: req == 1})
		}
	}
	_ = rows.Close()

	rows, err = tx.Query(`SELECT TYPE_CODE, CATEGORY_CODE FROM TP_TYPE_CATEGORY ORDER BY TYPE_CODE, SORT_ORDER`)
	if err != nil {
		return nil, err
	}
	for rows.Next() {
		var tc, cc string
		if err := rows.Scan(&tc, &cc); err == nil {
			mc.TypeCats[tc] = append(mc.TypeCats[tc], cc)
		}
	}
	_ = rows.Close()

	rows, err = tx.Query(`SELECT CATEGORY_CODE, COALESCE(ALGORITHM_ID,''), USE_PINS, REQUIRED_SPECS, PIN_MAP, PARAMS_EXPR, OUTPUT_MAP, SIGNED_PARAMS_JSON FROM TP_CATEGORY`)
	if err != nil {
		return nil, err
	}
	for rows.Next() {
		var c masterCatRow
		var sgRaw string
		if err := rows.Scan(&c.CategoryCode, &c.AlgorithmID, &c.UsePins, &c.RequiredSpecs, &c.PinMap, &c.ParamsExpr, &c.OutputMap, &sgRaw); err == nil {
			_ = json.Unmarshal([]byte(sgRaw), &c.SignedParams)
			mc.Cats[c.CategoryCode] = c
		}
	}
	_ = rows.Close()

	rows, err = tx.Query(`SELECT ALGORITHM_ID, SDK_NAME, PARAMS_DEF FROM TP_ALGORITHM`)
	if err != nil {
		return nil, err
	}
	for rows.Next() {
		var a masterAlgRow
		if err := rows.Scan(&a.AlgorithmID, &a.SDKName, &a.ParamsDef); err == nil {
			mc.Algs[a.AlgorithmID] = a
		}
	}
	_ = rows.Close()

	return mc, nil
}

type dutDBRow struct {
	DutID        string
	RevID        int64
	ModuleName   string
	DutName      string
	GrpName      string
	TypeCode     string
	Subtype      string
	Polarity     string
	PinsJSON     string
	SpecsJSON    string
	SelectedCats string
}

func computePlanRowsForDut(d dutDBRow, mc *masterCache, seqStart int) []PlanItemRow {
	if !mc.Types[d.TypeCode] {
		return nil
	}
	tpins := mc.typePins(d.TypeCode)
	reqPins := tpins.reqPins
	reqPinSet := tpins.reqPinSet
	optPinSet := tpins.optPinSet

	pinsMap := make(map[string]string)
	_ = json.Unmarshal([]byte(d.PinsJSON), &pinsMap)
	specsMap := make(map[string]string)
	_ = json.Unmarshal([]byte(d.SpecsJSON), &specsMap)
	var selectedCats []string
	_ = json.Unmarshal([]byte(d.SelectedCats), &selectedCats)

	pol := strings.TrimSpace(d.Polarity)
	if pol == "" {
		pol = strings.TrimSpace(specsMap["polarity"])
	}

	var baseErrs []string
	for _, pn := range reqPins {
		pv := strings.TrimSpace(pinsMap[pn])
		if pv == "" {
			baseErrs = append(baseErrs, fmt.Sprintf("핀 미입력 (%s)", pn))
		} else if !validPinRe.MatchString(pv) {
			baseErrs = append(baseErrs, fmt.Sprintf("핀 형식 오류 (%s=%s)", pn, pv))
		}
	}

	varsEnv := map[string]float64{"sign": 1.0}
	if pol == "P" {
		varsEnv["sign"] = -1.0
	}
	for k, v := range specsMap {
		if n, ok := toNum(v); ok && identRe.MatchString(k) {
			varsEnv[strings.ToLower(k)] = n
		}
	}

	selSet := make(map[string]bool, len(selectedCats))
	for _, c := range selectedCats {
		selSet[c] = true
	}

	// 변수 연결용 소문자 스펙 인덱스 (카테고리·파라미터마다 specsMap을 다시 훑지 않는다)
	lowerSpecs := make(map[string]string, len(specsMap))
	for k, v := range specsMap {
		if strings.TrimSpace(v) != "" {
			lowerSpecs[strings.ToLower(strings.TrimSpace(k))] = v
		}
	}

	var outRows []PlanItemRow
	seq := seqStart
	ts := nowISO()

	for _, cc := range mc.TypeCats[d.TypeCode] {
		if !selSet[cc] {
			continue
		}
		cat, ok := mc.Cats[cc]
		if !ok {
			continue
		}
		pcat := mc.parsedCategory(cat)
		plist := pcat.plist
		rowVars := varsEnv
		errs := append([]string{}, baseErrs...)
		alg, hasAlg := mc.Algs[cat.AlgorithmID]

		ipins := pcat.usePins
		if len(ipins) == 0 {
			ipins = reqPins
		}
		pmap := pcat.pinMap

		rv := make(map[string]any)
		owners := make(map[string]string)

		for _, pn := range ipins {
			akey, ok := pmap[pn]
			if !ok {
				// Type 옵션 핀은 Category 사용 핀에 있어도 Algorithm에 없을 수 있어
				// pin_map 매핑이 없으면 오류로 잡지 않는다.
				if optPinSet[pn] && !reqPinSet[pn] {
					continue
				}
				errs = append(errs, fmt.Sprintf("핀 맵핑 없음: %s", pn))
				continue
			}
			if pv := strings.TrimSpace(pinsMap[pn]); pv != "" {
				rv[akey] = strings.ReplaceAll(pv, "_", " ")
			}
		}

		// Algorithm 파라미터 메타데이터는 카테고리 단위 파싱 캐시를 재사용한다.
		algMeta := pcat.algMeta
		algParams := pcat.algParams
		signedSet := pcat.signedSet

		if len(plist) == 0 {
			for k, v := range specsMap {
				if k == "polarity" || strings.TrimSpace(v) == "" {
					continue
				}
				if n, ok := toNum(v); ok {
					rv[k] = n
				} else {
					rv[k] = strings.TrimSpace(v)
				}
				owners[k] = "device"
			}
		} else {
			for _, pair := range plist {
				pname, expr := pair[0], pair[1]
				meta, ok := algMeta[pname]
				if !ok {
					meta = algParamMeta{ptype: "STRING", domain: "test", signed: signedSet[pname]}
				}
				sg := 1.0
				if meta.signed {
					sg = varsEnv["sign"]
				}
				if meta.ptype != "STRING" && meta.ptype != "REAL_LIST" && twoNumRe.MatchString(expr) {
					// 두 값 상수는 뺄셈 식으로 조용히 해석하지 않고 계산 실패로 잡는다.
					errs = append(errs, fmt.Sprintf("인자 계산 실패: %s (두 값 입력은 허용되지 않음)", pname))
					continue
				}
				selfRef, hasSelfRef := "", false
				if meta.ptype == "REAL" {
					if isSelfRefExpr(expr) {
						selfRef, hasSelfRef = strings.TrimSpace(expr), true
					} else {
						selfRef, hasSelfRef = selfRefFromSpecVar(expr, specsMap)
					}
				}
				switch {
				case meta.ptype == "REAL" && hasSelfRef:
					// REAL이어도 self 참조 형식을 만족하면 숫자 평가를 건너뛰고
					// 통과시킨다 (부호 곱셈도 적용하지 않음). 실제 item_out
					// 치환은 모든 행을 만든 뒤 resolveSelfRefsInPlanRows에서 한다.
					// params 식이 단일 스펙 변수이고 그 스펙값이 self 참조인
					// 경우(VSTART=vstart + vstart=self.VBD.BV)도 같다.
					ref, errMsg := validateSelfRef(selfRef, func(name string) bool {
						_, exists := mc.Cats[name]
						return exists
					})
					if errMsg != "" {
						errs = append(errs, fmt.Sprintf("인자 계산 실패: %s (%s)", pname, errMsg))
					} else {
						rv[pname] = ref
						owners[pname] = meta.domain
					}
				case meta.ptype == "REAL_LIST":
					var vals []string
					var evalErr error
					for _, tok := range splitList(expr) {
						v0, ok := toNum(tok)
						if !ok {
							v0, evalErr = evalExpr(tok, rowVars)
							if evalErr != nil {
								break
							}
						}
						vals = append(vals, fmt.Sprint(formatTyped("REAL", v0*sg)))
					}
					if evalErr != nil {
						errs = append(errs, fmt.Sprintf("인자 계산 실패: %s (%v)", pname, evalErr))
					} else {
						rv[pname] = strings.Join(vals, ",")
						owners[pname] = meta.domain
					}
				case meta.ptype == "STRING":
					// 값 안의 소문자 변수명(required_specs)은 Test Plan 스펙값으로 치환한다.
					sub, subErr := substituteStringParamVars(expr, pcat.requiredSpecs, specsMap)
					if subErr != nil {
						errs = append(errs, fmt.Sprintf("인자 계산 실패: %s (%v)", pname, subErr))
					} else {
						rv[pname] = sub
						owners[pname] = meta.domain
					}
				default:
					v0, ok := toNum(expr)
					var evalErr error
					if !ok {
						v0, evalErr = evalExpr(expr, rowVars)
					}
					if evalErr != nil {
						errs = append(errs, fmt.Sprintf("인자 계산 실패: %s (%v)", pname, evalErr))
					} else {
						rv[pname] = formatTyped(meta.ptype, v0*sg)
						owners[pname] = meta.domain
					}
				}
			}
		}

		// 변수 연결: Category params에 명시 줄이 없어도, Algorithm 파라미터와
		// 이름이 대소문자만 다른 Test Plan 스펙이 있으면 그 값을 연결한다.
		// 예: Algorithm ABC:REAL + 스펙 abc=1 → ABC: 1. 명시 params가 항상 우선이다.
		explicitParams := pcat.explicitParams
		for _, p := range algParams {
			name := strings.TrimSpace(p.Name)
			key := strings.ToLower(name)
			if !identRe.MatchString(name) || explicitParams[key] {
				continue
			}
			if _, exists := rv[name]; exists {
				continue
			}
			meta := algMeta[p.Name]
			sg := 1.0
			if meta.signed {
				sg = varsEnv["sign"]
			}
			specRaw, hasSpec := lowerSpecs[key]
			if meta.ptype == "REAL" && hasSpec && isSelfRefExpr(specRaw) {
				// 스펙값이 self 참조이면 숫자가 아니라 vars에 없어 조용히
				// 누락되던 경로다. 명시 params와 같은 규칙으로 검사해
				// 통과시키고, 형식 오류·없는 카테고리명은 오류로 잡는다.
				ref, errMsg := validateSelfRef(specRaw, func(catName string) bool {
					_, exists := mc.Cats[catName]
					return exists
				})
				if errMsg != "" {
					errs = append(errs, fmt.Sprintf("인자 계산 실패: %s (%s)", name, errMsg))
				} else {
					rv[name] = ref
					owners[name] = meta.domain
				}
				continue
			}
			switch meta.ptype {
			case "STRING":
				if !hasSpec {
					continue
				}
				rv[name] = strings.TrimSpace(specRaw)
			case "REAL_LIST":
				if !hasSpec {
					continue
				}
				var vals []string
				valid := true
				for _, tok := range splitList(specRaw) {
					n, ok := toNum(tok)
					if !ok {
						valid = false
						break
					}
					vals = append(vals, fmt.Sprint(formatTyped("REAL", n*sg)))
				}
				if !valid || len(vals) == 0 {
					continue
				}
				rv[name] = strings.Join(vals, ",")
			default:
				val, ok := rowVars[key]
				if !ok {
					continue
				}
				rv[name] = formatTyped(meta.ptype, val*sg)
			}
			owners[name] = meta.domain
		}

		type outObj struct {
			Code      string `json:"code"`
			Name      string `json:"name"`
			SourceKey string `json:"source_key"`
			Enabled   bool   `json:"enabled"`
		}
		var outputs []outObj
		for _, pair := range pcat.outputPairs {
			sk, ocode := pair[0], pair[1]
			oname := fmt.Sprintf("%s~%s_%s", d.DutName, ocode, d.GrpName)
			if d.GrpName == "DEFAULT" {
				oname = fmt.Sprintf("%s~%s", d.DutName, ocode)
			}
			outputs = append(outputs, outObj{Code: ocode, Name: oname, SourceKey: sk, Enabled: true})
		}
		if outputs == nil {
			outputs = []outObj{}
		}
		if errs == nil {
			errs = []string{}
		}

		warns := []string{}
		outJSON, _ := json.Marshal(outputs)
		rvJSON, _ := json.Marshal(rv)
		ownJSON, _ := json.Marshal(owners)
		errJSON, _ := json.Marshal(errs)
		warnJSON, _ := json.Marshal(warns)

		var subPtr *string
		if d.Subtype != "DEFAULT" && d.Subtype != "" {
			subVal := d.Subtype
			subPtr = &subVal
		}
		sdkAlg := ""
		if hasAlg {
			sdkAlg = alg.SDKName
		}

		outRows = append(outRows, PlanItemRow{
			PlanItemID:         fmt.Sprintf("r%d__%s__%s", d.RevID, d.DutID, cc),
			RevID:              d.RevID,
			DutID:              d.DutID,
			SeqNo:              seq,
			ItemKey:            fmt.Sprintf("%s.%s.%s.%s", d.ModuleName, d.DutName, d.GrpName, cc),
			ModuleName:         d.ModuleName,
			DutName:            d.DutName,
			GrpName:            d.GrpName,
			DutType:            d.TypeCode,
			Subtype:            subPtr,
			Polarity:           pol,
			MeasCode:           cc,
			SdkAlgorithm:       sdkAlg,
			OutputsJSON:        string(outJSON),
			ResolvedValuesJSON: string(rvJSON),
			ParamOwnersJSON:    string(ownJSON),
			ErrCnt:             len(errs),
			ErrsJSON:           string(errJSON),
			WarnsJSON:          string(warnJSON),
			CreatedAt:          ts,
		})
		seq++
	}
	return outRows
}

// resolveSelfRefsInPlanRows는 params의 self."카테고리"[i_target=숫자].출력핀을
// 같은 모듈·DUT·그룹·타입 안에서 참조 카테고리 행을 찾아, i_target이
// 있으면 그 값이 같은 행을 고르고, 점 뒤 출력핀(output_map 오른쪽 값)이
// 매칭되는 row의 item_out에 언더바 그룹을 붙인 값(`DUT~출력_그룹`,
// 그룹 DEFAULT여도 `_DEFAULT` 포함)으로 바꾼다.
// i_target이 없으면 i_target 조건 없이 매칭한다.
// 대상 행의 i_target은 스펙 i_target과 params I_TARGET 둘 다 본다
// (VT처럼 I_TARGET=i_target*width/length로 스케일되는 경우가 있다).
// 매칭되는 행이 없으면 오류로 잡지 않고 원문 그대로 통과시킨다.
// 형식 오류와 없는 카테고리명만 오류로 잡고 해당 params 값은 빼낸다.
// 프론트 engine.ts buildTestplan의 self 참조 치환 패스와 같은 규칙이다.
func resolveSelfRefsInPlanRows(rows []PlanItemRow, duts []dutDBRow, mc *masterCache) []PlanItemRow {
	specITargetByDutID := make(map[string]float64, len(duts))
	for _, d := range duts {
		specsMap := make(map[string]string)
		_ = json.Unmarshal([]byte(d.SpecsJSON), &specsMap)
		for k, v := range specsMap {
			if strings.EqualFold(strings.TrimSpace(k), "i_target") {
				if n, ok := toNum(v); ok {
					specITargetByDutID[d.DutID] = n
				}
			}
		}
	}

	type selfRefCandidate struct {
		itemOut  string
		iTargets []float64
	}
	type outObj struct {
		Code string `json:"code"`
		Name string `json:"name"`
	}
	index := make(map[string][]selfRefCandidate)
	resolvedByRow := make([]map[string]any, len(rows))
	for i, r := range rows {
		rv := make(map[string]any)
		_ = json.Unmarshal([]byte(r.ResolvedValuesJSON), &rv)
		resolvedByRow[i] = rv

		var iTargets []float64
		if n, ok := specITargetByDutID[r.DutID]; ok {
			iTargets = append(iTargets, n)
		}
		for k, v := range rv {
			if !strings.EqualFold(strings.TrimSpace(k), "i_target") {
				continue
			}
			var n float64
			var ok bool
			switch val := v.(type) {
			case float64:
				n, ok = val, true
			case string:
				n, ok = toNum(val)
			}
			if !ok {
				continue
			}
			dup := false
			for _, x := range iTargets {
				if sameITarget(x, n) {
					dup = true
					break
				}
			}
			if !dup {
				iTargets = append(iTargets, n)
			}
		}

		var outputs []outObj
		_ = json.Unmarshal([]byte(r.OutputsJSON), &outputs)
		for _, o := range outputs {
			key := strings.Join([]string{r.ModuleName, r.DutName, r.GrpName, r.DutType, r.MeasCode, o.Code}, "\x00")
			// item_out에 언더바 그룹을 붙인다. item_out이 이미 `_그룹`으로
			// 끝나면 그대로 두고, 그룹 DEFAULT라 접미사가 없으면
			// `_DEFAULT`를 붙인다.
			itemOut := o.Name
			if !strings.HasSuffix(itemOut, "_"+r.GrpName) {
				itemOut += "_" + r.GrpName
			}
			index[key] = append(index[key], selfRefCandidate{itemOut: itemOut, iTargets: iTargets})
		}
	}

	for i := range rows {
		rv := resolvedByRow[i]
		changed := false
		var newErrs []string
		for name, value := range rv {
			ref, isStr := value.(string)
			if !isStr || !isSelfRefExpr(ref) {
				continue
			}
			category, iTarget, iTargetText, output, ok := parseSelfRef(ref)
			resolved := ""
			failMsg := ""
			switch {
			case !ok:
				failMsg = `self 참조 형식 오류: self."카테고리"[i_target=숫자].출력핀 또는 self."카테고리".출력핀 형식이어야 함`
			case mc != nil && func() bool { _, exists := mc.Cats[category]; return !exists }():
				failMsg = fmt.Sprintf("self 참조 오류: 카테고리 '%s'가 기준정보에 없음", category)
			default:
				key := strings.Join([]string{rows[i].ModuleName, rows[i].DutName, rows[i].GrpName, rows[i].DutType, category, output}, "\x00")
				candidates := index[key]
				var matched *selfRefCandidate
				if iTargetText == "" {
					if len(candidates) > 0 {
						matched = &candidates[0]
					}
				} else {
					for j := range candidates {
						for _, x := range candidates[j].iTargets {
							if sameITarget(x, iTarget) {
								matched = &candidates[j]
								break
							}
						}
						if matched != nil {
							break
						}
					}
				}
				// 매칭되면 item_out 값으로 치환하고, 매칭 안 되면 원문 그대로 둔다.
				if matched != nil {
					resolved = matched.itemOut
				} else {
					resolved = ref
				}
			}
			changed = true
			if resolved != "" {
				rv[name] = resolved
			} else {
				delete(rv, name)
				newErrs = append(newErrs, fmt.Sprintf("인자 계산 실패: %s (%s)", name, failMsg))
			}
		}
		if !changed {
			continue
		}
		rvJSON, _ := json.Marshal(rv)
		rows[i].ResolvedValuesJSON = string(rvJSON)
		if len(newErrs) > 0 {
			errs := []string{}
			_ = json.Unmarshal([]byte(rows[i].ErrsJSON), &errs)
			errs = append(errs, newErrs...)
			errJSON, _ := json.Marshal(errs)
			rows[i].ErrsJSON = string(errJSON)
			rows[i].ErrCnt = len(errs)
		}
	}
	return rows
}

func scanDutRows(rows *sql.Rows) ([]dutDBRow, error) {
	var duts []dutDBRow
	for rows.Next() {
		var d dutDBRow
		if err := rows.Scan(&d.DutID, &d.RevID, &d.ModuleName, &d.DutName, &d.GrpName, &d.TypeCode, &d.Subtype, &d.Polarity, &d.PinsJSON, &d.SpecsJSON, &d.SelectedCats); err != nil {
			_ = rows.Close()
			return nil, err
		}
		duts = append(duts, d)
	}
	_ = rows.Close()
	return duts, nil
}

// computeAndInsertPlanRows는 DUT 목록의 plan item을 계산해 준비문으로 일괄 삽입한다.
// self 참조는 같은 모듈·DUT·그룹·타입의 다른 행을 찾아가므로
// 대상 행을 전부 만든 뒤 한 번에 치환한다.
func computeAndInsertPlanRows(tx *sql.Tx, mc *masterCache, duts []dutDBRow, seqStart int) (int, error) {
	stmt, err := tx.Prepare(`INSERT INTO TP_PLAN_ITEM (PLAN_ITEM_ID, REV_ID, DUT_ID, SEQ_NO, ITEM_KEY, MODULE_NAME, DUT_NAME, GRP_NAME, DUT_TYPE, SUBTYPE, POLARITY, MEAS_CODE, SDK_ALGORITHM, OUTPUTS_JSON, RESOLVED_VALUES_JSON, PARAM_OWNERS_JSON, ERR_CNT, ERRS_JSON, WARNS_JSON, CREATED_AT) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
	if err != nil {
		return 0, err
	}
	defer stmt.Close()

	seq := seqStart
	var allRows []PlanItemRow
	for _, d := range duts {
		prows := computePlanRowsForDut(d, mc, seq)
		allRows = append(allRows, prows...)
		seq += len(prows)
	}
	allRows = resolveSelfRefsInPlanRows(allRows, duts, mc)
	for _, r := range allRows {
		var subArg any
		if r.Subtype != nil {
			subArg = *r.Subtype
		}
		if _, err := stmt.Exec(
			r.PlanItemID, r.RevID, r.DutID, r.SeqNo, r.ItemKey,
			r.ModuleName, r.DutName, r.GrpName, r.DutType, subArg,
			r.Polarity, r.MeasCode, r.SdkAlgorithm, r.OutputsJSON,
			r.ResolvedValuesJSON, r.ParamOwnersJSON, r.ErrCnt,
			r.ErrsJSON, r.WarnsJSON, r.CreatedAt,
		); err != nil {
			return 0, err
		}
	}
	return len(allRows), nil
}

func (s *TestplanDB) rebuildPlanForRevTx(tx *sql.Tx, revID int64) (int, error) {
	mc, err := s.loadMasterCacheTx(tx)
	if err != nil {
		return 0, err
	}
	if _, err := tx.Exec(`DELETE FROM TP_PLAN_ITEM WHERE REV_ID = ?`, revID); err != nil {
		return 0, err
	}
	rows, err := tx.Query(`SELECT DUT_ID, REV_ID, MODULE_NAME, DUT_NAME, GRP_NAME, TYPE_CODE, SUBTYPE, POLARITY, PINS_JSON, SPECS_JSON, SELECTED_CATS_JSON FROM TP_DUT WHERE REV_ID = ? ORDER BY ROWID`, revID)
	if err != nil {
		return 0, err
	}
	duts, err := scanDutRows(rows)
	if err != nil {
		return 0, err
	}
	return computeAndInsertPlanRows(tx, mc, duts, 1)
}

// rebuildPlanForModulesTx는 변경된 모듈의 plan item만 지우고 다시 만든다.
// 모듈만 바뀐 결재 승인에서 리비전 전체(수천 DUT)를 재계산하지 않기 위한
// 증분 재빌드다. self 참조 후보는 같은 모듈 안에서만 찾으므로 모듈 단위
// 재계산으로 충분하다. 기준정보(Type/Category/Algorithm)가 바뀐 경우에는
// 영향 범위가 전체라 호출 쪽에서 rebuildPlanForRevTx를 써야 한다.
func (s *TestplanDB) rebuildPlanForModulesTx(tx *sql.Tx, revID int64, modules map[string]bool) (int, error) {
	if len(modules) == 0 {
		return 0, nil
	}
	mc, err := s.loadMasterCacheTx(tx)
	if err != nil {
		return 0, err
	}
	names := make([]string, 0, len(modules))
	for name := range modules {
		names = append(names, name)
	}
	placeholders := strings.Repeat("?,", len(names))
	placeholders = placeholders[:len(placeholders)-1]
	args := make([]any, 0, len(names)+1)
	args = append(args, revID)
	for _, name := range names {
		args = append(args, name)
	}
	if _, err := tx.Exec(
		`DELETE FROM TP_PLAN_ITEM WHERE REV_ID = ? AND MODULE_NAME IN (`+placeholders+`)`, args...,
	); err != nil {
		return 0, err
	}
	// SEQ_NO는 남은 행 뒤에 이어 붙인다. 변경 모듈 DUT는 삭제 후 재삽입돼
	// ROWID도 뒤로 가므로 전체 재빌드 때와 같은 순서가 된다.
	var maxSeq int
	_ = tx.QueryRow(`SELECT COALESCE(MAX(SEQ_NO), 0) FROM TP_PLAN_ITEM WHERE REV_ID = ?`, revID).Scan(&maxSeq)

	rows, err := tx.Query(
		`SELECT DUT_ID, REV_ID, MODULE_NAME, DUT_NAME, GRP_NAME, TYPE_CODE, SUBTYPE, POLARITY, PINS_JSON, SPECS_JSON, SELECTED_CATS_JSON FROM TP_DUT WHERE REV_ID = ? AND MODULE_NAME IN (`+placeholders+`) ORDER BY ROWID`,
		args...,
	)
	if err != nil {
		return 0, err
	}
	duts, err := scanDutRows(rows)
	if err != nil {
		return 0, err
	}
	return computeAndInsertPlanRows(tx, mc, duts, maxSeq+1)
}

func (s *TestplanDB) GetFrontendState() (*FrontendStateResponse, error) {
	return s.GetFrontendStateForPart("")
}

func (s *TestplanDB) GetFrontendStateForPart(partID string) (*FrontendStateResponse, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()

	resolvedPartID, resolvedProcID, revID, err := s.resolvePartRevID(partID)
	if err != nil {
		return nil, err
	}
	procs, parts, err := s.listProcessesAndPartsNoLock()
	if err != nil {
		return nil, err
	}

	specs := []TpSpec{}
	rows, err := s.db.Query(`SELECT SPEC_KEY, UNIT, DEFAULT_VAL FROM TP_SPEC_DEF ORDER BY ROWID`)
	if err != nil {
		return nil, err
	}
	for i := 1; rows.Next(); i++ {
		var sp TpSpec
		sp.ID = fmt.Sprintf("spec-%d", i)
		if err := rows.Scan(&sp.Name, &sp.Unit, &sp.Def); err == nil {
			specs = append(specs, sp)
		}
	}
	_ = rows.Close()

	algs := []TpAlg{}
	rows, err = s.db.Query(`SELECT ALGORITHM_ID, PINS_DEF, PARAMS_DEF, OUTPUTS_DEF, MEMO, COALESCE(REV_NO, 1) FROM TP_ALGORITHM ORDER BY ROWID`)
	if err != nil {
		return nil, err
	}
	for i := 1; rows.Next(); i++ {
		var a TpAlg
		a.ID = fmt.Sprintf("alg-%d", i)
		if err := rows.Scan(&a.Algorithm, &a.Pins, &a.Params, &a.Outputs, &a.Memo, &a.RevNo); err == nil {
			algs = append(algs, a)
		}
	}
	_ = rows.Close()

	reqPinsByType := make(map[string][]string)
	optPinsByType := make(map[string][]string)
	rows, err = s.db.Query(`SELECT TYPE_CODE, PIN_NAME, IS_REQUIRED FROM TP_TYPE_PIN ORDER BY TYPE_CODE, SORT_ORDER`)
	if err != nil {
		return nil, err
	}
	for rows.Next() {
		var tc, pn string
		var req int
		if err := rows.Scan(&tc, &pn, &req); err == nil {
			if req == 1 {
				reqPinsByType[tc] = append(reqPinsByType[tc], pn)
			} else {
				optPinsByType[tc] = append(optPinsByType[tc], pn)
			}
		}
	}
	_ = rows.Close()

	catsByType := make(map[string][]string)
	rows, err = s.db.Query(`SELECT TYPE_CODE, CATEGORY_CODE FROM TP_TYPE_CATEGORY ORDER BY TYPE_CODE, SORT_ORDER`)
	if err != nil {
		return nil, err
	}
	for rows.Next() {
		var tc, cc string
		if err := rows.Scan(&tc, &cc); err == nil {
			catsByType[tc] = append(catsByType[tc], cc)
		}
	}
	_ = rows.Close()

	types := []TpType{}
	rows, err = s.db.Query(`SELECT TYPE_CODE, SUBTYPES, POLARITY_RULE, SPECS_CSV, MEMO, COALESCE(REV_NO, 1) FROM TP_TYPE ORDER BY ROWID`)
	if err != nil {
		return nil, err
	}
	for i := 1; rows.Next(); i++ {
		var t TpType
		t.ID = fmt.Sprintf("type-%d", i)
		if err := rows.Scan(&t.Type, &t.Subtypes, &t.Polarity, &t.Specs, &t.Memo, &t.RevNo); err == nil {
			t.PinOrder = strings.Join(reqPinsByType[t.Type], ",")
			t.OptionalPins = strings.Join(optPinsByType[t.Type], ",")
			t.Categories = strings.Join(catsByType[t.Type], ",")
			types = append(types, t)
		}
	}
	_ = rows.Close()

	items := []TpItem{}
	rows, err = s.db.Query(`SELECT CATEGORY_CODE, USE_PINS, REQUIRED_SPECS, OPTIONAL_SPECS, COALESCE(ALGORITHM_ID,''), PARAMS_EXPR, PIN_MAP, OUTPUT_MAP, MEMO, SIGNED_PARAMS_JSON, COALESCE(REV_NO, 1) FROM TP_CATEGORY ORDER BY ROWID`)
	if err != nil {
		return nil, err
	}
	for i := 1; rows.Next(); i++ {
		var it TpItem
		var sgRaw string
		it.ID = fmt.Sprintf("item-%d", i)
		if err := rows.Scan(&it.Item, &it.UsePins, &it.RequiredSpecs, &it.OptionalSpecs, &it.Algorithm, &it.Params, &it.PinMap, &it.OutputMap, &it.Memo, &sgRaw, &it.RevNo); err == nil {
			_ = json.Unmarshal([]byte(sgRaw), &it.SignedParams)
			if it.SignedParams == nil {
				it.SignedParams = []string{}
			}
			items = append(items, it)
		}
	}
	_ = rows.Close()

	duts := []TpDut{}
	rows, err = s.db.Query(`SELECT DUT_ID, MODULE_NAME, DUT_NAME, GRP_NAME, TYPE_CODE, SUBTYPE, PINS_JSON, SPECS_JSON, SELECTED_CATS_JSON, COALESCE(REV_NO, 1) FROM TP_DUT WHERE REV_ID = ? ORDER BY MODULE_NAME, SORT_ORDER, ROWID`, revID)
	if err != nil {
		return nil, err
	}
	for rows.Next() {
		var d TpDut
		var pinsRaw, specsRaw, catsRaw string
		if err := rows.Scan(&d.ID, &d.Module, &d.Dut, &d.Group, &d.Type, &d.Subtype, &pinsRaw, &specsRaw, &catsRaw, &d.RevNo); err == nil {
			pmap := make(map[string]string)
			_ = json.Unmarshal([]byte(pinsRaw), &pmap)
			slots := append(append([]string{}, reqPinsByType[d.Type]...), optPinsByType[d.Type]...)
			d.Pins = make([]string, len(slots))
			for si, sn := range slots {
				d.Pins[si] = pmap[sn]
			}
			var selCats []string
			_ = json.Unmarshal([]byte(catsRaw), &selCats)
			d.Items = strings.Join(selCats, ",")
			d.SpecValues = make(map[string]string)
			_ = json.Unmarshal([]byte(specsRaw), &d.SpecValues)
			duts = append(duts, d)
		}
	}
	_ = rows.Close()

	var totalDuts, totalPlan int
	_ = s.db.QueryRow(`SELECT COUNT(*) FROM TP_DUT WHERE REV_ID = ?`, revID).Scan(&totalDuts)
	_ = s.db.QueryRow(`SELECT COUNT(*) FROM TP_PLAN_ITEM WHERE REV_ID = ?`, revID).Scan(&totalPlan)

	return &FrontendStateResponse{
		RevID:     revID,
		ProcessID: resolvedProcID,
		PartID:    resolvedPartID,
		Processes: procs,
		Parts:     parts,
		Counts: StateCounts{
			Duts:      totalDuts,
			PlanItems: totalPlan,
			Types:     len(types),
			Items:     len(items),
			Algs:      len(algs),
			Specs:     len(specs),
		},
		State: TpState{
			Types: types,
			Items: items,
			Algs:  algs,
			Specs: specs,
			Duts:  duts,
		},
	}, nil
}

func (s *TestplanDB) SyncFrontendState(st TpState) (*SyncStateResponse, error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	ts := nowISO()
	if _, err := s.db.Exec(`PRAGMA foreign_keys = OFF;`); err != nil {
		return nil, err
	}
	tx, err := s.db.Begin()
	if err != nil {
		_, _ = s.db.Exec(`PRAGMA foreign_keys = ON;`)
		return nil, err
	}
	defer func() {
		_ = tx.Rollback()
		_, _ = s.db.Exec(`PRAGMA foreign_keys = ON;`)
	}()

	revID, err := s.getActiveRevIDTx(tx)
	if err != nil {
		return nil, err
	}

	if _, err := tx.Exec(`DELETE FROM TP_PLAN_ITEM WHERE REV_ID = ?`, revID); err != nil {
		return nil, err
	}
	if _, err := tx.Exec(`DELETE FROM TP_DUT WHERE REV_ID = ?`, revID); err != nil {
		return nil, err
	}
	for _, tbl := range []string{"TP_TYPE_CATEGORY", "TP_CATEGORY", "TP_ALGORITHM", "TP_TYPE_PIN", "TP_TYPE", "TP_SPEC_DEF"} {
		if _, err := tx.Exec("DELETE FROM " + tbl); err != nil {
			return nil, err
		}
	}

	for _, sp := range st.Specs {
		sk := strings.TrimSpace(sp.Name)
		if sk != "" {
			if _, err := tx.Exec(
				`INSERT OR REPLACE INTO TP_SPEC_DEF (SPEC_KEY, UNIT, DEFAULT_VAL, CREATED_AT, UPDATED_AT) VALUES (?,?,?,?,?)`,
				sk, sp.Unit, sp.Def, ts, ts,
			); err != nil {
				return nil, err
			}
		}
	}

	algIDs := make(map[string]bool)
	for _, a := range st.Algs {
		aid := strings.TrimSpace(a.Algorithm)
		if aid == "" {
			continue
		}
		parts := strings.SplitN(aid, "/", 2)
		sdk := strings.TrimSpace(parts[0])
		variant := ""
		if len(parts) > 1 {
			variant = strings.TrimSpace(parts[1])
		}
		algIDs[aid] = true
		if _, err := tx.Exec(
			`INSERT OR REPLACE INTO TP_ALGORITHM (ALGORITHM_ID, SDK_NAME, VARIANT, PINS_DEF, PARAMS_DEF, OUTPUTS_DEF, MEMO, CREATED_AT, UPDATED_AT) VALUES (?,?,?,?,?,?,?,?,?)`,
			aid, sdk, variant, a.Pins, a.Params, a.Outputs, a.Memo, ts, ts,
		); err != nil {
			return nil, err
		}
	}

	typePinsMap := make(map[string][]string)
	for _, t := range st.Types {
		tc := strings.TrimSpace(t.Type)
		if tc == "" {
			continue
		}
		if _, err := tx.Exec(
			`INSERT OR REPLACE INTO TP_TYPE (TYPE_CODE, SUBTYPES, POLARITY_RULE, SPECS_CSV, MEMO, CREATED_AT, UPDATED_AT) VALUES (?,?,?,?,?,?,?)`,
			tc, t.Subtypes, t.Polarity, t.Specs, t.Memo, ts, ts,
		); err != nil {
			return nil, err
		}
		reqP := splitList(t.PinOrder)
		optP := splitList(t.OptionalPins)
		typePinsMap[tc] = append(append([]string{}, reqP...), optP...)
		for i, pn := range reqP {
			if _, err := tx.Exec(`INSERT OR REPLACE INTO TP_TYPE_PIN (TYPE_CODE, PIN_NAME, SORT_ORDER, IS_REQUIRED) VALUES (?,?,?,1)`, tc, pn, i+1); err != nil {
				return nil, err
			}
		}
		for i, pn := range optP {
			if _, err := tx.Exec(`INSERT OR REPLACE INTO TP_TYPE_PIN (TYPE_CODE, PIN_NAME, SORT_ORDER, IS_REQUIRED) VALUES (?,?,?,0)`, tc, pn, len(reqP)+i+1); err != nil {
				return nil, err
			}
		}
	}

	catCodes := make(map[string]bool)
	for _, it := range st.Items {
		cc := strings.TrimSpace(it.Item)
		if cc == "" {
			continue
		}
		alg := strings.TrimSpace(it.Algorithm)
		var algArg any
		if alg != "" && algIDs[alg] {
			algArg = alg
		}
		sg := it.SignedParams
		if sg == nil {
			sg = []string{}
		}
		sgJSON, _ := json.Marshal(sg)
		catCodes[cc] = true
		if _, err := tx.Exec(
			`INSERT OR REPLACE INTO TP_CATEGORY (CATEGORY_CODE, ALGORITHM_ID, USE_PINS, REQUIRED_SPECS, OPTIONAL_SPECS, PIN_MAP, PARAMS_EXPR, OUTPUT_MAP, SIGNED_PARAMS_JSON, MEMO, CREATED_AT, UPDATED_AT) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
			cc, algArg, it.UsePins, it.RequiredSpecs, it.OptionalSpecs, it.PinMap, it.Params, it.OutputMap, string(sgJSON), it.Memo, ts, ts,
		); err != nil {
			return nil, err
		}
	}

	for _, t := range st.Types {
		tc := strings.TrimSpace(t.Type)
		for i, cc := range splitList(t.Categories) {
			if catCodes[cc] {
				if _, err := tx.Exec(`INSERT OR REPLACE INTO TP_TYPE_CATEGORY (TYPE_CODE, CATEGORY_CODE, SORT_ORDER) VALUES (?,?,?)`, tc, cc, i+1); err != nil {
					return nil, err
				}
			}
		}
	}

	for i, d := range st.Duts {
		tc := strings.TrimSpace(d.Type)
		slots, ok := typePinsMap[tc]
		if !ok {
			continue
		}
		pinsObj := make(map[string]string)
		for si, sn := range slots {
			if si < len(d.Pins) && strings.TrimSpace(d.Pins[si]) != "" {
				pinsObj[sn] = strings.TrimSpace(d.Pins[si])
			}
		}
		sv := d.SpecValues
		if sv == nil {
			sv = map[string]string{}
		}
		pol := strings.TrimSpace(sv["polarity"])
		dutID := strings.TrimSpace(d.ID)
		if dutID == "" {
			dutID = fmt.Sprintf("dut-%d", i+1)
		}
		grp := strings.TrimSpace(d.Group)
		if grp == "" {
			grp = "DEFAULT"
		}
		sub := strings.TrimSpace(d.Subtype)
		if sub == "" {
			sub = "DEFAULT"
		}
		pinsJSON, _ := json.Marshal(pinsObj)
		specsJSON, _ := json.Marshal(sv)
		catsJSON, _ := json.Marshal(splitList(d.Items))

		if _, err := tx.Exec(
			`INSERT OR REPLACE INTO TP_DUT (DUT_ID, REV_ID, MODULE_NAME, DUT_NAME, GRP_NAME, TYPE_CODE, SUBTYPE, POLARITY, PINS_JSON, SPECS_JSON, SELECTED_CATS_JSON, CREATED_AT, UPDATED_AT) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
			dutID, revID, strings.TrimSpace(d.Module), strings.TrimSpace(d.Dut), grp, tc, sub, pol, string(pinsJSON), string(specsJSON), string(catsJSON), ts, ts,
		); err != nil {
			return nil, err
		}
	}

	planCount, err := s.rebuildPlanForRevTx(tx, revID)
	if err != nil {
		return nil, err
	}

	payloadJSON, _ := json.Marshal(map[string]int{"duts": len(st.Duts), "plan_items": planCount})
	if _, err := tx.Exec(
		`INSERT INTO TP_CHANGE_LOG (ENTITY_TYPE, ENTITY_KEY, ACTION, PAYLOAD_JSON, CREATED_AT) VALUES ('STATE', ?, 'SYNC', ?, ?)`,
		fmt.Sprintf("rev-%d", revID), string(payloadJSON), ts,
	); err != nil {
		return nil, err
	}

	if err := tx.Commit(); err != nil {
		return nil, err
	}
	_, _ = s.db.Exec(`PRAGMA foreign_keys = ON;`)
	return &SyncStateResponse{
		OK:        true,
		RevID:     revID,
		Duts:      len(st.Duts),
		PlanItems: planCount,
		SavedAt:   ts,
	}, nil
}

func (s *TestplanDB) BulkInsertDuts(records []BulkDutRecord) (*BulkInsertResponse, error) {
	t0 := time.Now()
	s.mu.Lock()
	defer s.mu.Unlock()

	ts := nowISO()
	tx, err := s.db.Begin()
	if err != nil {
		return nil, err
	}
	defer func() { _ = tx.Rollback() }()

	revID, err := s.getActiveRevIDTx(tx)
	if err != nil {
		return nil, err
	}
	mc, err := s.loadMasterCacheTx(tx)
	if err != nil {
		return nil, err
	}

	var curMaxSeq int
	_ = tx.QueryRow(`SELECT COALESCE(MAX(SEQ_NO), 0) FROM TP_PLAN_ITEM WHERE REV_ID = ?`, revID).Scan(&curMaxSeq)
	seq := curMaxSeq + 1

	dutStmt, err := tx.Prepare(`INSERT OR REPLACE INTO TP_DUT (DUT_ID, REV_ID, MODULE_NAME, DUT_NAME, GRP_NAME, TYPE_CODE, SUBTYPE, POLARITY, PINS_JSON, SPECS_JSON, SELECTED_CATS_JSON, CREATED_AT, UPDATED_AT) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`)
	if err != nil {
		return nil, err
	}
	defer dutStmt.Close()

	planStmt, err := tx.Prepare(`INSERT OR REPLACE INTO TP_PLAN_ITEM (PLAN_ITEM_ID, REV_ID, DUT_ID, SEQ_NO, ITEM_KEY, MODULE_NAME, DUT_NAME, GRP_NAME, DUT_TYPE, SUBTYPE, POLARITY, MEAS_CODE, SDK_ALGORITHM, OUTPUTS_JSON, RESOLVED_VALUES_JSON, PARAM_OWNERS_JSON, ERR_CNT, ERRS_JSON, WARNS_JSON, CREATED_AT) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
	if err != nil {
		return nil, err
	}
	defer planStmt.Close()

	planInserted := 0
	var bulkDuts []dutDBRow
	var bulkRows []PlanItemRow
	for _, rec := range records {
		grp := rec.Group
		if grp == "" {
			grp = "DEFAULT"
		}
		sub := rec.Subtype
		if sub == "" {
			sub = "DEFAULT"
		}
		pins := rec.Pins
		if pins == nil {
			pins = map[string]string{}
		}
		specs := rec.Specs
		if specs == nil {
			specs = map[string]string{}
		}
		cats := rec.SelectedCats
		if cats == nil {
			cats = []string{}
		}
		pinsJSON, _ := json.Marshal(pins)
		specsJSON, _ := json.Marshal(specs)
		catsJSON, _ := json.Marshal(cats)

		if _, err := dutStmt.Exec(
			rec.DutID, revID, rec.Module, rec.Dut, grp, rec.TypeCode, sub, rec.Polarity,
			string(pinsJSON), string(specsJSON), string(catsJSON), ts, ts,
		); err != nil {
			return nil, err
		}

		drow := dutDBRow{
			DutID:        rec.DutID,
			RevID:        revID,
			ModuleName:   rec.Module,
			DutName:      rec.Dut,
			GrpName:      grp,
			TypeCode:     rec.TypeCode,
			Subtype:      sub,
			Polarity:     rec.Polarity,
			PinsJSON:     string(pinsJSON),
			SpecsJSON:    string(specsJSON),
			SelectedCats: string(catsJSON),
		}
		prows := computePlanRowsForDut(drow, mc, seq)
		bulkDuts = append(bulkDuts, drow)
		bulkRows = append(bulkRows, prows...)
		seq += len(prows)
	}
	// self 참조 치환은 배치 전체 행을 만든 뒤 한 번에 한다.
	bulkRows = resolveSelfRefsInPlanRows(bulkRows, bulkDuts, mc)
	for _, r := range bulkRows {
		var subArg any
		if r.Subtype != nil {
			subArg = *r.Subtype
		}
		if _, err := planStmt.Exec(
			r.PlanItemID, r.RevID, r.DutID, r.SeqNo, r.ItemKey,
			r.ModuleName, r.DutName, r.GrpName, r.DutType, subArg,
			r.Polarity, r.MeasCode, r.SdkAlgorithm, r.OutputsJSON,
			r.ResolvedValuesJSON, r.ParamOwnersJSON, r.ErrCnt,
			r.ErrsJSON, r.WarnsJSON, r.CreatedAt,
		); err != nil {
			return nil, err
		}
		planInserted++
	}

	if err := tx.Commit(); err != nil {
		return nil, err
	}
	elapsed := float64(time.Since(t0).Microseconds()) / 1000.0
	return &BulkInsertResponse{
		InsertedDuts:      len(records),
		InsertedPlanItems: planInserted,
		ElapsedMs:         elapsed,
	}, nil
}

func (s *TestplanDB) QueryPlanPaginated(page, pageSize int, dutType, measCode string, errOnly bool, q string) (*PlanQueryResponse, error) {
	t0 := time.Now()
	s.mu.RLock()
	defer s.mu.RUnlock()

	if page < 1 {
		page = 1
	}
	if pageSize < 1 {
		pageSize = 50
	}
	if pageSize > 1000 {
		pageSize = 1000
	}

	revID, err := s.getActiveRevID()
	if err != nil {
		return nil, err
	}

	where := []string{"REV_ID = ?"}
	args := []any{revID}
	if dutType != "" {
		where = append(where, "DUT_TYPE = ?")
		args = append(args, dutType)
	}
	if measCode != "" {
		where = append(where, "MEAS_CODE = ?")
		args = append(args, measCode)
	}
	if errOnly {
		where = append(where, "ERR_CNT > 0")
	}
	if q != "" {
		where = append(where, "ITEM_KEY LIKE ?")
		args = append(args, "%"+q+"%")
	}

	whereSQL := strings.Join(where, " AND ")
	var total int
	if err := s.db.QueryRow("SELECT COUNT(*) FROM TP_PLAN_ITEM WHERE "+whereSQL, args...).Scan(&total); err != nil {
		return nil, err
	}

	offset := (page - 1) * pageSize
	queryArgs := append(append([]any{}, args...), pageSize, offset)
	rows, err := s.db.Query(
		"SELECT PLAN_ITEM_ID, REV_ID, DUT_ID, SEQ_NO, ITEM_KEY, MODULE_NAME, DUT_NAME, GRP_NAME, DUT_TYPE, SUBTYPE, POLARITY, MEAS_CODE, SDK_ALGORITHM, OUTPUTS_JSON, RESOLVED_VALUES_JSON, PARAM_OWNERS_JSON, ERR_CNT, ERRS_JSON, WARNS_JSON, CREATED_AT FROM TP_PLAN_ITEM WHERE "+whereSQL+" ORDER BY SEQ_NO LIMIT ? OFFSET ?",
		queryArgs...,
	)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	resultRows := []PlanItemRow{}
	for rows.Next() {
		var r PlanItemRow
		var sub sql.NullString
		if err := rows.Scan(
			&r.PlanItemID, &r.RevID, &r.DutID, &r.SeqNo, &r.ItemKey,
			&r.ModuleName, &r.DutName, &r.GrpName, &r.DutType, &sub,
			&r.Polarity, &r.MeasCode, &r.SdkAlgorithm, &r.OutputsJSON,
			&r.ResolvedValuesJSON, &r.ParamOwnersJSON, &r.ErrCnt,
			&r.ErrsJSON, &r.WarnsJSON, &r.CreatedAt,
		); err != nil {
			return nil, err
		}
		if sub.Valid {
			v := sub.String
			r.Subtype = &v
		}
		resultRows = append(resultRows, r)
	}

	elapsed := float64(time.Since(t0).Microseconds()) / 1000.0
	return &PlanQueryResponse{
		Total:     total,
		Page:      page,
		PageSize:  pageSize,
		ElapsedMs: elapsed,
		Rows:      resultRows,
	}, nil
}
