package main

import (
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"sort"
	"strings"
)

const DefaultProcessID = "N2_LOGIC"
const BasePartCode = "__BASE__"
const DefaultBasePartID = DefaultProcessID + "::" + BasePartCode

type ProcessRecord struct {
	ProcessID   string `json:"process_id"`
	ProcessDesc string `json:"process_desc"`
	CreatedAt   string `json:"created_at"`
	UpdatedAt   string `json:"updated_at"`
}

type PartMasterRecord struct {
	PartID       string `json:"part_id"`
	ProcessID    string `json:"process_id"`
	PartCode     string `json:"part_code"`
	PartLabel    string `json:"part_label"`
	IsBase       bool   `json:"is_base"`
	SourcePartID string `json:"source_part_id"`
	RevID        int64  `json:"rev_id"`
	DutCount     int    `json:"dut_count"`
	ModuleCount  int    `json:"module_count"`
	Memo         string `json:"memo"`
	CreatedAt    string `json:"created_at"`
	UpdatedAt    string `json:"updated_at"`
}

type CreateProcessPayload struct {
	ProcessID   string `json:"process_id"`
	ProcessDesc string `json:"process_desc"`
}

type CreatePartMasterPayload struct {
	ProcessID    string `json:"process_id"`
	PartCode     string `json:"part_code"`
	SourcePartID string `json:"source_part_id"`
	Memo         string `json:"memo"`
}

type PartDiffEntry struct {
	Module    string `json:"module"`
	Dut       string `json:"dut"`
	Group     string `json:"group"`
	Action    string `json:"action"` // add | modify | delete
	Field     string `json:"field"`
	BeforeVal string `json:"before_val"`
	AfterVal  string `json:"after_val"`
}

type PartCompareResponse struct {
	BasePartID    string          `json:"base_part_id"`
	TargetPartID  string          `json:"target_part_id"`
	BaseDutCount  int             `json:"base_dut_count"`
	TargetDutCnt  int             `json:"target_dut_count"`
	AddedCount    int             `json:"added_count"`
	ModifiedCount int             `json:"modified_count"`
	DeletedCount  int             `json:"deleted_count"`
	Entries       []PartDiffEntry `json:"entries"`
}

func (s *TestplanDB) InitHierarchySchema() error {
	s.mu.Lock()
	defer s.mu.Unlock()

	ddl := `
CREATE TABLE IF NOT EXISTS TP_PROCESS (
    PROCESS_ID      TEXT PRIMARY KEY,
    PROCESS_DESC    TEXT DEFAULT '',
    CREATED_AT      TEXT NOT NULL,
    UPDATED_AT      TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS TP_PART_MASTER (
    PART_ID         TEXT PRIMARY KEY,
    PROCESS_ID      TEXT NOT NULL,
    PART_CODE       TEXT NOT NULL,
    PART_LABEL      TEXT NOT NULL,
    IS_BASE         INTEGER NOT NULL DEFAULT 0 CHECK (IS_BASE IN (0, 1)),
    SOURCE_PART_ID  TEXT DEFAULT '',
    REV_ID          INTEGER NOT NULL,
    MEMO            TEXT DEFAULT '',
    CREATED_AT      TEXT NOT NULL,
    UPDATED_AT      TEXT NOT NULL,
    FOREIGN KEY (PROCESS_ID) REFERENCES TP_PROCESS(PROCESS_ID) ON DELETE CASCADE,
    FOREIGN KEY (REV_ID) REFERENCES TP_PLAN_REVISION(REV_ID) ON DELETE CASCADE,
    UNIQUE (PROCESS_ID, PART_CODE)
);

CREATE INDEX IF NOT EXISTS IDX_TP_PART_PROC ON TP_PART_MASTER (PROCESS_ID, IS_BASE DESC, PART_CODE);
CREATE INDEX IF NOT EXISTS IDX_TP_PART_REV  ON TP_PART_MASTER (REV_ID);
`
	if _, err := s.db.Exec(ddl); err != nil {
		return err
	}

	return s.ensureDefaultHierarchyLocked()
}

