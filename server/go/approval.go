package main

import (
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"sort"
	"strings"
)

// =============================================================================
// Domain Types: ChangeSet, Module/Row-Level Lock, Conflict Interlock, N-Stage
// =============================================================================

type ConflictError struct {
	Code        string `json:"code"`
	Message     string `json:"error"`
	EntityType  string `json:"entity_type,omitempty"`
	EntityKey   string `json:"entity_key,omitempty"`
	RequestID   int64  `json:"request_id,omitempty"`
	LockedBy    string `json:"locked_by,omitempty"`
	ExpectedRev int    `json:"expected_rev,omitempty"`
	ActualRev   int    `json:"actual_rev,omitempty"`
}

func (e *ConflictError) Error() string {
	return e.Message
}

type DiffEntry struct {
	Section   string `json:"section"` // type | category | algorithm | module
	Action    string `json:"action"`  // add | modify | delete
	Key       string `json:"key"`
	Field     string `json:"field"`
	BeforeVal string `json:"beforeVal"`
	AfterVal  string `json:"afterVal"`
}

type DiffSummary struct {
	Added    int         `json:"added"`
	Modified int         `json:"modified"`
	Deleted  int         `json:"deleted"`
	Total    int         `json:"total"`
	Scope    string      `json:"scope"` // MASTER | DUT_SPEC | BOTH | NONE
	Entries  []DiffEntry `json:"entries"`
}

type ApprovalStepInput struct {
	RoleLabel    string `json:"role_label"`
	ApproverName string `json:"approver_name"`
}

type ApprovalStep struct {
	StepID       int64  `json:"step_id"`
	RequestID    int64  `json:"request_id"`
	StepOrder    int    `json:"step_order"`
	RoleLabel    string `json:"role_label"`
	ApproverName string `json:"approver_name"`
	Status       string `json:"status"` // WAITING | PENDING | APPROVED | REJECTED
	Comment      string `json:"comment"`
	DecidedAt    string `json:"decided_at"`
}

type ApprovalChangeInput struct {
	EntityType string          `json:"entity_type"` // type | category | algorithm | module
	EntityKey  string          `json:"entity_key"`
	Op         string          `json:"op"` // ADD | MODIFY | DELETE
	BaseRev    int             `json:"base_rev"`
	After      json.RawMessage `json:"after,omitempty"`
}

type ApprovalChange struct {
	ChangeID   int64  `json:"change_id"`
	RequestID  int64  `json:"request_id"`
	EntityType string `json:"entity_type"`
	EntityKey  string `json:"entity_key"`
	Op         string `json:"op"`
	BaseRev    int    `json:"base_rev"`
	NewRev     int    `json:"new_rev"`
	BeforeJSON string `json:"before_json,omitempty"`
	AfterJSON  string `json:"after_json,omitempty"`
}

type ApprovalLock struct {
	EntityType string `json:"entity_type"`
	EntityKey  string `json:"entity_key"`
	PartID     string `json:"part_id,omitempty"`
	RequestID  int64  `json:"request_id"`
	LockedBy   string `json:"locked_by"`
	LockedAt   string `json:"locked_at"`
	Title      string `json:"title,omitempty"`
}

type ApprovalRequest struct {
	RequestID   int64            `json:"request_id"`
	Title       string           `json:"title"`
	Reason      string           `json:"reason"`
	Requester   string           `json:"requester"`
	PartID      string           `json:"part_id,omitempty"`
	Scope       string           `json:"scope"`
	Status      string           `json:"status"` // PENDING | APPROVED | REJECTED | CANCELED
	CurrentStep int              `json:"current_step"`
	TotalSteps  int              `json:"total_steps"`
	Diff        DiffSummary      `json:"diff"`
	Steps       []ApprovalStep   `json:"steps"`
	Changes     []ApprovalChange `json:"changes"`
	CreatedAt   string           `json:"created_at"`
	DecidedAt   string           `json:"decided_at"`
}

type CreateApprovalPayload struct {
	Title     string                `json:"title"`
	Reason    string                `json:"reason"`
	Requester string                `json:"requester"`
	PartID    string                `json:"part_id,omitempty"`
	Steps     []ApprovalStepInput   `json:"steps"`
	Changes   []ApprovalChangeInput `json:"changes"`
}

type DecideApprovalPayload struct {
	Decision string `json:"decision"` // APPROVED | REJECTED
	Comment  string `json:"comment"`
	Actor    string `json:"actor"`
}

// =============================================================================
// Schema Initialization (with safe migration to module-level CHECK constraint)
// =============================================================================

func (s *TestplanDB) InitApprovalSchema() error {
	s.mu.Lock()
	defer s.mu.Unlock()

	// Detect legacy schema (BEFORE_JSON or old 'dut' CHECK constraint) and migrate cleanly
	var hasLegacyBefore int
	_ = s.db.QueryRow(`SELECT COUNT(*) FROM pragma_table_info('TP_APPROVAL_REQUEST') WHERE name = 'BEFORE_JSON'`).Scan(&hasLegacyBefore)
	var lockDDL string
	_ = s.db.QueryRow(`SELECT COALESCE(sql, '') FROM sqlite_master WHERE type='table' AND name='TP_APPROVAL_LOCK'`).Scan(&lockDDL)
	if hasLegacyBefore > 0 || (lockDDL != "" && !strings.Contains(lockDDL, "'module'")) {
		_, _ = s.db.Exec(`DROP TABLE IF EXISTS TP_APPROVAL_LOCK; DROP TABLE IF EXISTS TP_APPROVAL_CHANGE; DROP TABLE IF EXISTS TP_APPROVAL_STEP; DROP TABLE IF EXISTS TP_APPROVAL_REQUEST; DROP TABLE IF EXISTS TP_APPROVAL_BASELINE;`)
	}

	ddl := `
CREATE TABLE IF NOT EXISTS TP_APPROVAL_REQUEST (
    REQUEST_ID      INTEGER PRIMARY KEY AUTOINCREMENT,
    TITLE           TEXT NOT NULL,
    REASON          TEXT DEFAULT '',
    REQUESTER       TEXT NOT NULL,
    PART_ID         TEXT NOT NULL DEFAULT '',
    SCOPE           TEXT NOT NULL,
    STATUS          TEXT NOT NULL DEFAULT 'PENDING' CHECK (STATUS IN ('PENDING', 'APPROVED', 'REJECTED', 'CANCELED')),
    CURRENT_STEP    INTEGER NOT NULL DEFAULT 1,
    TOTAL_STEPS     INTEGER NOT NULL DEFAULT 1,
    DIFF_JSON       TEXT NOT NULL DEFAULT '{}',
    CREATED_AT      TEXT NOT NULL,
    DECIDED_AT      TEXT DEFAULT ''
);

CREATE TABLE IF NOT EXISTS TP_APPROVAL_STEP (
    STEP_ID         INTEGER PRIMARY KEY AUTOINCREMENT,
    REQUEST_ID      INTEGER NOT NULL,
    STEP_ORDER      INTEGER NOT NULL,
    ROLE_LABEL      TEXT NOT NULL,
    APPROVER_NAME   TEXT NOT NULL,
    STATUS          TEXT NOT NULL DEFAULT 'WAITING' CHECK (STATUS IN ('WAITING', 'PENDING', 'APPROVED', 'REJECTED')),
    COMMENT         TEXT DEFAULT '',
    DECIDED_AT      TEXT DEFAULT '',
    FOREIGN KEY (REQUEST_ID) REFERENCES TP_APPROVAL_REQUEST(REQUEST_ID) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS TP_APPROVAL_CHANGE (
    CHANGE_ID       INTEGER PRIMARY KEY AUTOINCREMENT,
    REQUEST_ID      INTEGER NOT NULL,
    ENTITY_TYPE     TEXT NOT NULL CHECK (ENTITY_TYPE IN ('type', 'category', 'algorithm', 'module')),
    ENTITY_KEY      TEXT NOT NULL,
    OP_TYPE         TEXT NOT NULL CHECK (OP_TYPE IN ('ADD', 'MODIFY', 'DELETE')),
    BASE_REV        INTEGER NOT NULL DEFAULT 0,
    NEW_REV         INTEGER NOT NULL DEFAULT 0,
    BEFORE_JSON     TEXT DEFAULT '',
    AFTER_JSON      TEXT DEFAULT '',
    FOREIGN KEY (REQUEST_ID) REFERENCES TP_APPROVAL_REQUEST(REQUEST_ID) ON DELETE CASCADE,
    UNIQUE (REQUEST_ID, ENTITY_TYPE, ENTITY_KEY)
);

CREATE TABLE IF NOT EXISTS TP_APPROVAL_LOCK (
    ENTITY_TYPE     TEXT NOT NULL CHECK (ENTITY_TYPE IN ('type', 'category', 'algorithm', 'module')),
    ENTITY_KEY      TEXT NOT NULL,
    PART_ID         TEXT NOT NULL DEFAULT '',
    REQUEST_ID      INTEGER NOT NULL,
    LOCKED_BY       TEXT NOT NULL,
    LOCKED_AT       TEXT NOT NULL,
    PRIMARY KEY (ENTITY_TYPE, ENTITY_KEY, PART_ID),
    FOREIGN KEY (REQUEST_ID) REFERENCES TP_APPROVAL_REQUEST(REQUEST_ID) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS IDX_TP_APPR_STATUS ON TP_APPROVAL_REQUEST (STATUS, CREATED_AT);
CREATE INDEX IF NOT EXISTS IDX_TP_STEP_REQ    ON TP_APPROVAL_STEP (REQUEST_ID, STEP_ORDER);
CREATE INDEX IF NOT EXISTS IDX_TP_CHG_REQ     ON TP_APPROVAL_CHANGE (REQUEST_ID);
CREATE INDEX IF NOT EXISTS IDX_TP_LOCK_REQ    ON TP_APPROVAL_LOCK (REQUEST_ID);
`
	if _, err := s.db.Exec(ddl); err != nil {
		return err
	}
	// Safe idempotent migration for existing SQLite files missing PART_ID
	_, _ = s.db.Exec(`ALTER TABLE TP_APPROVAL_REQUEST ADD COLUMN PART_ID TEXT NOT NULL DEFAULT ''`)
	var curLockDDL string
	_ = s.db.QueryRow(`SELECT COALESCE(sql, '') FROM sqlite_master WHERE type='table' AND name='TP_APPROVAL_LOCK'`).Scan(&curLockDDL)
	if curLockDDL != "" && !strings.Contains(curLockDDL, "PART_ID") {
		_, _ = s.db.Exec(`
			CREATE TABLE TP_APPROVAL_LOCK_NEW (
				ENTITY_TYPE TEXT NOT NULL CHECK (ENTITY_TYPE IN ('type', 'category', 'algorithm', 'module')),
				ENTITY_KEY  TEXT NOT NULL,
				PART_ID     TEXT NOT NULL DEFAULT '',
				REQUEST_ID  INTEGER NOT NULL,
				LOCKED_BY   TEXT NOT NULL,
				LOCKED_AT   TEXT NOT NULL,
				PRIMARY KEY (ENTITY_TYPE, ENTITY_KEY, PART_ID),
				FOREIGN KEY (REQUEST_ID) REFERENCES TP_APPROVAL_REQUEST(REQUEST_ID) ON DELETE CASCADE
			);
			INSERT INTO TP_APPROVAL_LOCK_NEW (ENTITY_TYPE, ENTITY_KEY, PART_ID, REQUEST_ID, LOCKED_BY, LOCKED_AT)
			SELECT ENTITY_TYPE, ENTITY_KEY, CASE WHEN ENTITY_TYPE = 'module' THEN 'N2_LOGIC::__BASE__' ELSE '' END, REQUEST_ID, LOCKED_BY, LOCKED_AT
			FROM TP_APPROVAL_LOCK;
			DROP TABLE TP_APPROVAL_LOCK;
			ALTER TABLE TP_APPROVAL_LOCK_NEW RENAME TO TP_APPROVAL_LOCK;
			CREATE INDEX IF NOT EXISTS IDX_TP_LOCK_REQ ON TP_APPROVAL_LOCK (REQUEST_ID);
		`)
	}
	return nil
}

