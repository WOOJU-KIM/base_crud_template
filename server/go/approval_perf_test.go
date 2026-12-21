package main

import (
	"encoding/json"
	"fmt"
	"path/filepath"
	"testing"
)

// 결재 승인 성능/증분 재빌드 검증용 대용량 픽스처.
// 모듈 100개 × DUT 30개 = 3,000 DUT (카테고리 5개 → plan item 약 15,000행).

const (
	perfModules   = 100
	perfPerModule = 30
	perfChanged   = 10
)

func perfSpecs(vdd string) map[string]string {
	return map[string]string{
		"polarity": "N", "vdd": vdd, "width": "1.0", "length": "0.1",
		"num": "1", "vd_lin": "0.05", "i_target": "1e-7", "vd_sat": "0.8",
	}
}

func perfModuleName(m int) string { return fmt.Sprintf("PERF_M%03d", m) }

func setupLargeStore(tb testing.TB) *TestplanDB {
	tb.Helper()
	dbPath := filepath.Join(tb.TempDir(), "perf.db")
	seedPath := filepath.Join("..", "..", "src", "testplan-v20", "seedData.json")
	store, err := OpenTestplanDB(dbPath, seedPath)
	if err != nil {
		tb.Fatalf("OpenTestplanDB failed: %v", err)
	}
	tb.Cleanup(func() { _ = store.Close() })

	records := make([]BulkDutRecord, 0, perfModules*perfPerModule)
	for m := 0; m < perfModules; m++ {
		for i := 0; i < perfPerModule; i++ {
			records = append(records, BulkDutRecord{
				DutID:        fmt.Sprintf("perf-%03d-%02d", m, i),
				Module:       perfModuleName(m),
				Dut:          fmt.Sprintf("NFET_%02d", i),
				Group:        "NOM",
				TypeCode:     "FET",
				Subtype:      "DEFAULT",
				Polarity:     "N",
				Pins:         map[string]string{"DRAIN": "1", "GATE": "2", "SOURCE": "3", "BULK": "4"},
				Specs:        perfSpecs("0.8"),
				SelectedCats: []string{"IOFF", "VT", "SS", "IDLIN", "IDSAT"},
			})
		}
	}
	if _, err := store.BulkInsertDuts(records); err != nil {
		tb.Fatalf("BulkInsertDuts failed: %v", err)
	}
	return store
}

func perfModuleAfterJSON(tb testing.TB, m int, vdd string) json.RawMessage {
	tb.Helper()
	duts := make([]TpDut, 0, perfPerModule)
	for i := 0; i < perfPerModule; i++ {
		duts = append(duts, TpDut{
			ID:         fmt.Sprintf("perf-%03d-%02d", m, i),
			Module:     perfModuleName(m),
			Dut:        fmt.Sprintf("NFET_%02d", i),
			Group:      "NOM",
			Type:       "FET",
			Subtype:    "DEFAULT",
			Pins:       []string{"1", "2", "3", "4"},
			Items:      "IOFF,VT,SS,IDLIN,IDSAT",
			SpecValues: perfSpecs(vdd),
		})
	}
	raw, err := json.Marshal(duts)
	if err != nil {
		tb.Fatal(err)
	}
	return raw
}

func createPerfApproval(tb testing.TB, store *TestplanDB, changed int) int64 {
	tb.Helper()
	changes := make([]ApprovalChangeInput, 0, changed)
	for m := 0; m < changed; m++ {
		changes = append(changes, ApprovalChangeInput{
			EntityType: "module",
			EntityKey:  perfModuleName(m),
			Op:         "MODIFY",
			BaseRev:    1,
			After:      perfModuleAfterJSON(tb, m, "1.15"),
		})
	}
	req, err := store.CreateApprovalRequest(CreateApprovalPayload{
		Title:     "성능 측정용 모듈 변경",
		Requester: "테스터",
		Steps:     []ApprovalStepInput{{RoleLabel: "결재", ApproverName: "승인자"}},
		Changes:   changes,
	})
	if err != nil {
		tb.Fatalf("CreateApprovalRequest failed: %v", err)
	}
	return req.RequestID
}