func (s *TestplanDB) ensureDefaultHierarchyLocked() error {
	var cnt int
	if err := s.db.QueryRow(`SELECT COUNT(*) FROM TP_PROCESS`).Scan(&cnt); err != nil {
		return err
	}
	if cnt > 0 {
		// Ensure default base part exists and points to a valid revision
		var baseCnt int
		_ = s.db.QueryRow(`SELECT COUNT(*) FROM TP_PART_MASTER WHERE PART_ID = ?`, DefaultBasePartID).Scan(&baseCnt)
		if baseCnt > 0 {
			return nil
		}
	}

	ts := nowISO()
	activeRevID, err := s.getActiveRevID()
	if err != nil {
		return err
	}

	defaults := []struct {
		id   string
		desc string
	}{
		{DefaultProcessID, "2nm Logic 표준 공정"},
		{"N3E_MOBILE", "3nm Mobile 저전력 공정"},
		{"SF4X_AUTO", "4nm Automotive 고신뢰성 공정"},
	}

	for i, d := range defaults {
		_, _ = s.db.Exec(
			`INSERT OR IGNORE INTO TP_PROCESS (PROCESS_ID, PROCESS_DESC, CREATED_AT, UPDATED_AT) VALUES (?, ?, ?, ?)`,
			d.id, d.desc, ts, ts,
		)
		baseID := d.id + "::" + BasePartCode
		var exists int
		_ = s.db.QueryRow(`SELECT COUNT(*) FROM TP_PART_MASTER WHERE PART_ID = ?`, baseID).Scan(&exists)
		if exists == 0 {
			revID := activeRevID
			if i > 0 {
				res, err := s.db.Exec(
					`INSERT INTO TP_PLAN_REVISION (REV_NAME, STATUS, CREATED_AT, UPDATED_AT) VALUES (?, 'DRAFT', ?, ?)`,
					fmt.Sprintf("%s_BASE_v1", d.id), ts, ts,
				)
				if err != nil {
					return err
				}
				revID, _ = res.LastInsertId()
			}
			_, err := s.db.Exec(
				`INSERT INTO TP_PART_MASTER (PART_ID, PROCESS_ID, PART_CODE, PART_LABEL, IS_BASE, SOURCE_PART_ID, REV_ID, MEMO, CREATED_AT, UPDATED_AT)
				 VALUES (?, ?, ?, '기본 (표준)', 1, '', ?, '공정 표준 Test Plan', ?, ?)`,
				baseID, d.id, BasePartCode, revID, ts, ts,
			)
			if err != nil {
				return err
			}
		}
	}
	return nil
}

func (s *TestplanDB) resolvePartRevIDTx(tx *sql.Tx, partID string) (string, string, int64, error) {
	pid := strings.TrimSpace(partID)
	if pid == "" {
		pid = DefaultBasePartID
	}
	var procID string
	var revID int64
	err := tx.QueryRow(
		`SELECT PROCESS_ID, REV_ID FROM TP_PART_MASTER WHERE PART_ID = ?`,
		pid,
	).Scan(&procID, &revID)
	if err == nil {
		return pid, procID, revID, nil
	}
	if strings.TrimSpace(partID) != "" {
		return "", "", 0, fmt.Errorf("존재하지 않는 Part Master: %s", partID)
	}
	revID, err = s.getActiveRevIDTx(tx)
	if err != nil {
		return "", "", 0, err
	}
	return DefaultBasePartID, DefaultProcessID, revID, nil
}

func (s *TestplanDB) resolvePartRevID(partID string) (string, string, int64, error) {
	pid := strings.TrimSpace(partID)
	if pid == "" {
		pid = DefaultBasePartID
	}
	var procID string
	var revID int64
	err := s.db.QueryRow(
		`SELECT PROCESS_ID, REV_ID FROM TP_PART_MASTER WHERE PART_ID = ?`,
		pid,
	).Scan(&procID, &revID)
	if err == nil {
		return pid, procID, revID, nil
	}
	if strings.TrimSpace(partID) != "" {
		return "", "", 0, fmt.Errorf("존재하지 않는 Part Master: %s", partID)
	}
	revID, err = s.getActiveRevID()
	if err != nil {
		return "", "", 0, err
	}
	return DefaultBasePartID, DefaultProcessID, revID, nil
}