func (s *TestplanDB) ClearApprovalsAndLocks() error {
	s.mu.Lock()
	defer s.mu.Unlock()
	_, err := s.db.Exec(`DELETE FROM TP_APPROVAL_LOCK; DELETE FROM TP_APPROVAL_CHANGE; DELETE FROM TP_APPROVAL_STEP; DELETE FROM TP_APPROVAL_REQUEST;`)
	return err
}

// =============================================================================
// Key & Diff Helpers (including Module-Level DUT Order Diff!)
// =============================================================================

func dutLocalKey(d TpDut) string {
	grp := strings.TrimSpace(d.Group)
	if grp == "" {
		grp = "DEFAULT"
	}
	sub := strings.TrimSpace(d.Subtype)
	if sub == "" {
		sub = "DEFAULT"
	}
	return fmt.Sprintf("%s (%s · %s/%s)", strings.TrimSpace(d.Dut), grp, strings.TrimSpace(d.Type), sub)
}

func splitComma(raw string) []string {
	parts := strings.FieldsFunc(raw, func(r rune) bool {
		return r == ',' || r == ';' || r == '\n' || r == '\r'
	})
	out := make([]string, 0, len(parts))
	for _, p := range parts {
		if t := strings.TrimSpace(p); t != "" {
			out = append(out, t)
		}
	}
	return out
}

func normalizePinsSlice(pins []string) string {
	end := len(pins)
	for end > 0 && strings.TrimSpace(pins[end-1]) == "" {
		end--
	}
	return strings.Join(pins[:end], ", ")
}

func formatSpecMap(m map[string]string) string {
	if len(m) == 0 {
		return ""
	}
	keys := make([]string, 0, len(m))
	for k := range m {
		keys = append(keys, k)
	}
	sort.Strings(keys)
	parts := make([]string, 0, len(keys))
	for _, k := range keys {
		if strings.TrimSpace(m[k]) != "" {
			parts = append(parts, fmt.Sprintf("%s=%s", k, m[k]))
		}
	}
	return strings.Join(parts, ", ")
}