// 모듈만 변경한 결재를 승인하면, 변경되지 않은 모듈의 plan item은
// 그대로 남아 있어야 한다 (증분 재빌드). 변경 모듈은 새 값으로 반영된다.
func TestApprovalModuleChangeKeepsOtherModulePlanItems(t *testing.T) {
	store := setupLargeStore(t)

	type planSnap struct {
		id, created, resolved string
		seq                   int
	}
	snapshot := func(module string) map[string]planSnap {
		rows, err := store.db.Query(
			`SELECT PLAN_ITEM_ID, SEQ_NO, CREATED_AT, RESOLVED_VALUES_JSON FROM TP_PLAN_ITEM WHERE MODULE_NAME = ?`, module)
		if err != nil {
			t.Fatal(err)
		}
		defer rows.Close()
		out := map[string]planSnap{}
		for rows.Next() {
			var s planSnap
			if err := rows.Scan(&s.id, &s.seq, &s.created, &s.resolved); err != nil {
				t.Fatal(err)
			}
			out[s.id] = s
		}
		return out
	}

	untouchedBefore := snapshot(perfModuleName(50))
	if len(untouchedBefore) != perfPerModule*5 {
		t.Fatalf("expected %d plan items in untouched module, got %d", perfPerModule*5, len(untouchedBefore))
	}
	var totalBefore int
	if err := store.db.QueryRow(`SELECT COUNT(*) FROM TP_PLAN_ITEM`).Scan(&totalBefore); err != nil {
		t.Fatal(err)
	}

	reqID := createPerfApproval(t, store, perfChanged)
	updated, err := store.DecideApproval(reqID, DecideApprovalPayload{Decision: "APPROVED", Actor: "승인자"})
	if err != nil {
		t.Fatalf("DecideApproval failed: %v", err)
	}
	if updated.Status != "APPROVED" {
		t.Fatalf("expected APPROVED, got %s", updated.Status)
	}
	// 승인 응답은 해당 요청 1건만, 변경 본문 JSON 없이 가볍게 와야 한다.
	if len(updated.Changes) != perfChanged {
		t.Fatalf("expected %d changes in response, got %d", perfChanged, len(updated.Changes))
	}
	for _, ch := range updated.Changes {
		if ch.AfterJSON != "" || ch.BeforeJSON != "" {
			t.Fatalf("decide response must not carry change JSON bodies")
		}
	}

	untouchedAfter := snapshot(perfModuleName(50))
	if len(untouchedAfter) != len(untouchedBefore) {
		t.Fatalf("untouched module plan items changed count: %d -> %d", len(untouchedBefore), len(untouchedAfter))
	}
	for id, before := range untouchedBefore {
		after, ok := untouchedAfter[id]
		if !ok || after != before {
			t.Fatalf("untouched plan item %s was rebuilt: before=%+v after=%+v", id, before, after)
		}
	}

	var totalAfter int
	if err := store.db.QueryRow(`SELECT COUNT(*) FROM TP_PLAN_ITEM`).Scan(&totalAfter); err != nil {
		t.Fatal(err)
	}
	if totalAfter != totalBefore {
		t.Fatalf("total plan items changed: %d -> %d", totalBefore, totalAfter)
	}

	// 변경 모듈 DUT 스펙이 새 값으로 반영됐는지 확인
	var specsJSON string
	if err := store.db.QueryRow(
		`SELECT SPECS_JSON FROM TP_DUT WHERE MODULE_NAME = ? LIMIT 1`, perfModuleName(0)).Scan(&specsJSON); err != nil {
		t.Fatal(err)
	}
	specs := map[string]string{}
	_ = json.Unmarshal([]byte(specsJSON), &specs)
	if specs["vdd"] != "1.15" {
		t.Fatalf("changed module vdd not applied: %s", specsJSON)
	}
}

func BenchmarkDecideApprovalModuleChange(b *testing.B) {
	for i := 0; i < b.N; i++ {
		b.StopTimer()
		store := setupLargeStore(b)
		reqID := createPerfApproval(b, store, perfChanged)
		b.StartTimer()
		if _, err := store.DecideApproval(reqID, DecideApprovalPayload{Decision: "APPROVED", Actor: "승인자"}); err != nil {
			b.Fatalf("DecideApproval failed: %v", err)
		}
	}
}

// 전 모듈(100개·3,000 DUT)이 한 번에 바뀐 승인. 증분 재빌드 범위가
// 전체와 같아지는 최악 케이스로, 캐시·준비문·응답 경량화 효과만 남는다.
func BenchmarkDecideApprovalAllModulesChange(b *testing.B) {
	for i := 0; i < b.N; i++ {
		b.StopTimer()
		store := setupLargeStore(b)
		reqID := createPerfApproval(b, store, perfModules)
		b.StartTimer()
		if _, err := store.DecideApproval(reqID, DecideApprovalPayload{Decision: "APPROVED", Actor: "승인자"}); err != nil {
			b.Fatalf("DecideApproval failed: %v", err)
		}
	}
}