func (s *TestplanDB) listProcessesAndPartsNoLock() ([]ProcessRecord, []PartMasterRecord, error) {
	procs := []ProcessRecord{}
	rows, err := s.db.Query(`SELECT PROCESS_ID, PROCESS_DESC, CREATED_AT, UPDATED_AT FROM TP_PROCESS ORDER BY ROWID ASC`)
	if err != nil {
		return nil, nil, err
	}
	for rows.Next() {
		var p ProcessRecord
		if err := rows.Scan(&p.ProcessID, &p.ProcessDesc, &p.CreatedAt, &p.UpdatedAt); err == nil {
			procs = append(procs, p)
		}
	}
	_ = rows.Close()

	parts := []PartMasterRecord{}
	rows, err = s.db.Query(`
		SELECT pm.PART_ID, pm.PROCESS_ID, pm.PART_CODE, pm.PART_LABEL, pm.IS_BASE, pm.SOURCE_PART_ID, pm.REV_ID, pm.MEMO, pm.CREATED_AT, pm.UPDATED_AT,
		       COALESCE((SELECT COUNT(*) FROM TP_DUT d WHERE d.REV_ID = pm.REV_ID), 0) AS DUT_CNT,
		       COALESCE((SELECT COUNT(DISTINCT d.MODULE_NAME) FROM TP_DUT d WHERE d.REV_ID = pm.REV_ID), 0) AS MOD_CNT
		FROM TP_PART_MASTER pm
		ORDER BY pm.PROCESS_ID ASC, pm.IS_BASE DESC, pm.ROWID ASC
	`)
	if err != nil {
		return nil, nil, err
	}
	for rows.Next() {
		var pm PartMasterRecord
		var isBaseInt int
		if err := rows.Scan(
			&pm.PartID, &pm.ProcessID, &pm.PartCode, &pm.PartLabel,
			&isBaseInt, &pm.SourcePartID, &pm.RevID, &pm.Memo,
			&pm.CreatedAt, &pm.UpdatedAt, &pm.DutCount, &pm.ModuleCount,
		); err == nil {
			pm.IsBase = isBaseInt == 1
			parts = append(parts, pm)
		}
	}
	_ = rows.Close()

	return procs, parts, nil
}

func (s *TestplanDB) ListProcessesAndParts() ([]ProcessRecord, []PartMasterRecord, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	return s.listProcessesAndPartsNoLock()
}