func diffEntityPair(entityType, entityKey, op string, beforeRaw, afterRaw []byte) []DiffEntry {
	entries := []DiffEntry{}
	addDiff := func(field, b, a string) {
		if strings.TrimSpace(b) != strings.TrimSpace(a) {
			entries = append(entries, DiffEntry{
				Section:   entityType,
				Action:    "modify",
				Key:       entityKey,
				Field:     field,
				BeforeVal: b,
				AfterVal:  a,
			})
		}
	}

	switch entityType {
	case "type":
		var b, a TpType
		if len(beforeRaw) > 0 {
			_ = json.Unmarshal(beforeRaw, &b)
		}
		if len(afterRaw) > 0 {
			_ = json.Unmarshal(afterRaw, &a)
		}
		if op == "ADD" {
			return []DiffEntry{{Section: "type", Action: "add", Key: entityKey, Field: "신규 Type", AfterVal: fmt.Sprintf("pins=[%s], cats=[%s]", a.PinOrder, a.Categories)}}
		}
		if op == "DELETE" {
			return []DiffEntry{{Section: "type", Action: "delete", Key: entityKey, Field: "Type 삭제", BeforeVal: fmt.Sprintf("pins=[%s], cats=[%s]", b.PinOrder, b.Categories)}}
		}
		addDiff("subtypes", b.Subtypes, a.Subtypes)
		addDiff("pin_order", b.PinOrder, a.PinOrder)
		addDiff("optional_pins", b.OptionalPins, a.OptionalPins)
		addDiff("categories", b.Categories, a.Categories)
		addDiff("polarity", b.Polarity, a.Polarity)
		addDiff("specs", b.Specs, a.Specs)
		addDiff("memo", b.Memo, a.Memo)

	case "category":
		var b, a TpItem
		if len(beforeRaw) > 0 {
			_ = json.Unmarshal(beforeRaw, &b)
		}
		if len(afterRaw) > 0 {
			_ = json.Unmarshal(afterRaw, &a)
		}
		if op == "ADD" {
			return []DiffEntry{{Section: "category", Action: "add", Key: entityKey, Field: "신규 Category", AfterVal: fmt.Sprintf("alg=%s, req=[%s]", a.Algorithm, a.RequiredSpecs)}}
		}
		if op == "DELETE" {
			return []DiffEntry{{Section: "category", Action: "delete", Key: entityKey, Field: "Category 삭제", BeforeVal: fmt.Sprintf("alg=%s", b.Algorithm)}}
		}
		addDiff("algorithm", b.Algorithm, a.Algorithm)
		addDiff("use_pins", b.UsePins, a.UsePins)
		addDiff("required_specs", b.RequiredSpecs, a.RequiredSpecs)
		addDiff("optional_specs", b.OptionalSpecs, a.OptionalSpecs)
		addDiff("params", b.Params, a.Params)
		addDiff("pin_map", b.PinMap, a.PinMap)
		addDiff("output_map", b.OutputMap, a.OutputMap)
		addDiff("memo", b.Memo, a.Memo)

	case "algorithm":
		var b, a TpAlg
		if len(beforeRaw) > 0 {
			_ = json.Unmarshal(beforeRaw, &b)
		}
		if len(afterRaw) > 0 {
			_ = json.Unmarshal(afterRaw, &a)
		}
		if op == "ADD" {
			return []DiffEntry{{Section: "algorithm", Action: "add", Key: entityKey, Field: "신규 Algorithm", AfterVal: a.Algorithm}}
		}
		if op == "DELETE" {
			return []DiffEntry{{Section: "algorithm", Action: "delete", Key: entityKey, Field: "Algorithm 삭제", BeforeVal: b.Algorithm}}
		}
		addDiff("pins", b.Pins, a.Pins)
		addDiff("params", b.Params, a.Params)
		addDiff("outputs", b.Outputs, a.Outputs)
		addDiff("memo", b.Memo, a.Memo)

	case "module":
		var beforeDuts, afterDuts []TpDut
		if len(beforeRaw) > 0 {
			_ = json.Unmarshal(beforeRaw, &beforeDuts)
		}
		if len(afterRaw) > 0 {
			_ = json.Unmarshal(afterRaw, &afterDuts)
		}
		if op == "ADD" {
			names := make([]string, 0, len(afterDuts))
			for i, d := range afterDuts {
				names = append(names, fmt.Sprintf("%d. %s [%s]", i+1, dutLocalKey(d), d.Type))
			}
			return []DiffEntry{{Section: "module", Action: "add", Key: entityKey, Field: fmt.Sprintf("신규 모듈 (%d DUT)", len(afterDuts)), AfterVal: strings.Join(names, "\n")}}
		}
		if op == "DELETE" {
			names := make([]string, 0, len(beforeDuts))
			for i, d := range beforeDuts {
				names = append(names, fmt.Sprintf("%d. %s [%s]", i+1, dutLocalKey(d), d.Type))
			}
			return []DiffEntry{{Section: "module", Action: "delete", Key: entityKey, Field: fmt.Sprintf("모듈 삭제 (%d DUT)", len(beforeDuts)), BeforeVal: strings.Join(names, "\n")}}
		}

		// 1) Check DUT order inside module
		bOrder := make([]string, 0, len(beforeDuts))
		for _, d := range beforeDuts {
			bOrder = append(bOrder, dutLocalKey(d))
		}
		aOrder := make([]string, 0, len(afterDuts))
		for _, d := range afterDuts {
			aOrder = append(aOrder, dutLocalKey(d))
		}
		if strings.Join(bOrder, ",") != strings.Join(aOrder, ",") {
			entries = append(entries, DiffEntry{
				Section:   "module",
				Action:    "modify",
				Key:       entityKey,
				Field:     "DUT 순서",
				BeforeVal: strings.Join(bOrder, ", "),
				AfterVal:  strings.Join(aOrder, ", "),
			})
		}

		// 2) Check per-DUT additions / deletions / field edits inside module
		bMap := make(map[string]TpDut, len(beforeDuts))
		for _, d := range beforeDuts {
			bMap[dutLocalKey(d)] = d
		}
		aMap := make(map[string]TpDut, len(afterDuts))
		for _, d := range afterDuts {
			aMap[dutLocalKey(d)] = d
		}

		for _, a := range afterDuts {
			dk := dutLocalKey(a)
			b, ok := bMap[dk]
			if !ok {
				entries = append(entries, DiffEntry{
					Section:  "module",
					Action:   "add",
					Key:      entityKey,
					Field:    fmt.Sprintf("DUT 추가 · %s", dk),
					AfterVal: fmt.Sprintf("type=%s, items=[%s]", a.Type, a.Items),
				})
				continue
			}
			addDiff(fmt.Sprintf("%s · type", dk), b.Type, a.Type)
			addDiff(fmt.Sprintf("%s · subtype", dk), b.Subtype, a.Subtype)
			addDiff(fmt.Sprintf("%s · pins", dk), normalizePinsSlice(b.Pins), normalizePinsSlice(a.Pins))
			addDiff(fmt.Sprintf("%s · categories", dk), b.Items, a.Items)
			addDiff(fmt.Sprintf("%s · specs", dk), formatSpecMap(b.SpecValues), formatSpecMap(a.SpecValues))
		}
		for _, b := range beforeDuts {
			dk := dutLocalKey(b)
			if _, ok := aMap[dk]; !ok {
				entries = append(entries, DiffEntry{
					Section:   "module",
					Action:    "delete",
					Key:       entityKey,
					Field:     fmt.Sprintf("DUT 삭제 · %s", dk),
					BeforeVal: fmt.Sprintf("type=%s, items=[%s]", b.Type, b.Items),
				})
			}
		}
	}

	return entries
}

func summarizeDiffEntries(entries []DiffEntry) DiffSummary {
	sum := DiffSummary{Entries: entries}
	hasMaster, hasMod := false, false
	for _, e := range entries {
		switch e.Action {
		case "add":
			sum.Added++
		case "modify":
			sum.Modified++
		case "delete":
			sum.Deleted++
		}
		if e.Section == "module" {
			hasMod = true
		} else {
			hasMaster = true
		}
	}
	sum.Total = len(entries)
	switch {
	case hasMaster && hasMod:
		sum.Scope = "BOTH"
	case hasMaster:
		sum.Scope = "MASTER"
	case hasMod:
		sum.Scope = "DUT_SPEC"
	default:
		sum.Scope = "NONE"
	}
	return sum
}

// =============================================================================
// Internal State Reader (inside transaction)
// =============================================================================

func (s *TestplanDB) loadPublishedMapsTx(tx *sql.Tx, revID int64) (
	map[string]TpType,
	map[string]TpItem,
	map[string]TpAlg,
	map[string][]TpDut,
	map[string]int,
	error,
) {
	algs := make(map[string]TpAlg)
	rows, err := tx.Query(`SELECT ALGORITHM_ID, PINS_DEF, PARAMS_DEF, OUTPUTS_DEF, MEMO, COALESCE(REV_NO,1) FROM TP_ALGORITHM`)
	if err != nil {
		return nil, nil, nil, nil, nil, err
	}
	for rows.Next() {
		var a TpAlg
		if err := rows.Scan(&a.Algorithm, &a.Pins, &a.Params, &a.Outputs, &a.Memo, &a.RevNo); err == nil {
			algs[a.Algorithm] = a
		}
	}
	_ = rows.Close()

	reqPins := make(map[string][]string)
	optPins := make(map[string][]string)
	rows, err = tx.Query(`SELECT TYPE_CODE, PIN_NAME, IS_REQUIRED FROM TP_TYPE_PIN ORDER BY TYPE_CODE, SORT_ORDER`)
	if err != nil {
		return nil, nil, nil, nil, nil, err
	}
	for rows.Next() {
		var tc, pn string
		var rq int
		if err := rows.Scan(&tc, &pn, &rq); err == nil {
			if rq == 1 {
				reqPins[tc] = append(reqPins[tc], pn)
			} else {
				optPins[tc] = append(optPins[tc], pn)
			}
		}
	}
	_ = rows.Close()

	catsByType := make(map[string][]string)
	rows, err = tx.Query(`SELECT TYPE_CODE, CATEGORY_CODE FROM TP_TYPE_CATEGORY ORDER BY TYPE_CODE, SORT_ORDER`)
	if err != nil {
		return nil, nil, nil, nil, nil, err
	}
	for rows.Next() {
		var tc, cc string
		if err := rows.Scan(&tc, &cc); err == nil {
			catsByType[tc] = append(catsByType[tc], cc)
		}
	}
	_ = rows.Close()

	types := make(map[string]TpType)
	rows, err = tx.Query(`SELECT TYPE_CODE, SUBTYPES, POLARITY_RULE, SPECS_CSV, MEMO, COALESCE(REV_NO,1) FROM TP_TYPE`)
	if err != nil {
		return nil, nil, nil, nil, nil, err
	}
	for rows.Next() {
		var t TpType
		if err := rows.Scan(&t.Type, &t.Subtypes, &t.Polarity, &t.Specs, &t.Memo, &t.RevNo); err == nil {
			t.PinOrder = strings.Join(reqPins[t.Type], ",")
			t.OptionalPins = strings.Join(optPins[t.Type], ",")
			t.Categories = strings.Join(catsByType[t.Type], ",")
			types[t.Type] = t
		}
	}
	_ = rows.Close()

	items := make(map[string]TpItem)
	rows, err = tx.Query(`SELECT CATEGORY_CODE, USE_PINS, REQUIRED_SPECS, OPTIONAL_SPECS, COALESCE(ALGORITHM_ID,''), PARAMS_EXPR, PIN_MAP, OUTPUT_MAP, MEMO, SIGNED_PARAMS_JSON, COALESCE(REV_NO,1) FROM TP_CATEGORY`)
	if err != nil {
		return nil, nil, nil, nil, nil, err
	}
	for rows.Next() {
		var it TpItem
		var sgRaw string
		if err := rows.Scan(&it.Item, &it.UsePins, &it.RequiredSpecs, &it.OptionalSpecs, &it.Algorithm, &it.Params, &it.PinMap, &it.OutputMap, &it.Memo, &sgRaw, &it.RevNo); err == nil {
			_ = json.Unmarshal([]byte(sgRaw), &it.SignedParams)
			if it.SignedParams == nil {
				it.SignedParams = []string{}
			}
			items[it.Item] = it
		}
	}
	_ = rows.Close()

	modules := make(map[string][]TpDut)
	moduleRevs := make(map[string]int)
	rows, err = tx.Query(`SELECT DUT_ID, MODULE_NAME, DUT_NAME, GRP_NAME, TYPE_CODE, SUBTYPE, PINS_JSON, SPECS_JSON, SELECTED_CATS_JSON, COALESCE(REV_NO,1) FROM TP_DUT WHERE REV_ID = ? ORDER BY MODULE_NAME, SORT_ORDER, ROWID`, revID)
	if err != nil {
		return nil, nil, nil, nil, nil, err
	}
	for rows.Next() {
		var d TpDut
		var pinsRaw, specsRaw, catsRaw string
		if err := rows.Scan(&d.ID, &d.Module, &d.Dut, &d.Group, &d.Type, &d.Subtype, &pinsRaw, &specsRaw, &catsRaw, &d.RevNo); err == nil {
			pmap := make(map[string]string)
			_ = json.Unmarshal([]byte(pinsRaw), &pmap)
			slots := append(append([]string{}, reqPins[d.Type]...), optPins[d.Type]...)
			d.Pins = make([]string, len(slots))
			for si, sn := range slots {
				d.Pins[si] = pmap[sn]
			}
			var selCats []string
			_ = json.Unmarshal([]byte(catsRaw), &selCats)
			d.Items = strings.Join(selCats, ",")
			d.SpecValues = make(map[string]string)
			_ = json.Unmarshal([]byte(specsRaw), &d.SpecValues)
			mod := strings.TrimSpace(d.Module)
			modules[mod] = append(modules[mod], d)
			if d.RevNo > moduleRevs[mod] {
				moduleRevs[mod] = d.RevNo
			}
		}
	}
	_ = rows.Close()

	return types, items, algs, modules, moduleRevs, nil
}