func (s *TestplanDB) CreateProcess(p CreateProcessPayload) (*ProcessRecord, *PartMasterRecord, error) {
	procID := strings.ToUpper(strings.TrimSpace(p.ProcessID))
	if procID == "" {
		return nil, nil, errors.New("Process ID를 입력하세요")
	}
	if strings.ContainsAny(procID, " /:\\") {
		return nil, nil, errors.New("Process ID에 공백 또는 특수문자(/, :, \\)를 사용할 수 없습니다")
	}
	desc := strings.TrimSpace(p.ProcessDesc)

	s.mu.Lock()
	defer s.mu.Unlock()

	var exists int
	if err := s.db.QueryRow(`SELECT COUNT(*) FROM TP_PROCESS WHERE PROCESS_ID = ?`, procID).Scan(&exists); err != nil {
		return nil, nil, err
	}
	if exists > 0 {
		return nil, nil, fmt.Errorf("이미 존재하는 Process ID입니다: %s", procID)
	}

	tx, err := s.db.Begin()
	if err != nil {
		return nil, nil, err
	}
	defer func() { _ = tx.Rollback() }()

	ts := nowISO()
	if _, err := tx.Exec(
		`INSERT INTO TP_PROCESS (PROCESS_ID, PROCESS_DESC, CREATED_AT, UPDATED_AT) VALUES (?, ?, ?, ?)`,
		procID, desc, ts, ts,
	); err != nil {
		return nil, nil, err
	}

	res, err := tx.Exec(
		`INSERT INTO TP_PLAN_REVISION (REV_NAME, STATUS, CREATED_AT, UPDATED_AT) VALUES (?, 'DRAFT', ?, ?)`,
		fmt.Sprintf("%s_BASE_v1", procID), ts, ts,
	)
	if err != nil {
		return nil, nil, err
	}
	revID, _ := res.LastInsertId()

	basePartID := procID + "::" + BasePartCode
	if _, err := tx.Exec(
		`INSERT INTO TP_PART_MASTER (PART_ID, PROCESS_ID, PART_CODE, PART_LABEL, IS_BASE, SOURCE_PART_ID, REV_ID, MEMO, CREATED_AT, UPDATED_AT)
		 VALUES (?, ?, ?, '기본 (표준)', 1, '', ?, '공정 표준 Test Plan', ?, ?)`,
		basePartID, procID, BasePartCode, revID, ts, ts,
	); err != nil {
		return nil, nil, err
	}

	if err := tx.Commit(); err != nil {
		return nil, nil, err
	}

	proc := &ProcessRecord{ProcessID: procID, ProcessDesc: desc, CreatedAt: ts, UpdatedAt: ts}
	part := &PartMasterRecord{
		PartID: basePartID, ProcessID: procID, PartCode: BasePartCode, PartLabel: "기본 (표준)",
		IsBase: true, RevID: revID, Memo: "공정 표준 Test Plan", CreatedAt: ts, UpdatedAt: ts,
	}
	return proc, part, nil
}

// CreatePartMaster creates an independent cloned Part Master under ProcessID,
// deep-copying all TP_DUT rows from sourcePartID (defaults to ProcessID::__BASE__).
func (s *TestplanDB) CreatePartMaster(p CreatePartMasterPayload) (*PartMasterRecord, error) {
	procID := strings.TrimSpace(p.ProcessID)
	partCode := strings.ToUpper(strings.TrimSpace(p.PartCode))
	memo := strings.TrimSpace(p.Memo)

	if procID == "" {
		return nil, errors.New("Process ID를 선택하세요")
	}
	if partCode == "" {
		return nil, errors.New("Part Master 이름을 입력하세요")
	}
	if partCode == BasePartCode || strings.ContainsAny(partCode, " /:\\") {
		return nil, errors.New("Part Master 이름에 공백, 특수문자(/, :, \\) 또는 예약어(__BASE__)를 사용할 수 없습니다")
	}

	s.mu.Lock()
	defer s.mu.Unlock()

	var procExists int
	if err := s.db.QueryRow(`SELECT COUNT(*) FROM TP_PROCESS WHERE PROCESS_ID = ?`, procID).Scan(&procExists); err != nil {
		return nil, err
	}
	if procExists == 0 {
		return nil, fmt.Errorf("존재하지 않는 Process ID입니다: %s", procID)
	}

	newPartID := procID + "::" + partCode
	var dup int
	if err := s.db.QueryRow(`SELECT COUNT(*) FROM TP_PART_MASTER WHERE PART_ID = ?`, newPartID).Scan(&dup); err != nil {
		return nil, err
	}
	if dup > 0 {
		return nil, fmt.Errorf("이미 존재하는 Part Master입니다: %s", partCode)
	}

	srcPartID := strings.TrimSpace(p.SourcePartID)
	if srcPartID == "" {
		srcPartID = procID + "::" + BasePartCode
	}

	tx, err := s.db.Begin()
	if err != nil {
		return nil, err
	}
	defer func() { _ = tx.Rollback() }()

	var srcRevID int64
	if err := tx.QueryRow(`SELECT REV_ID FROM TP_PART_MASTER WHERE PART_ID = ?`, srcPartID).Scan(&srcRevID); err != nil {
		return nil, fmt.Errorf("복제 원본 Part Master(%s)를 찾을 수 없습니다", srcPartID)
	}

	ts := nowISO()
	res, err := tx.Exec(
		`INSERT INTO TP_PLAN_REVISION (REV_NAME, STATUS, CREATED_AT, UPDATED_AT) VALUES (?, 'DRAFT', ?, ?)`,
		fmt.Sprintf("%s_%s_v1", procID, partCode), ts, ts,
	)
	if err != nil {
		return nil, err
	}
	newRevID, _ := res.LastInsertId()

	// Independent deep clone of all TP_DUT rows from srcRevID -> newRevID
	srcRows, err := tx.Query(`
		SELECT MODULE_NAME, DUT_NAME, GRP_NAME, TYPE_CODE, SUBTYPE, POLARITY, PINS_JSON, SPECS_JSON, SELECTED_CATS_JSON, SORT_ORDER
		FROM TP_DUT
		WHERE REV_ID = ?
		ORDER BY SORT_ORDER ASC, ROWID ASC
	`, srcRevID)
	if err != nil {
		return nil, err
	}
	type clonedRow struct {
		mod, dut, grp, tp, sub, pol, pinsJSON, specsJSON, catsJSON string
		sortOrder                                                  int
	}
	toCopy := []clonedRow{}
	for srcRows.Next() {
		var r clonedRow
		if err := srcRows.Scan(&r.mod, &r.dut, &r.grp, &r.tp, &r.sub, &r.pol, &r.pinsJSON, &r.specsJSON, &r.catsJSON, &r.sortOrder); err == nil {
			toCopy = append(toCopy, r)
		}
	}
	_ = srcRows.Close()

	modSet := map[string]bool{}
	for idx, r := range toCopy {
		newDutID := fmt.Sprintf("dut-%d-%d", newRevID, idx+1)
		if _, err := tx.Exec(`
			INSERT INTO TP_DUT (
				DUT_ID, REV_ID, MODULE_NAME, DUT_NAME, GRP_NAME, TYPE_CODE, SUBTYPE,
				POLARITY, PINS_JSON, SPECS_JSON, SELECTED_CATS_JSON, SORT_ORDER, REV_NO, CREATED_AT, UPDATED_AT
			) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
		`, newDutID, newRevID, r.mod, r.dut, r.grp, r.tp, r.sub, r.pol, r.pinsJSON, r.specsJSON, r.catsJSON, r.sortOrder, ts, ts); err != nil {
			return nil, err
		}
		if strings.TrimSpace(r.mod) != "" {
			modSet[strings.TrimSpace(r.mod)] = true
		}
	}

	if _, err := tx.Exec(`
		INSERT INTO TP_PART_MASTER (
			PART_ID, PROCESS_ID, PART_CODE, PART_LABEL, IS_BASE, SOURCE_PART_ID, REV_ID, MEMO, CREATED_AT, UPDATED_AT
		) VALUES (?, ?, ?, ?, 0, ?, ?, ?, ?, ?)
	`, newPartID, procID, partCode, partCode, srcPartID, newRevID, memo, ts, ts); err != nil {
		return nil, err
	}

	if err := tx.Commit(); err != nil {
		return nil, err
	}

	return &PartMasterRecord{
		PartID:       newPartID,
		ProcessID:    procID,
		PartCode:     partCode,
		PartLabel:    partCode,
		IsBase:       false,
		SourcePartID: srcPartID,
		RevID:        newRevID,
		DutCount:     len(toCopy),
		ModuleCount:  len(modSet),
		Memo:         memo,
		CreatedAt:    ts,
		UpdatedAt:    ts,
	}, nil
}