// =============================================================================
// Active Locks Query
// =============================================================================

func (s *TestplanDB) ListActiveLocks() ([]ApprovalLock, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()

	rows, err := s.db.Query(`
		SELECT l.ENTITY_TYPE, l.ENTITY_KEY, COALESCE(l.PART_ID, ''), l.REQUEST_ID, l.LOCKED_BY, l.LOCKED_AT, COALESCE(r.TITLE, '')
		FROM TP_APPROVAL_LOCK l
		LEFT JOIN TP_APPROVAL_REQUEST r ON r.REQUEST_ID = l.REQUEST_ID
		ORDER BY l.LOCKED_AT DESC
	`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	out := []ApprovalLock{}
	for rows.Next() {
		var lk ApprovalLock
		if err := rows.Scan(&lk.EntityType, &lk.EntityKey, &lk.PartID, &lk.RequestID, &lk.LockedBy, &lk.LockedAt, &lk.Title); err == nil {
			out = append(out, lk)
		}
	}
	return out, nil
}

// =============================================================================
// Create Approval Request (3-Layer Interlocks: Lock, Version, Referential)
// =============================================================================

func (s *TestplanDB) CreateApprovalRequest(p CreateApprovalPayload) (*ApprovalRequest, error) {
	title := strings.TrimSpace(p.Title)
	if title == "" {
		return nil, errors.New("결재 제목을 입력하세요")
	}
	requester := strings.TrimSpace(p.Requester)
	if requester == "" {
		requester = "작성자"
	}
	if len(p.Steps) == 0 {
		return nil, errors.New("최소 1명 이상의 결재자를 지정하세요")
	}
	for i, st := range p.Steps {
		if strings.TrimSpace(st.ApproverName) == "" {
			return nil, fmt.Errorf("%d단계 결재자 이름을 입력하세요", i+1)
		}
	}
	if len(p.Changes) == 0 {
		return nil, errors.New("결재 상신할 변경 항목을 1개 이상 선택하세요")
	}

	s.mu.Lock()
	defer s.mu.Unlock()

	tx, err := s.db.Begin()
	if err != nil {
		return nil, err
	}
	defer func() { _ = tx.Rollback() }()

	resolvedPartID, _, revID, err := s.resolvePartRevIDTx(tx, p.PartID)
	if err != nil {
		return nil, err
	}

	pubTypes, pubItems, pubAlgs, pubModules, pubModRevs, err := s.loadPublishedMapsTx(tx, revID)
	if err != nil {
		return nil, err
	}

	effTypes := make(map[string]TpType, len(pubTypes))
	for k, v := range pubTypes {
		effTypes[k] = v
	}
	effItems := make(map[string]TpItem, len(pubItems))
	for k, v := range pubItems {
		effItems[k] = v
	}
	effAlgs := make(map[string]TpAlg, len(pubAlgs))
	for k, v := range pubAlgs {
		effAlgs[k] = v
	}
	effModules := make(map[string][]TpDut, len(pubModules))
	for k, v := range pubModules {
		cp := make([]TpDut, len(v))
		copy(cp, v)
		effModules[k] = cp
	}

	seen := make(map[string]bool)
	type resolvedChange struct {
		entityType string
		entityKey  string
		op         string
		baseRev    int
		beforeJSON string
		afterJSON  string
	}
	resolved := make([]resolvedChange, 0, len(p.Changes))
	allDiffEntries := []DiffEntry{}

	for _, ch := range p.Changes {
		et := strings.TrimSpace(strings.ToLower(ch.EntityType))
		ek := strings.TrimSpace(ch.EntityKey)
		op := strings.TrimSpace(strings.ToUpper(ch.Op))
		if et != "type" && et != "category" && et != "algorithm" && et != "module" {
			return nil, fmt.Errorf("지원하지 않는 entity_type: %s", ch.EntityType)
		}
		if ek == "" {
			return nil, errors.New("entity_key는 비어 있을 수 없습니다")
		}
		if op != "ADD" && op != "MODIFY" && op != "DELETE" {
			return nil, fmt.Errorf("지원하지 않는 op: %s", ch.Op)
		}
		dedupKey := et + "::" + ek
		if seen[dedupKey] {
			return nil, &ConflictError{
				Code:       "DUPLICATE_CHANGE",
				Message:    fmt.Sprintf("동일 요소(%s: %s)가 요청 내에 중복 포함되었습니다", et, ek),
				EntityType: et,
				EntityKey:  ek,
			}
		}
		seen[dedupKey] = true

		// Interlock #1: Active Lock Check (Row/Module Level, scoped by PART_ID for module)
		lockPartID := ""
		if et == "module" {
			lockPartID = resolvedPartID
		}
		var lockReqID int64
		var lockedBy string
		lockErr := tx.QueryRow(
			`SELECT REQUEST_ID, LOCKED_BY FROM TP_APPROVAL_LOCK WHERE ENTITY_TYPE = ? AND ENTITY_KEY = ? AND PART_ID = ?`,
			et, ek, lockPartID,
		).Scan(&lockReqID, &lockedBy)
		if lockErr == nil {
			return nil, &ConflictError{
				Code:       "ENTITY_LOCKED",
				Message:    fmt.Sprintf("'%s'(%s) 항목은 이미 결재중(#%d · %s)이어서 상신할 수 없습니다", ek, et, lockReqID, lockedBy),
				EntityType: et,
				EntityKey:  ek,
				RequestID:  lockReqID,
				LockedBy:   lockedBy,
			}
		}

		// Interlock #2: Optimistic Version (BASE_REV) + Existence Check
		var beforeBytes []byte
		var exists bool
		var actualRev int

		switch et {
		case "type":
			if cur, ok := pubTypes[ek]; ok {
				exists, actualRev = true, cur.RevNo
				beforeBytes, _ = json.Marshal(cur)
			}
		case "category":
			if cur, ok := pubItems[ek]; ok {
				exists, actualRev = true, cur.RevNo
				beforeBytes, _ = json.Marshal(cur)
			}
		case "algorithm":
			if cur, ok := pubAlgs[ek]; ok {
				exists, actualRev = true, cur.RevNo
				beforeBytes, _ = json.Marshal(cur)
			}
		case "module":
			if cur, ok := pubModules[ek]; ok && len(cur) > 0 {
				exists = true
				actualRev = pubModRevs[ek]
				if actualRev <= 0 {
					actualRev = 1
				}
				beforeBytes, _ = json.Marshal(cur)
			}
		}

		if op == "ADD" {
			if exists {
				return nil, &ConflictError{
					Code:       "ALREADY_EXISTS",
					Message:    fmt.Sprintf("'%s'(%s) 항목은 이미 존재합니다 (v%d)", ek, et, actualRev),
					EntityType: et,
					EntityKey:  ek,
					ActualRev:  actualRev,
				}
			}
		} else {
			if !exists {
				return nil, &ConflictError{
					Code:       "NOT_FOUND",
					Message:    fmt.Sprintf("'%s'(%s) 항목이 현재 운영본에 존재하지 않습니다", ek, et),
					EntityType: et,
					EntityKey:  ek,
				}
			}
			if ch.BaseRev != actualRev {
				return nil, &ConflictError{
					Code:        "VERSION_CONFLICT",
					Message:     fmt.Sprintf("'%s'(%s) 버전 충돌: 작업 기준 v%d != 현재 운영본 v%d (새로고침 후 재작업 필요)", ek, et, ch.BaseRev, actualRev),
					EntityType:  et,
					EntityKey:   ek,
					ExpectedRev: ch.BaseRev,
					ActualRev:   actualRev,
				}
			}
		}

		var afterBytes []byte
		if op != "DELETE" {
			if len(ch.After) == 0 {
				return nil, fmt.Errorf("'%s'(%s) 변경 후 데이터(after)가 비어 있습니다", ek, et)
			}
			afterBytes = ch.After
		}

		switch et {
		case "type":
			if op == "DELETE" {
				delete(effTypes, ek)
			} else {
				var v TpType
				if err := json.Unmarshal(afterBytes, &v); err != nil {
					return nil, fmt.Errorf("type JSON 오류: %w", err)
				}
				v.Type = ek
				effTypes[ek] = v
			}
		case "category":
			if op == "DELETE" {
				delete(effItems, ek)
			} else {
				var v TpItem
				if err := json.Unmarshal(afterBytes, &v); err != nil {
					return nil, fmt.Errorf("category JSON 오류: %w", err)
				}
				v.Item = ek
				effItems[ek] = v
			}
		case "algorithm":
			if op == "DELETE" {
				delete(effAlgs, ek)
			} else {
				var v TpAlg
				if err := json.Unmarshal(afterBytes, &v); err != nil {
					return nil, fmt.Errorf("algorithm JSON 오류: %w", err)
				}
				v.Algorithm = ek
				effAlgs[ek] = v
			}
		case "module":
			if op == "DELETE" {
				delete(effModules, ek)
			} else {
				var duts []TpDut
				if err := json.Unmarshal(afterBytes, &duts); err != nil {
					return nil, fmt.Errorf("module DUT 배열 JSON 오류: %w", err)
				}
				if len(duts) == 0 {
					return nil, fmt.Errorf("모듈 '%s'에는 최소 1개 이상의 DUT가 필요합니다", ek)
				}
				for i := range duts {
					duts[i].Module = ek
				}
				effModules[ek] = duts
			}
		}

		diffEntries := diffEntityPair(et, ek, op, beforeBytes, afterBytes)
		if len(diffEntries) == 0 && op == "MODIFY" {
			return nil, fmt.Errorf("'%s'(%s) 항목에 실제 변경 사항이 없습니다", ek, et)
		}
		allDiffEntries = append(allDiffEntries, diffEntries...)

		resolved = append(resolved, resolvedChange{
			entityType: et,
			entityKey:  ek,
			op:         op,
			baseRev:    actualRev,
			beforeJSON: string(beforeBytes),
			afterJSON:  string(afterBytes),
		})
	}

	// Interlock #3: Referential Integrity Verification on projected post-ChangeSet state
	for _, rc := range resolved {
		switch {
		case rc.entityType == "algorithm" && rc.op == "DELETE":
			for _, it := range effItems {
				if strings.TrimSpace(it.Algorithm) == rc.entityKey {
					return nil, &ConflictError{
						Code:       "REFERENCED_ENTITY",
						Message:    fmt.Sprintf("Algorithm '%s'는 Category '%s'에서 사용 중이므로 삭제할 수 없습니다", rc.entityKey, it.Item),
						EntityType: "algorithm",
						EntityKey:  rc.entityKey,
					}
				}
			}
		case rc.entityType == "category" && rc.op == "DELETE":
			for _, t := range effTypes {
				for _, c := range splitComma(t.Categories) {
					if c == rc.entityKey {
						return nil, &ConflictError{
							Code:       "REFERENCED_ENTITY",
							Message:    fmt.Sprintf("Category '%s'는 Type '%s'에 연결되어 있어 삭제할 수 없습니다", rc.entityKey, t.Type),
							EntityType: "category",
							EntityKey:  rc.entityKey,
						}
					}
				}
			}
			for modName, duts := range effModules {
				for _, d := range duts {
					for _, c := range splitComma(d.Items) {
						if c == rc.entityKey {
							return nil, &ConflictError{
								Code:       "REFERENCED_ENTITY",
								Message:    fmt.Sprintf("Category '%s'는 모듈 '%s'(%s)에서 사용 중이므로 삭제할 수 없습니다", rc.entityKey, modName, d.Dut),
								EntityType: "category",
								EntityKey:  rc.entityKey,
							}
						}
					}
				}
			}
		case rc.entityType == "type" && rc.op == "DELETE":
			for modName, duts := range effModules {
				for _, d := range duts {
					if d.Type == rc.entityKey {
						return nil, &ConflictError{
							Code:       "REFERENCED_ENTITY",
							Message:    fmt.Sprintf("Type '%s'는 모듈 '%s'(%s)에서 사용 중이므로 삭제할 수 없습니다", rc.entityKey, modName, d.Dut),
							EntityType: "type",
							EntityKey:  rc.entityKey,
						}
					}
				}
			}
		case rc.entityType == "type" && rc.op != "DELETE":
			tp := effTypes[rc.entityKey]
			for _, c := range splitComma(tp.Categories) {
				if _, ok := effItems[c]; !ok {
					return nil, &ConflictError{
						Code:       "MISSING_DEPENDENCY",
						Message:    fmt.Sprintf("Type '%s'가 참조하는 Category '%s'가 운영본 또는 현재 결재에 없습니다 (Category 기준정보에 먼저 등록하거나 함께 결재 상신하세요)", rc.entityKey, c),
						EntityType: "type",
						EntityKey:  rc.entityKey,
					}
				}
			}
		case rc.entityType == "category" && rc.op != "DELETE":
			it := effItems[rc.entityKey]
			if strings.TrimSpace(it.Algorithm) != "" {
				if _, ok := effAlgs[strings.TrimSpace(it.Algorithm)]; !ok {
					return nil, &ConflictError{
						Code:       "MISSING_DEPENDENCY",
						Message:    fmt.Sprintf("Category '%s'가 참조하는 Algorithm '%s'가 운영본 또는 현재 결재에 없습니다", rc.entityKey, it.Algorithm),
						EntityType: "category",
						EntityKey:  rc.entityKey,
					}
				}
			}
		case rc.entityType == "module" && rc.op != "DELETE":
			for _, d := range effModules[rc.entityKey] {
				if _, ok := effTypes[d.Type]; !ok {
					return nil, &ConflictError{
						Code:       "MISSING_DEPENDENCY",
						Message:    fmt.Sprintf("모듈 '%s'(%s)의 Type '%s'가 운영본 또는 현재 결재에 없습니다", rc.entityKey, d.Dut, d.Type),
						EntityType: "module",
						EntityKey:  rc.entityKey,
					}
				}
				for _, c := range splitComma(d.Items) {
					if _, ok := effItems[c]; !ok {
						return nil, &ConflictError{
							Code:       "MISSING_DEPENDENCY",
							Message:    fmt.Sprintf("모듈 '%s'(%s)의 Category '%s'가 운영본 또는 현재 결재에 없습니다 (함께 결재 상신 필요)", rc.entityKey, d.Dut, c),
							EntityType: "module",
							EntityKey:  rc.entityKey,
						}
					}
				}
			}
		}
	}

	diff := summarizeDiffEntries(allDiffEntries)
	diffBytes, _ := json.Marshal(diff)
	ts := nowISO()

	res, err := tx.Exec(
		`INSERT INTO TP_APPROVAL_REQUEST (TITLE, REASON, REQUESTER, PART_ID, SCOPE, STATUS, CURRENT_STEP, TOTAL_STEPS, DIFF_JSON, CREATED_AT, DECIDED_AT)
		 VALUES (?, ?, ?, ?, ?, 'PENDING', 1, ?, ?, ?, '')`,
		title, strings.TrimSpace(p.Reason), requester, resolvedPartID, diff.Scope, len(p.Steps), string(diffBytes), ts,
	)
	if err != nil {
		return nil, err
	}
	reqID, _ := res.LastInsertId()

	stepsOut := make([]ApprovalStep, 0, len(p.Steps))
	for i, st := range p.Steps {
		role := strings.TrimSpace(st.RoleLabel)
		if role == "" {
			role = "결재"
		}
		status := "WAITING"
		if i == 0 {
			status = "PENDING"
		}
		sres, err := tx.Exec(
			`INSERT INTO TP_APPROVAL_STEP (REQUEST_ID, STEP_ORDER, ROLE_LABEL, APPROVER_NAME, STATUS, COMMENT, DECIDED_AT)
			 VALUES (?, ?, ?, ?, ?, '', '')`,
			reqID, i+1, role, strings.TrimSpace(st.ApproverName), status,
		)
		if err != nil {
			return nil, err
		}
		sid, _ := sres.LastInsertId()
		stepsOut = append(stepsOut, ApprovalStep{
			StepID:       sid,
			RequestID:    reqID,
			StepOrder:    i + 1,
			RoleLabel:    role,
			ApproverName: strings.TrimSpace(st.ApproverName),
			Status:       status,
		})
	}

	changesOut := make([]ApprovalChange, 0, len(resolved))
	for _, rc := range resolved {
		cres, err := tx.Exec(
			`INSERT INTO TP_APPROVAL_CHANGE (REQUEST_ID, ENTITY_TYPE, ENTITY_KEY, OP_TYPE, BASE_REV, NEW_REV, BEFORE_JSON, AFTER_JSON)
			 VALUES (?, ?, ?, ?, ?, 0, ?, ?)`,
			reqID, rc.entityType, rc.entityKey, rc.op, rc.baseRev, rc.beforeJSON, rc.afterJSON,
		)
		if err != nil {
			return nil, err
		}
		cid, _ := cres.LastInsertId()
		changesOut = append(changesOut, ApprovalChange{
			ChangeID:   cid,
			RequestID:  reqID,
			EntityType: rc.entityType,
			EntityKey:  rc.entityKey,
			Op:         rc.op,
			BaseRev:    rc.baseRev,
			BeforeJSON: rc.beforeJSON,
			AfterJSON:  rc.afterJSON,
		})

		lockPartID := ""
		if rc.entityType == "module" {
			lockPartID = resolvedPartID
		}
		if _, err := tx.Exec(
			`INSERT INTO TP_APPROVAL_LOCK (ENTITY_TYPE, ENTITY_KEY, PART_ID, REQUEST_ID, LOCKED_BY, LOCKED_AT)
			 VALUES (?, ?, ?, ?, ?, ?)`,
			rc.entityType, rc.entityKey, lockPartID, reqID, requester, ts,
		); err != nil {
			return nil, &ConflictError{
				Code:       "ENTITY_LOCKED",
				Message:    fmt.Sprintf("'%s'(%s) 항목에 동시 결재 잠금이 충돌했습니다", rc.entityKey, rc.entityType),
				EntityType: rc.entityType,
				EntityKey:  rc.entityKey,
			}
		}
	}

	if err := tx.Commit(); err != nil {
		return nil, err
	}

	return &ApprovalRequest{
		RequestID:   reqID,
		Title:       title,
		Reason:      strings.TrimSpace(p.Reason),
		Requester:   requester,
		PartID:      resolvedPartID,
		Scope:       diff.Scope,
		Status:      "PENDING",
		CurrentStep: 1,
		TotalSteps:  len(p.Steps),
		Diff:        diff,
		Steps:       stepsOut,
		Changes:     changesOut,
		CreatedAt:   ts,
	}, nil
}

// =============================================================================
// List Approval Requests
// =============================================================================

func (s *TestplanDB) ListApprovalRequests() ([]ApprovalRequest, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()

	rows, err := s.db.Query(`
		SELECT REQUEST_ID, TITLE, REASON, REQUESTER, COALESCE(PART_ID, ''), SCOPE, STATUS, CURRENT_STEP, TOTAL_STEPS, DIFF_JSON, CREATED_AT, DECIDED_AT
		FROM TP_APPROVAL_REQUEST
		ORDER BY REQUEST_ID DESC
	`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	reqs := []ApprovalRequest{}
	for rows.Next() {
		var r ApprovalRequest
		var diffRaw string
		if err := rows.Scan(&r.RequestID, &r.Title, &r.Reason, &r.Requester, &r.PartID, &r.Scope, &r.Status, &r.CurrentStep, &r.TotalSteps, &diffRaw, &r.CreatedAt, &r.DecidedAt); err == nil {
			_ = json.Unmarshal([]byte(diffRaw), &r.Diff)
			if r.Diff.Entries == nil {
				r.Diff.Entries = []DiffEntry{}
			}
			r.Steps = []ApprovalStep{}
			r.Changes = []ApprovalChange{}
			reqs = append(reqs, r)
		}
	}
	_ = rows.Close()

	for i := range reqs {
		srows, err := s.db.Query(`
			SELECT STEP_ID, REQUEST_ID, STEP_ORDER, ROLE_LABEL, APPROVER_NAME, STATUS, COMMENT, DECIDED_AT
			FROM TP_APPROVAL_STEP
			WHERE REQUEST_ID = ?
			ORDER BY STEP_ORDER ASC
		`, reqs[i].RequestID)
		if err == nil {
			for srows.Next() {
				var st ApprovalStep
				if err := srows.Scan(&st.StepID, &st.RequestID, &st.StepOrder, &st.RoleLabel, &st.ApproverName, &st.Status, &st.Comment, &st.DecidedAt); err == nil {
					reqs[i].Steps = append(reqs[i].Steps, st)
				}
			}
			_ = srows.Close()
		}

		crows, err := s.db.Query(`
			SELECT CHANGE_ID, REQUEST_ID, ENTITY_TYPE, ENTITY_KEY, OP_TYPE, BASE_REV, NEW_REV, BEFORE_JSON, AFTER_JSON
			FROM TP_APPROVAL_CHANGE
			WHERE REQUEST_ID = ?
			ORDER BY CHANGE_ID ASC
		`, reqs[i].RequestID)
		if err == nil {
			for crows.Next() {
				var ch ApprovalChange
				if err := crows.Scan(&ch.ChangeID, &ch.RequestID, &ch.EntityType, &ch.EntityKey, &ch.Op, &ch.BaseRev, &ch.NewRev, &ch.BeforeJSON, &ch.AfterJSON); err == nil {
					reqs[i].Changes = append(reqs[i].Changes, ch)
				}
			}
			_ = crows.Close()
		}
	}

	return reqs, nil
}

// =============================================================================
// Decide Approval (Advance Step / Final Atomic Module Publish + REV_NO++)
// =============================================================================

func (s *TestplanDB) DecideApproval(reqID int64, p DecideApprovalPayload) (*ApprovalRequest, error) {
	decision := strings.ToUpper(strings.TrimSpace(p.Decision))
	if decision != "APPROVED" && decision != "REJECTED" {
		return nil, errors.New("decision은 APPROVED 또는 REJECTED 여야 합니다")
	}
	comment := strings.TrimSpace(p.Comment)
	if decision == "REJECTED" && comment == "" {
		return nil, errors.New("반려 시 반려 사유를 반드시 입력해야 합니다")
	}

	s.mu.Lock()
	defer s.mu.Unlock()

	tx, err := s.db.Begin()
	if err != nil {
		return nil, err
	}
	defer func() { _ = tx.Rollback() }()

	var status string
	var curStep, totalSteps int
	if err := tx.QueryRow(
		`SELECT STATUS, CURRENT_STEP, TOTAL_STEPS FROM TP_APPROVAL_REQUEST WHERE REQUEST_ID = ?`,
		reqID,
	).Scan(&status, &curStep, &totalSteps); err != nil {
		return nil, fmt.Errorf("결재 요청(#%d)을 찾을 수 없습니다", reqID)
	}
	if status != "PENDING" {
		return nil, fmt.Errorf("이미 처리된 결재 요청입니다 (현재 상태: %s)", status)
	}

	ts := nowISO()
	if _, err := tx.Exec(
		`UPDATE TP_APPROVAL_STEP SET STATUS = ?, COMMENT = ?, DECIDED_AT = ? WHERE REQUEST_ID = ? AND STEP_ORDER = ?`,
		decision, comment, ts, reqID, curStep,
	); err != nil {
		return nil, err
	}

	if decision == "REJECTED" {
		if _, err := tx.Exec(
			`UPDATE TP_APPROVAL_REQUEST SET STATUS = 'REJECTED', DECIDED_AT = ? WHERE REQUEST_ID = ?`,
			ts, reqID,
		); err != nil {
			return nil, err
		}
		if _, err := tx.Exec(`DELETE FROM TP_APPROVAL_LOCK WHERE REQUEST_ID = ?`, reqID); err != nil {
			return nil, err
		}
	} else if curStep < totalSteps {
		nextStep := curStep + 1
		if _, err := tx.Exec(
			`UPDATE TP_APPROVAL_STEP SET STATUS = 'PENDING' WHERE REQUEST_ID = ? AND STEP_ORDER = ?`,
			reqID, nextStep,
		); err != nil {
			return nil, err
		}
		if _, err := tx.Exec(
			`UPDATE TP_APPROVAL_REQUEST SET CURRENT_STEP = ? WHERE REQUEST_ID = ?`,
			nextStep, reqID,
		); err != nil {
			return nil, err
		}
	} else {
		if err := s.applyApprovedChangesTx(tx, reqID, ts); err != nil {
			return nil, err
		}
		if _, err := tx.Exec(
			`UPDATE TP_APPROVAL_REQUEST SET STATUS = 'APPROVED', DECIDED_AT = ? WHERE REQUEST_ID = ?`,
			ts, reqID,
		); err != nil {
			return nil, err
		}
		if _, err := tx.Exec(`DELETE FROM TP_APPROVAL_LOCK WHERE REQUEST_ID = ?`, reqID); err != nil {
			return nil, err
		}
	}

	if err := tx.Commit(); err != nil {
		return nil, err
	}

	// 승인 응답은 해당 요청 1건만 가볍게 조회한다. 예전에는 결재 목록
	// 전체(과거 요청 + 변경 BEFORE/AFTER JSON까지)를 다시 읽어, 모듈
	// 100건짜리 승인에서는 응답 준비만으로 큰 지연이 붙었다.
	return s.getApprovalRequestLight(reqID)
}

// getApprovalRequestLight는 요청 1건의 메타데이터·단계·변경 목록만 읽는다.
// 변경의 BEFORE_JSON/AFTER_JSON 본문은 싣지 않는다 (목록 화면은
// ListApprovalRequests로 따로 조회한다). 호출 쪽이 s.mu를 잡고 있어야 한다.
func (s *TestplanDB) getApprovalRequestLight(reqID int64) (*ApprovalRequest, error) {
	var r ApprovalRequest
	var diffRaw string
	if err := s.db.QueryRow(`
		SELECT REQUEST_ID, TITLE, REASON, REQUESTER, COALESCE(PART_ID, ''), SCOPE, STATUS, CURRENT_STEP, TOTAL_STEPS, DIFF_JSON, CREATED_AT, DECIDED_AT
		FROM TP_APPROVAL_REQUEST
		WHERE REQUEST_ID = ?
	`, reqID).Scan(&r.RequestID, &r.Title, &r.Reason, &r.Requester, &r.PartID, &r.Scope, &r.Status, &r.CurrentStep, &r.TotalSteps, &diffRaw, &r.CreatedAt, &r.DecidedAt); err != nil {
		return nil, errors.New("결재 요청 조회 실패")
	}
	_ = json.Unmarshal([]byte(diffRaw), &r.Diff)
	if r.Diff.Entries == nil {
		r.Diff.Entries = []DiffEntry{}
	}
	r.Steps = []ApprovalStep{}
	r.Changes = []ApprovalChange{}

	srows, err := s.db.Query(`
		SELECT STEP_ID, REQUEST_ID, STEP_ORDER, ROLE_LABEL, APPROVER_NAME, STATUS, COMMENT, DECIDED_AT
		FROM TP_APPROVAL_STEP
		WHERE REQUEST_ID = ?
		ORDER BY STEP_ORDER ASC
	`, reqID)
	if err != nil {
		return nil, err
	}
	for srows.Next() {
		var st ApprovalStep
		if err := srows.Scan(&st.StepID, &st.RequestID, &st.StepOrder, &st.RoleLabel, &st.ApproverName, &st.Status, &st.Comment, &st.DecidedAt); err == nil {
			r.Steps = append(r.Steps, st)
		}
	}
	_ = srows.Close()

	crows, err := s.db.Query(`
		SELECT CHANGE_ID, REQUEST_ID, ENTITY_TYPE, ENTITY_KEY, OP_TYPE, BASE_REV, NEW_REV
		FROM TP_APPROVAL_CHANGE
		WHERE REQUEST_ID = ?
		ORDER BY CHANGE_ID ASC
	`, reqID)
	if err != nil {
		return nil, err
	}
	for crows.Next() {
		var ch ApprovalChange
		if err := crows.Scan(&ch.ChangeID, &ch.RequestID, &ch.EntityType, &ch.EntityKey, &ch.Op, &ch.BaseRev, &ch.NewRev); err == nil {
			r.Changes = append(r.Changes, ch)
		}
	}
	_ = crows.Close()
	return &r, nil
}

func (s *TestplanDB) applyApprovedChangesTx(tx *sql.Tx, reqID int64, ts string) error {
	var reqPartID string
	_ = tx.QueryRow(`SELECT COALESCE(PART_ID, '') FROM TP_APPROVAL_REQUEST WHERE REQUEST_ID = ?`, reqID).Scan(&reqPartID)
	_, _, revID, err := s.resolvePartRevIDTx(tx, reqPartID)
	if err != nil {
		return err
	}

	rows, err := tx.Query(`
		SELECT CHANGE_ID, ENTITY_TYPE, ENTITY_KEY, OP_TYPE, BASE_REV, AFTER_JSON
		FROM TP_APPROVAL_CHANGE
		WHERE REQUEST_ID = ?
		ORDER BY CHANGE_ID ASC
	`, reqID)
	if err != nil {
		return err
	}
	changes := []ApprovalChange{}
	for rows.Next() {
		var c ApprovalChange
		if err := rows.Scan(&c.ChangeID, &c.EntityType, &c.EntityKey, &c.Op, &c.BaseRev, &c.AfterJSON); err == nil {
			changes = append(changes, c)
		}
	}
	_ = rows.Close()

	orderScore := func(c ApprovalChange) int {
		if c.Op == "DELETE" {
			switch c.EntityType {
			case "module":
				return 10
			case "type":
				return 11
			case "category":
				return 12
			case "algorithm":
				return 13
			}
		}
		switch c.EntityType {
		case "algorithm":
			return 1
		case "category":
			return 2
		case "type":
			return 3
		case "module":
			return 4
		}
		return 9
	}
	sort.SliceStable(changes, func(i, j int) bool {
		return orderScore(changes[i]) < orderScore(changes[j])
	})

	// 증분 재빌드 범위: 모듈만 바뀌면 그 모듈 plan item만 다시 만들고,
	// 기준정보가 하나라도 바뀌면 영향이 전체라 전체 재빌드로 간다.
	changedModules := make(map[string]bool)
	masterChanged := false
	// Type 핀 슬롯은 타입별로 한 번만 조회한다 (예전에는 DUT마다 SELECT).
	typePinSlots := make(map[string][]string)
	// DUT INSERT와 NEW_REV 갱신은 준비문을 재사용한다.
	dutStmt, err := tx.Prepare(
		`INSERT INTO TP_DUT (DUT_ID, REV_ID, MODULE_NAME, DUT_NAME, GRP_NAME, TYPE_CODE, SUBTYPE, POLARITY, PINS_JSON, SPECS_JSON, SELECTED_CATS_JSON, SORT_ORDER, REV_NO, CREATED_AT, UPDATED_AT)
		 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
	if err != nil {
		return err
	}
	defer dutStmt.Close()
	newRevStmt, err := tx.Prepare(`UPDATE TP_APPROVAL_CHANGE SET NEW_REV = ? WHERE CHANGE_ID = ?`)
	if err != nil {
		return err
	}
	defer newRevStmt.Close()

	for _, ch := range changes {
		if ch.EntityType == "module" {
			changedModules[ch.EntityKey] = true
		} else {
			masterChanged = true
		}
		newRev := ch.BaseRev + 1
		if ch.Op == "DELETE" {
			newRev = 0
		}

		switch ch.EntityType {
		case "algorithm":
			if ch.Op == "DELETE" {
				if _, err := tx.Exec(`DELETE FROM TP_ALGORITHM WHERE ALGORITHM_ID = ?`, ch.EntityKey); err != nil {
					return err
				}
			} else {
				var a TpAlg
				if err := json.Unmarshal([]byte(ch.AfterJSON), &a); err != nil {
					return err
				}
				sdkName := strings.TrimSpace(strings.Split(ch.EntityKey, "/")[0])
				if sdkName == "" {
					sdkName = ch.EntityKey
				}
				if ch.Op == "ADD" {
					_, err = tx.Exec(
						`INSERT INTO TP_ALGORITHM (ALGORITHM_ID, SDK_NAME, VARIANT, PINS_DEF, PARAMS_DEF, OUTPUTS_DEF, MEMO, REV_NO, CREATED_AT, UPDATED_AT)
						 VALUES (?, ?, '', ?, ?, ?, ?, ?, ?, ?)`,
						ch.EntityKey, sdkName, a.Pins, a.Params, a.Outputs, a.Memo, newRev, ts, ts,
					)
				} else {
					_, err = tx.Exec(
						`UPDATE TP_ALGORITHM SET PINS_DEF=?, PARAMS_DEF=?, OUTPUTS_DEF=?, MEMO=?, REV_NO=?, UPDATED_AT=? WHERE ALGORITHM_ID=?`,
						a.Pins, a.Params, a.Outputs, a.Memo, newRev, ts, ch.EntityKey,
					)
				}
				if err != nil {
					return err
				}
			}

		case "category":
			if ch.Op == "DELETE" {
				if _, err := tx.Exec(`DELETE FROM TP_CATEGORY WHERE CATEGORY_CODE = ?`, ch.EntityKey); err != nil {
					return err
				}
			} else {
				var it TpItem
				if err := json.Unmarshal([]byte(ch.AfterJSON), &it); err != nil {
					return err
				}
				sgBytes, _ := json.Marshal(it.SignedParams)
				var algVal any = nil
				if strings.TrimSpace(it.Algorithm) != "" {
					algVal = strings.TrimSpace(it.Algorithm)
				}
				if ch.Op == "ADD" {
					_, err = tx.Exec(
						`INSERT INTO TP_CATEGORY (CATEGORY_CODE, ALGORITHM_ID, USE_PINS, REQUIRED_SPECS, OPTIONAL_SPECS, PIN_MAP, PARAMS_EXPR, OUTPUT_MAP, SIGNED_PARAMS_JSON, MEMO, REV_NO, CREATED_AT, UPDATED_AT)
						 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
						ch.EntityKey, algVal, it.UsePins, it.RequiredSpecs, it.OptionalSpecs, it.PinMap, it.Params, it.OutputMap, string(sgBytes), it.Memo, newRev, ts, ts,
					)
				} else {
					_, err = tx.Exec(
						`UPDATE TP_CATEGORY SET ALGORITHM_ID=?, USE_PINS=?, REQUIRED_SPECS=?, OPTIONAL_SPECS=?, PIN_MAP=?, PARAMS_EXPR=?, OUTPUT_MAP=?, SIGNED_PARAMS_JSON=?, MEMO=?, REV_NO=?, UPDATED_AT=? WHERE CATEGORY_CODE=?`,
						algVal, it.UsePins, it.RequiredSpecs, it.OptionalSpecs, it.PinMap, it.Params, it.OutputMap, string(sgBytes), it.Memo, newRev, ts, ch.EntityKey,
					)
				}
				if err != nil {
					return err
				}
			}

		case "type":
			if ch.Op == "DELETE" {
				if _, err := tx.Exec(`DELETE FROM TP_TYPE WHERE TYPE_CODE = ?`, ch.EntityKey); err != nil {
					return err
				}
			} else {
				var t TpType
				if err := json.Unmarshal([]byte(ch.AfterJSON), &t); err != nil {
					return err
				}
				if ch.Op == "ADD" {
					_, err = tx.Exec(
						`INSERT INTO TP_TYPE (TYPE_CODE, SUBTYPES, POLARITY_RULE, SPECS_CSV, MEMO, REV_NO, CREATED_AT, UPDATED_AT)
						 VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
						ch.EntityKey, t.Subtypes, t.Polarity, t.Specs, t.Memo, newRev, ts, ts,
					)
				} else {
					_, err = tx.Exec(
						`UPDATE TP_TYPE SET SUBTYPES=?, POLARITY_RULE=?, SPECS_CSV=?, MEMO=?, REV_NO=?, UPDATED_AT=? WHERE TYPE_CODE=?`,
						t.Subtypes, t.Polarity, t.Specs, t.Memo, newRev, ts, ch.EntityKey,
					)
				}
				if err != nil {
					return err
				}
				if _, err := tx.Exec(`DELETE FROM TP_TYPE_PIN WHERE TYPE_CODE = ?`, ch.EntityKey); err != nil {
					return err
				}
				seenPins := map[string]bool{}
				sortIdx := 1
				for _, pn := range splitComma(t.PinOrder) {
					if seenPins[pn] {
						continue
					}
					seenPins[pn] = true
					if _, err := tx.Exec(`INSERT INTO TP_TYPE_PIN (TYPE_CODE, PIN_NAME, SORT_ORDER, IS_REQUIRED) VALUES (?, ?, ?, 1)`, ch.EntityKey, pn, sortIdx); err != nil {
						return err
					}
					sortIdx++
				}
				for _, pn := range splitComma(t.OptionalPins) {
					if seenPins[pn] {
						continue
					}
					seenPins[pn] = true
					if _, err := tx.Exec(`INSERT INTO TP_TYPE_PIN (TYPE_CODE, PIN_NAME, SORT_ORDER, IS_REQUIRED) VALUES (?, ?, ?, 0)`, ch.EntityKey, pn, sortIdx); err != nil {
						return err
					}
					sortIdx++
				}
				if _, err := tx.Exec(`DELETE FROM TP_TYPE_CATEGORY WHERE TYPE_CODE = ?`, ch.EntityKey); err != nil {
					return err
				}
				seenCats := map[string]bool{}
				catOrder := 1
				for _, cc := range splitComma(t.Categories) {
					if seenCats[cc] {
						continue
					}
					seenCats[cc] = true
					if _, err := tx.Exec(`INSERT INTO TP_TYPE_CATEGORY (TYPE_CODE, CATEGORY_CODE, SORT_ORDER) VALUES (?, ?, ?)`, ch.EntityKey, cc, catOrder); err != nil {
						return fmt.Errorf("Type '%s'의 Category '%s' 저장 실패 (존재하지 않는 Category): %w", ch.EntityKey, cc, err)
					}
					catOrder++
				}
			}

		case "module":
			modName := ch.EntityKey
			// Replace entire module atomically to preserve exact DUT SORT_ORDER & module REV_NO
			if _, err := tx.Exec(`DELETE FROM TP_DUT WHERE REV_ID = ? AND MODULE_NAME = ?`, revID, modName); err != nil {
				return err
			}
			if ch.Op != "DELETE" {
				var duts []TpDut
				if err := json.Unmarshal([]byte(ch.AfterJSON), &duts); err != nil {
					return err
				}
				for idx, d := range duts {
					slots, cached := typePinSlots[d.Type]
					if !cached {
						slotRows, err := tx.Query(`SELECT PIN_NAME FROM TP_TYPE_PIN WHERE TYPE_CODE = ? ORDER BY IS_REQUIRED DESC, SORT_ORDER ASC`, d.Type)
						if err != nil {
							return err
						}
						slots = []string{}
						for slotRows.Next() {
							var pn string
							if err := slotRows.Scan(&pn); err == nil {
								slots = append(slots, pn)
							}
						}
						_ = slotRows.Close()
						typePinSlots[d.Type] = slots
					}

					pmap := make(map[string]string)
					for pi, sn := range slots {
						if pi < len(d.Pins) && strings.TrimSpace(d.Pins[pi]) != "" {
							pmap[sn] = strings.TrimSpace(d.Pins[pi])
						}
					}
					pinsJSON, _ := json.Marshal(pmap)
					if d.SpecValues == nil {
						d.SpecValues = map[string]string{}
					}
					specsJSON, _ := json.Marshal(d.SpecValues)
					catsJSON, _ := json.Marshal(splitComma(d.Items))
					pol := strings.TrimSpace(d.SpecValues["polarity"])
					subtype := strings.TrimSpace(d.Subtype)
					if subtype == "" {
						subtype = "DEFAULT"
					}
					grp := strings.TrimSpace(d.Group)
					if grp == "" {
						grp = "DEFAULT"
					}
					dutID := strings.TrimSpace(d.ID)
					if dutID == "" {
						dutID = fmt.Sprintf("dut-%d-%s-%d", reqID, modName, idx+1)
					}

					if _, err := dutStmt.Exec(
						dutID, revID, modName, strings.TrimSpace(d.Dut), grp, d.Type, subtype, pol,
						string(pinsJSON), string(specsJSON), string(catsJSON),
						idx+1, newRev, ts, ts,
					); err != nil {
						return err
					}
				}
			}
		}

		if _, err := newRevStmt.Exec(newRev, ch.ChangeID); err != nil {
			return err
		}
	}

	// 모듈만 바뀐 승인은 변경 모듈만 증분 재빌드하고, 기준정보가 바뀐
	// 승인은 영향 범위가 전체라 전체 재빌드한다. 변경이 없으면 건너뛴다.
	if masterChanged {
		_, err = s.rebuildPlanForRevTx(tx, revID)
		return err
	}
	_, err = s.rebuildPlanForModulesTx(tx, revID, changedModules)
	return err
}

// =============================================================================
// Cancel Approval (Releases Locks Immediately)
// =============================================================================

func (s *TestplanDB) CancelApproval(reqID int64) error {
	s.mu.Lock()
	defer s.mu.Unlock()

	tx, err := s.db.Begin()
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()

	res, err := tx.Exec(
		`UPDATE TP_APPROVAL_REQUEST SET STATUS = 'CANCELED', DECIDED_AT = ? WHERE REQUEST_ID = ? AND STATUS = 'PENDING'`,
		nowISO(), reqID,
	)
	if err != nil {
		return err
	}
	aff, _ := res.RowsAffected()
	if aff == 0 {
		return errors.New("대기 중인 결재 요청만 취소할 수 있습니다")
	}
	if _, err := tx.Exec(`DELETE FROM TP_APPROVAL_LOCK WHERE REQUEST_ID = ?`, reqID); err != nil {
		return err
	}
	return tx.Commit()
}