// ComparePartMasters computes DUT-level diff between two independent Part Masters (e.g. 기본 vs 파생 Part).
func (s *TestplanDB) ComparePartMasters(basePartID, targetPartID string) (*PartCompareResponse, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()

	baseID, _, baseRevID, err := s.resolvePartRevID(basePartID)
	if err != nil {
		return nil, err
	}
	targetID, _, targetRevID, err := s.resolvePartRevID(targetPartID)
	if err != nil {
		return nil, err
	}

	type rawDut struct {
		mod, dut, grp, tp, sub, pinsJSON, specsJSON, catsJSON string
	}
	loadMap := func(revID int64) (map[string]rawDut, int, error) {
		rows, err := s.db.Query(`
			SELECT MODULE_NAME, DUT_NAME, GRP_NAME, TYPE_CODE, SUBTYPE, PINS_JSON, SPECS_JSON, SELECTED_CATS_JSON
			FROM TP_DUT WHERE REV_ID = ? ORDER BY SORT_ORDER ASC, ROWID ASC
		`, revID)
		if err != nil {
			return nil, 0, err
		}
		defer rows.Close()
		m := map[string]rawDut{}
		cnt := 0
		for rows.Next() {
			var r rawDut
			if err := rows.Scan(&r.mod, &r.dut, &r.grp, &r.tp, &r.sub, &r.pinsJSON, &r.specsJSON, &r.catsJSON); err == nil {
				k := strings.TrimSpace(r.mod) + "::" + strings.TrimSpace(r.dut) + "::" + strings.TrimSpace(r.grp) + "::" + strings.TrimSpace(r.tp) + "::" + strings.TrimSpace(r.sub)
				m[k] = r
				cnt++
			}
		}
		return m, cnt, nil
	}

	baseMap, baseCnt, err := loadMap(baseRevID)
	if err != nil {
		return nil, err
	}
	targetMap, targetCnt, err := loadMap(targetRevID)
	if err != nil {
		return nil, err
	}

	keysSet := map[string]bool{}
	for k := range baseMap {
		keysSet[k] = true
	}
	for k := range targetMap {
		keysSet[k] = true
	}
	keys := make([]string, 0, len(keysSet))
	for k := range keysSet {
		keys = append(keys, k)
	}
	sort.Strings(keys)

	normJSON := func(raw string) string {
		var v any
		if err := json.Unmarshal([]byte(raw), &v); err != nil {
			return strings.TrimSpace(raw)
		}
		b, _ := json.Marshal(v)
		return string(b)
	}

	entries := []PartDiffEntry{}
	added, modified, deleted := 0, 0, 0

	for _, k := range keys {
		b, okB := baseMap[k]
		t, okT := targetMap[k]
		if !okB && okT {
			added++
			entries = append(entries, PartDiffEntry{
				Module: t.mod, Dut: t.dut, Group: t.grp,
				Action: "add", Field: "DUT 추가", BeforeVal: "", AfterVal: fmt.Sprintf("%s / %s", t.tp, t.sub),
			})
			continue
		}
		if okB && !okT {
			deleted++
			entries = append(entries, PartDiffEntry{
				Module: b.mod, Dut: b.dut, Group: b.grp,
				Action: "delete", Field: "DUT 삭제", BeforeVal: fmt.Sprintf("%s / %s", b.tp, b.sub), AfterVal: "",
			})
			continue
		}
		hasMod := false
		checkField := func(field, bv, av string) {
			if bv != av {
				hasMod = true
				entries = append(entries, PartDiffEntry{
					Module: t.mod, Dut: t.dut, Group: t.grp,
					Action: "modify", Field: field, BeforeVal: bv, AfterVal: av,
				})
			}
		}
		checkField("type", b.tp, t.tp)
		checkField("subtype", b.sub, t.sub)
		checkField("pins", normJSON(b.pinsJSON), normJSON(t.pinsJSON))
		checkField("specs", normJSON(b.specsJSON), normJSON(t.specsJSON))
		checkField("categories", normJSON(b.catsJSON), normJSON(t.catsJSON))
		if hasMod {
			modified++
		}
	}

	return &PartCompareResponse{
		BasePartID:    baseID,
		TargetPartID:  targetID,
		BaseDutCount:  baseCnt,
		TargetDutCnt:  targetCnt,
		AddedCount:    added,
		ModifiedCount: modified,
		DeletedCount:  deleted,
		Entries:       entries,
	}, nil
}
