package main

import (
	"bytes"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"
)

func setupTestServer(t *testing.T) (*TestplanDB, *httptest.Server) {
	t.Helper()
	dbPath := filepath.Join(t.TempDir(), "test_go.db")
	seedPath := filepath.Join("..", "..", "src", "testplan-v20", "seedData.json")
	store, err := OpenTestplanDB(dbPath, seedPath)
	if err != nil {
		t.Fatalf("OpenTestplanDB failed: %v", err)
	}
	t.Cleanup(func() { _ = store.Close() })
	srv := httptest.NewServer(newTestplanHandler(store))
	t.Cleanup(srv.Close)
	return store, srv
}

func TestSeedNormV19AndHealth(t *testing.T) {
	_, srv := setupTestServer(t)

	resp, err := http.Get(srv.URL + "/api/testplan/health")
	if err != nil {
		t.Fatalf("health GET failed: %v", err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("expected 200, got %d", resp.StatusCode)
	}

	var h struct {
		OK     bool        `json:"ok"`
		Engine string      `json:"engine"`
		Counts StateCounts `json:"counts"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&h); err != nil {
		t.Fatalf("decode health: %v", err)
	}
	if !h.OK || h.Engine != "go-net-http" {
		t.Fatalf("unexpected health payload: %+v", h)
	}
	if h.Counts.Algs != 19 {
		t.Fatalf("expected 19 normalized SDK algorithms, got %d", h.Counts.Algs)
	}
	if h.Counts.Duts != 22 {
		t.Fatalf("expected 22 seed DUTs, got %d", h.Counts.Duts)
	}
	if h.Counts.PlanItems < 40 {
		t.Fatalf("expected >=40 materialized plan items, got %d", h.Counts.PlanItems)
	}
}

func TestHTTPErrorHandling(t *testing.T) {
	_, srv := setupTestServer(t)

	// 1. 404 unknown route
	r404, err := http.Get(srv.URL + "/api/unknown")
	if err != nil {
		t.Fatal(err)
	}
	r404.Body.Close()
	if r404.StatusCode != http.StatusNotFound {
		t.Fatalf("expected 404, got %d", r404.StatusCode)
	}

	// 2. 405 wrong method
	r405, err := http.Get(srv.URL + "/api/testplan/state/sync")
	if err != nil {
		t.Fatal(err)
	}
	r405.Body.Close()
	if r405.StatusCode != http.StatusMethodNotAllowed {
		t.Fatalf("expected 405, got %d", r405.StatusCode)
	}

	// 3. 400 malformed JSON on /state/sync
	r400, err := http.Post(srv.URL+"/api/testplan/state/sync", "application/json", strings.NewReader("{bad json"))
	if err != nil {
		t.Fatal(err)
	}
	r400.Body.Close()
	if r400.StatusCode != http.StatusBadRequest {
		t.Fatalf("expected 400 for malformed JSON, got %d", r400.StatusCode)
	}

	// 4. 400 empty body on /state/sync
	rEmpty, err := http.Post(srv.URL+"/api/testplan/state/sync", "application/json", strings.NewReader("   "))
	if err != nil {
		t.Fatal(err)
	}
	rEmpty.Body.Close()
	if rEmpty.StatusCode != http.StatusBadRequest {
		t.Fatalf("expected 400 for empty body, got %d", rEmpty.StatusCode)
	}

	// 5. 400 malformed JSON on /duts/bulk
	rBulk400, err := http.Post(srv.URL+"/api/testplan/duts/bulk", "application/json", strings.NewReader("not-json"))
	if err != nil {
		t.Fatal(err)
	}
	rBulk400.Body.Close()
	if rBulk400.StatusCode != http.StatusBadRequest {
		t.Fatalf("expected 400 for bulk malformed JSON, got %d", rBulk400.StatusCode)
	}
}

func TestNPolarityMathAndDynamicPinSafety(t *testing.T) {
	store, _ := setupTestServer(t)

	info, err := store.GetFrontendState()
	if err != nil {
		t.Fatal(err)
	}
	st := info.State

	// Dynamically append an optional pin to FET -> existing NFET_01 pins (1,2,3,4) must stay intact via Key-Value PINS_JSON
	for i := range st.Types {
		if st.Types[i].Type == "FET" {
			st.Types[i].OptionalPins = "SUB_EXTRA"
		}
	}

	// Add N-type and P-type DUTs with vdd=2.5
	st.Duts = append(st.Duts,
		TpDut{
			ID: "dut-go-n", Module: "M_GO", Dut: "GO_NFET", Group: "NOM",
			Type: "FET", Subtype: "DEFAULT", Pins: []string{"1", "2", "3", "4", "99"},
			Items: "IOFF,VT",
			SpecValues: map[string]string{
				"polarity": "N", "vdd": "2.5", "width": "1.0", "length": "0.1", "num": "1",
				"vd_lin": "0.05", "i_target": "1e-7", "vd_sat": "2.5",
			},
		},
		TpDut{
			ID: "dut-go-p", Module: "M_GO", Dut: "GO_PFET", Group: "NOM",
			Type: "FET", Subtype: "DEFAULT", Pins: []string{"1", "2", "3", "4", ""},
			Items: "IOFF,VT",
			SpecValues: map[string]string{
				"polarity": "P", "vdd": "2.5", "width": "1.0", "length": "0.1", "num": "1",
				"vd_lin": "0.05", "i_target": "1e-7", "vd_sat": "2.5",
			},
		},
	)

	syncRes, err := store.SyncFrontendState(st)
	if err != nil {
		t.Fatalf("SyncFrontendState failed: %v", err)
	}
	if !syncRes.OK || syncRes.Duts != len(st.Duts) {
		t.Fatalf("unexpected syncRes: %+v", syncRes)
	}

	reloaded, err := store.GetFrontendState()
	if err != nil {
		t.Fatal(err)
	}
	for _, d := range reloaded.State.Duts {
		if d.Dut == "NFET_01" && d.Group == "NOM" {
			if len(d.Pins) != 5 || d.Pins[0] != "1" || d.Pins[3] != "4" || d.Pins[4] != "" {
				t.Fatalf("dynamic pin addition corrupted NFET_01 pins: %v", d.Pins)
			}
		}
	}

	// Verify N (+2.5) and P (-2.5) materialized in TP_PLAN_ITEM
	planN, err := store.QueryPlanPaginated(1, 20, "FET", "IOFF", false, "GO_NFET")
	if err != nil || planN.Total != 1 {
		t.Fatalf("expected 1 GO_NFET IOFF plan row, got err=%v total=%d", err, planN.Total)
	}
	planP, err := store.QueryPlanPaginated(1, 20, "FET", "IOFF", false, "GO_PFET")
	if err != nil || planP.Total != 1 {
		t.Fatalf("expected 1 GO_PFET IOFF plan row, got err=%v total=%d", err, planP.Total)
	}
	if planN.Rows[0].ErrCnt != 0 || planP.Rows[0].ErrCnt != 0 {
		t.Fatalf("expected 0 errors for GO_NFET/GO_PFET, got N=%s P=%s", planN.Rows[0].ErrsJSON, planP.Rows[0].ErrsJSON)
	}
	if planP.Rows[0].Polarity != "P" {
		t.Fatalf("expected P polarity, got %q", planP.Rows[0].Polarity)
	}
}

func TestBulkInsertAndIndexedQueryPerformance(t *testing.T) {
	_, srv := setupTestServer(t)

	const nDuts = 2000
	records := make([]BulkDutRecord, 0, nDuts)
	for i := 0; i < nDuts; i++ {
		records = append(records, BulkDutRecord{
			DutID:        fmt.Sprintf("bulk-go-%05d", i),
			Module:       fmt.Sprintf("MOD_%02d", i%20),
			Dut:          fmt.Sprintf("BULK_FET_%05d", i),
			Group:        "NOM",
			TypeCode:     "FET",
			Subtype:      "DEFAULT",
			Polarity:     "N",
			Pins:         map[string]string{"DRAIN": "1", "GATE": "2", "SOURCE": "3", "BULK": "4"},
			Specs:        map[string]string{"polarity": "N", "vdd": "0.8", "width": "1.0", "length": "0.1", "num": "1", "vd_lin": "0.05", "i_target": "1e-7", "vd_sat": "0.8"},
			SelectedCats: []string{"IOFF", "VT", "IDSAT"},
		})
	}

	body, _ := json.Marshal(BulkInsertRequest{Duts: records})
	resp, err := http.Post(srv.URL+"/api/testplan/duts/bulk", "application/json", bytes.NewReader(body))
	if err != nil {
		t.Fatalf("bulk POST failed: %v", err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("bulk POST expected 200, got %d", resp.StatusCode)
	}
	var bulkRes BulkInsertResponse
	if err := json.NewDecoder(resp.Body).Decode(&bulkRes); err != nil {
		t.Fatal(err)
	}
	if bulkRes.InsertedDuts != nDuts || bulkRes.InsertedPlanItems != nDuts*3 {
		t.Fatalf("bulk counts mismatch: %+v", bulkRes)
	}
	t.Logf("Bulk inserted %d DUTs -> %d TP_PLAN_ITEM rows in %.2fms", bulkRes.InsertedDuts, bulkRes.InsertedPlanItems, bulkRes.ElapsedMs)

	// Indexed filtered query
	qResp, err := http.Get(srv.URL + "/api/testplan/plan?type=FET&meas_code=VT&page=1&page_size=50")
	if err != nil {
		t.Fatal(err)
	}
	defer qResp.Body.Close()
	var qRes PlanQueryResponse
	if err := json.NewDecoder(qResp.Body).Decode(&qRes); err != nil {
		t.Fatal(err)
	}
	if qRes.Total < nDuts || len(qRes.Rows) != 50 {
		t.Fatalf("indexed query mismatch: total=%d rows=%d", qRes.Total, len(qRes.Rows))
	}
	t.Logf("Indexed query over %d VT rows took %.2fms", qRes.Total, qRes.ElapsedMs)
}

func TestNStageApprovalWorkflowAndDiff(t *testing.T) {
	store, srv := setupTestServer(t)

	// 1. Modify both Master (Type) and DUT Spec
	info, err := store.GetFrontendState()
	if err != nil {
		t.Fatal(err)
	}
	st := info.State
	var fetType TpType
	var capType TpType
	var m01Duts []TpDut
	for _, tp := range st.Types {
		if tp.Type == "FET" {
			fetType = tp
		}
		if tp.Type == "CAP" {
			capType = tp
		}
	}
	for _, d := range st.Duts {
		if d.Module == "TEG_M01" {
			m01Duts = append(m01Duts, d)
		}
	}
	if len(m01Duts) < 2 {
		t.Fatalf("expected at least 2 DUTs in TEG_M01, got %d", len(m01Duts))
	}

	// 1. User A submits 3-stage ChangeSet modifying FET (v1) + TEG_M01 module (v1, swapping first 2 DUTs & changing vdd)
	fetMod := fetType
	fetMod.OptionalPins = "GUARD_OPT"
	fetModJSON, _ := json.Marshal(fetMod)

	m01Mod := make([]TpDut, len(m01Duts))
	copy(m01Mod, m01Duts)
	// Swap first two DUTs to verify DUT order preservation & order diff!
	m01Mod[0], m01Mod[1] = m01Mod[1], m01Mod[0]
	specsCopy := map[string]string{}
	for k, v := range m01Mod[0].SpecValues {
		specsCopy[k] = v
	}
	specsCopy["vdd"] = "1.15"
	m01Mod[0].SpecValues = specsCopy
	m01ModJSON, _ := json.Marshal(m01Mod)

	createBody, _ := json.Marshal(CreateApprovalPayload{
		Title:     "FET 옵션 핀 및 TEG_M01 모듈 순서·스펙 변경",
		Reason:    "양산 스펙 업데이트 및 테스트 순서 조정",
		Requester: "김엔지니어",
		Steps: []ApprovalStepInput{
			{RoleLabel: "결재", ApproverName: "박리드"},
			{RoleLabel: "합의", ApproverName: "이파트장"},
			{RoleLabel: "결재", ApproverName: "최팀장"},
		},
		Changes: []ApprovalChangeInput{
			{EntityType: "type", EntityKey: "FET", Op: "MODIFY", BaseRev: fetType.RevNo, After: fetModJSON},
			{EntityType: "module", EntityKey: "TEG_M01", Op: "MODIFY", BaseRev: 1, After: m01ModJSON},
		},
	})
	resp, err := http.Post(srv.URL+"/api/testplan/approvals", "application/json", bytes.NewReader(createBody))
	if err != nil || resp.StatusCode != http.StatusOK {
		t.Fatalf("create approval failed: err=%v status=%d", err, resp.StatusCode)
	}
	var created struct {
		OK      bool            `json:"ok"`
		Request ApprovalRequest `json:"request"`
	}
	_ = json.NewDecoder(resp.Body).Decode(&created)
	resp.Body.Close()
	reqID := created.Request.RequestID
	if created.Request.TotalSteps != 3 || created.Request.CurrentStep != 1 || created.Request.Status != "PENDING" {
		t.Fatalf("unexpected created approval: %+v", created.Request)
	}
	hasOrderDiff := false
	for _, de := range created.Request.Diff.Entries {
		if de.Section == "module" && de.Field == "DUT 순서" {
			hasOrderDiff = true
		}
	}
	if !hasOrderDiff {
		t.Fatalf("expected DUT 순서 diff in module change, got %+v", created.Request.Diff.Entries)
	}

	// 2. Published isolation: published DB must NOT be mutated while PENDING!
	midInfo, _ := store.GetFrontendState()
	for _, tp := range midInfo.State.Types {
		if tp.Type == "FET" && (tp.OptionalPins == "GUARD_OPT" || tp.RevNo != 1) {
			t.Fatalf("published FET mutated before approval! %+v", tp)
		}
	}

	// 3. Interlock #1 (Module-Level Lock): User B tries to touch locked TEG_M01 -> 409 ENTITY_LOCKED
	dupBody, _ := json.Marshal(CreateApprovalPayload{
		Title:     "동시 TEG_M01 모듈 충돌 시도",
		Requester: "이선임",
		Steps:     []ApprovalStepInput{{RoleLabel: "결재", ApproverName: "박리드"}},
		Changes:   []ApprovalChangeInput{{EntityType: "module", EntityKey: "TEG_M01", Op: "MODIFY", BaseRev: 1, After: m01ModJSON}},
	})
	rDup, _ := http.Post(srv.URL+"/api/testplan/approvals", "application/json", bytes.NewReader(dupBody))
	var ce ConflictError
	_ = json.NewDecoder(rDup.Body).Decode(&ce)
	rDup.Body.Close()
	if rDup.StatusCode != http.StatusConflict || ce.Code != "ENTITY_LOCKED" {
		t.Fatalf("expected 409 ENTITY_LOCKED on module TEG_M01, got status=%d ce=%+v", rDup.StatusCode, ce)
	}

	// 4. Parallel independent work: User B submits unlocked CAP -> 200 OK!
	capMod := capType
	capMod.Memo = "CAP 병렬 수정"
	capModJSON, _ := json.Marshal(capMod)
	parBody, _ := json.Marshal(CreateApprovalPayload{
		Title:     "CAP 병렬 결재",
		Requester: "이선임",
		Steps:     []ApprovalStepInput{{RoleLabel: "결재", ApproverName: "박리드"}},
		Changes:   []ApprovalChangeInput{{EntityType: "type", EntityKey: "CAP", Op: "MODIFY", BaseRev: capType.RevNo, After: capModJSON}},
	})
	rPar, _ := http.Post(srv.URL+"/api/testplan/approvals", "application/json", bytes.NewReader(parBody))
	rPar.Body.Close()
	if rPar.StatusCode != http.StatusOK {
		t.Fatalf("expected parallel CAP approval 200 OK, got %d", rPar.StatusCode)
	}

	// 5. Interlock #3 (Referential Integrity): Deleting referenced Category IOFF -> 409 REFERENCED_ENTITY
	delRefBody, _ := json.Marshal(CreateApprovalPayload{
		Title:     "참조중인 IOFF 삭제 시도",
		Requester: "이선임",
		Steps:     []ApprovalStepInput{{RoleLabel: "결재", ApproverName: "박리드"}},
		Changes:   []ApprovalChangeInput{{EntityType: "category", EntityKey: "IOFF", Op: "DELETE", BaseRev: 1}},
	})
	rDelRef, _ := http.Post(srv.URL+"/api/testplan/approvals", "application/json", bytes.NewReader(delRefBody))
	var ceRef ConflictError
	_ = json.NewDecoder(rDelRef.Body).Decode(&ceRef)
	rDelRef.Body.Close()
	if rDelRef.StatusCode != http.StatusConflict || ceRef.Code != "REFERENCED_ENTITY" {
		t.Fatalf("expected 409 REFERENCED_ENTITY, got status=%d ce=%+v", rDelRef.StatusCode, ceRef)
	}

	// 6. Interlock #3b (Missing Dependency): Adding new module with unknown category -> 409 MISSING_DEPENDENCY
	badDut := m01Duts[0]
	badDut.ID = "dut-bad-dep"
	badDut.Module = "TEG_BAD"
	badDut.Dut = "NFET_BAD_DEP"
	badDut.Items = "NO_SUCH_CAT"
	badModJSON, _ := json.Marshal([]TpDut{badDut})
	badDepBody, _ := json.Marshal(CreateApprovalPayload{
		Title:     "없는 카테고리 모듈 시도",
		Requester: "이선임",
		Steps:     []ApprovalStepInput{{RoleLabel: "결재", ApproverName: "박리드"}},
		Changes:   []ApprovalChangeInput{{EntityType: "module", EntityKey: "TEG_BAD", Op: "ADD", BaseRev: 0, After: badModJSON}},
	})
	rBadDep, _ := http.Post(srv.URL+"/api/testplan/approvals", "application/json", bytes.NewReader(badDepBody))
	var ceDep ConflictError
	_ = json.NewDecoder(rBadDep.Body).Decode(&ceDep)
	rBadDep.Body.Close()
	if rBadDep.StatusCode != http.StatusConflict || ceDep.Code != "MISSING_DEPENDENCY" {
		t.Fatalf("expected 409 MISSING_DEPENDENCY, got status=%d ce=%+v", rBadDep.StatusCode, ceDep)
	}

	// 7. Rejection without comment must return 400
	badRej, _ := json.Marshal(DecideApprovalPayload{Decision: "REJECTED", Comment: ""})
	rBad, _ := http.Post(fmt.Sprintf("%s/api/testplan/approvals/%d/decide", srv.URL, reqID), "application/json", bytes.NewReader(badRej))
	rBad.Body.Close()
	if rBad.StatusCode != http.StatusBadRequest {
		t.Fatalf("expected 400 when rejecting without comment, got %d", rBad.StatusCode)
	}

	// 8. Approve Step 1 -> Step 2 -> Step 3 (Final) -> Individual REV_NO++ & Module DUT order persisted!
	for step := 1; step <= 3; step++ {
		dec, _ := json.Marshal(DecideApprovalPayload{Decision: "APPROVED", Comment: fmt.Sprintf("%d차 승인", step), Actor: "승인자"})
		rStep, _ := http.Post(fmt.Sprintf("%s/api/testplan/approvals/%d/decide", srv.URL, reqID), "application/json", bytes.NewReader(dec))
		rStep.Body.Close()
		if rStep.StatusCode != http.StatusOK {
			t.Fatalf("step %d approval failed: status=%d", step, rStep.StatusCode)
		}
	}

	afterInfo, _ := store.GetFrontendState()
	var fetRev, capRev int
	for _, tp := range afterInfo.State.Types {
		if tp.Type == "FET" {
			fetRev = tp.RevNo
		}
		if tp.Type == "CAP" {
			capRev = tp.RevNo
		}
	}
	var afterM01 []TpDut
	for _, d := range afterInfo.State.Duts {
		if d.Module == "TEG_M01" {
			afterM01 = append(afterM01, d)
		}
	}
	if fetRev != 2 || capRev != 1 || len(afterM01) != len(m01Mod) || afterM01[0].Dut != m01Mod[0].Dut || afterM01[0].RevNo != 2 {
		t.Fatalf("module approval persistence mismatch: fetRev=%d capRev=%d firstDut=%s(exp=%s) rev=%d",
			fetRev, capRev, afterM01[0].Dut, m01Mod[0].Dut, afterM01[0].RevNo)
	}

	// 9. Interlock #2 (Optimistic Version Conflict): Stale client submitting TEG_M01 with base_rev=1 -> 409 VERSION_CONFLICT
	staleBody, _ := json.Marshal(CreateApprovalPayload{
		Title:     "구버전 모듈 덮어쓰기 시도",
		Requester: "구버전유저",
		Steps:     []ApprovalStepInput{{RoleLabel: "결재", ApproverName: "박리드"}},
		Changes:   []ApprovalChangeInput{{EntityType: "module", EntityKey: "TEG_M01", Op: "MODIFY", BaseRev: 1, After: m01ModJSON}},
	})
	rStale, _ := http.Post(srv.URL+"/api/testplan/approvals", "application/json", bytes.NewReader(staleBody))
	var ceVer ConflictError
	_ = json.NewDecoder(rStale.Body).Decode(&ceVer)
	rStale.Body.Close()
	if rStale.StatusCode != http.StatusConflict || ceVer.Code != "VERSION_CONFLICT" || ceVer.ActualRev != 2 {
		t.Fatalf("expected 409 VERSION_CONFLICT actual=2, got status=%d ce=%+v", rStale.StatusCode, ceVer)
	}

	// 10. Concurrency Race Test: 5 goroutines race to lock TEG_M01 (v2) -> EXACTLY 1 succeeds, 4 get 409!
	m01V2 := make([]TpDut, len(afterM01))
	copy(m01V2, afterM01)
	m01V2[0], m01V2[1] = m01V2[1], m01V2[0]
	m01V2JSON, _ := json.Marshal(m01V2)
	results := make(chan int, 5)
	for g := 0; g < 5; g++ {
		go func(idx int) {
			b, _ := json.Marshal(CreateApprovalPayload{
				Title:     fmt.Sprintf("모듈레이스-%d", idx),
				Requester: fmt.Sprintf("유저%d", idx),
				Steps:     []ApprovalStepInput{{RoleLabel: "결재", ApproverName: "박리드"}},
				Changes:   []ApprovalChangeInput{{EntityType: "module", EntityKey: "TEG_M01", Op: "MODIFY", BaseRev: 2, After: m01V2JSON}},
			})
			res, err := http.Post(srv.URL+"/api/testplan/approvals", "application/json", bytes.NewReader(b))
			if err != nil {
				results <- 500
				return
			}
			res.Body.Close()
			results <- res.StatusCode
		}(g)
	}
	okCnt, conflictCnt := 0, 0
	for g := 0; g < 5; g++ {
		code := <-results
		if code == http.StatusOK {
			okCnt++
		} else if code == http.StatusConflict {
			conflictCnt++
		}
	}
	if okCnt != 1 || conflictCnt != 4 {
		t.Fatalf("race test failed: expected 1 OK + 4 Conflict, got ok=%d conflict=%d", okCnt, conflictCnt)
	}
}

func TestProcessPartMasterIndependentCloneAndScopedApproval(t *testing.T) {
	store, _ := setupTestServer(t)

	// 1. Default base state has N2_LOGIC::__BASE__ with seeded DUTs
	baseState, err := store.GetFrontendStateForPart(DefaultBasePartID)
	if err != nil {
		t.Fatalf("GetFrontendStateForPart base failed: %v", err)
	}
	if len(baseState.State.Duts) == 0 {
		t.Fatalf("expected seeded DUTs on base part")
	}

	// 2. Independently clone PART_A_LP from N2_LOGIC::__BASE__
	partA, err := store.CreatePartMaster(CreatePartMasterPayload{
		ProcessID:    DefaultProcessID,
		PartCode:     "PART_A_LP",
		SourcePartID: DefaultBasePartID,
		Memo:         "저전력 파생",
	})
	if err != nil {
		t.Fatalf("CreatePartMaster failed: %v", err)
	}
	if partA.DutCount != len(baseState.State.Duts) {
		t.Fatalf("expected cloned dut_count=%d, got %d", len(baseState.State.Duts), partA.DutCount)
	}
	if partA.RevID == baseState.RevID {
		t.Fatalf("expected distinct independent rev_id for cloned part")
	}

	// 3. Submit approval modifying TEG_M01 on PART_A_LP ONLY
	partAState, err := store.GetFrontendStateForPart(partA.PartID)
	if err != nil {
		t.Fatalf("GetFrontendStateForPart partA failed: %v", err)
	}
	m01A := []TpDut{}
	for _, d := range partAState.State.Duts {
		if d.Module == "TEG_M01" {
			if d.Dut == "NFET_01" && d.Group == "NOM" {
				d.SpecValues["vdd"] = "0.75"
			}
			m01A = append(m01A, d)
		}
	}
	m01AJSON, _ := json.Marshal(m01A)
	reqA, err := store.CreateApprovalRequest(CreateApprovalPayload{
		Title:     "PART_A_LP TEG_M01 VDD 0.75V",
		Requester: "테스터A",
		PartID:    partA.PartID,
		Steps:     []ApprovalStepInput{{RoleLabel: "결재", ApproverName: "홍길동"}},
		Changes:   []ApprovalChangeInput{{EntityType: "module", EntityKey: "TEG_M01", Op: "MODIFY", BaseRev: 1, After: m01AJSON}},
	})
	if err != nil {
		t.Fatalf("CreateApprovalRequest on PART_A_LP failed: %v", err)
	}

	// 4. Scoped Lock Verification: TEG_M01 on BASE must NOT be blocked by PART_A_LP's lock!
	m01Base := []TpDut{}
	for _, d := range baseState.State.Duts {
		if d.Module == "TEG_M01" {
			if d.Dut == "NFET_01" {
				d.SpecValues["vdd"] = "0.95"
			}
			m01Base = append(m01Base, d)
		}
	}
	m01BaseJSON, _ := json.Marshal(m01Base)
	reqBase, err := store.CreateApprovalRequest(CreateApprovalPayload{
		Title:     "BASE TEG_M01 VDD 0.95V",
		Requester: "테스터B",
		PartID:    DefaultBasePartID,
		Steps:     []ApprovalStepInput{{RoleLabel: "결재", ApproverName: "홍길동"}},
		Changes:   []ApprovalChangeInput{{EntityType: "module", EntityKey: "TEG_M01", Op: "MODIFY", BaseRev: 1, After: m01BaseJSON}},
	})
	if err != nil {
		t.Fatalf("expected BASE TEG_M01 to be unlocked in parallel with PART_A_LP, got error: %v", err)
	}

	// 5. Approve PART_A_LP only -> verify BASE is untouched and ComparePartMasters detects the 1 diff!
	if _, err := store.DecideApproval(reqA.RequestID, DecideApprovalPayload{Decision: "APPROVED", Actor: "홍길동"}); err != nil {
		t.Fatalf("approve reqA failed: %v", err)
	}
	if err := store.CancelApproval(reqBase.RequestID); err != nil {
		t.Fatalf("cancel reqBase failed: %v", err)
	}

	cmp, err := store.ComparePartMasters(DefaultBasePartID, partA.PartID)
	if err != nil {
		t.Fatalf("ComparePartMasters failed: %v", err)
	}
	if cmp.ModifiedCount != 1 {
		t.Fatalf("expected ModifiedCount=1 between BASE and PART_A_LP, got %+v", cmp)
	}
}

func TestTypeApprovalPreservesOptionalPinsAndCategories(t *testing.T) {
	store, _ := setupTestServer(t)

	// 1. Submitting a Type referencing an unregistered Category must fail with MISSING_DEPENDENCY (not silently drop!)
	badTypeJSON, _ := json.Marshal(TpType{
		Type:         "NEW_DEV_BAD",
		PinOrder:     "P1, P2",
		OptionalPins: "GUARD",
		Categories:   "NON_EXISTENT_CAT",
	})
	_, err := store.CreateApprovalRequest(CreateApprovalPayload{
		Title:     "미등록 Category 참조 Type 테스트",
		Requester: "테스터",
		Steps:     []ApprovalStepInput{{RoleLabel: "결재", ApproverName: "홍길동"}},
		Changes:   []ApprovalChangeInput{{EntityType: "type", EntityKey: "NEW_DEV_BAD", Op: "ADD", BaseRev: 0, After: badTypeJSON}},
	})
	if err == nil {
		t.Fatalf("expected MISSING_DEPENDENCY error for unregistered category, got nil")
	}
	if !strings.Contains(err.Error(), "NON_EXISTENT_CAT") {
		t.Fatalf("expected error mentioning NON_EXISTENT_CAT, got: %v", err)
	}

	// 2. Submitting a Type with valid Categories + OptionalPins -> Approved -> both preserved on reload!
	okTypeJSON, _ := json.Marshal(TpType{
		Type:         "NEW_DEV_OK",
		PinOrder:     "DRAIN, GATE, SOURCE",
		OptionalPins: "BULK, SUB",
		Categories:   "IOFF, VT",
		Specs:        "vdd, width",
	})
	req, err := store.CreateApprovalRequest(CreateApprovalPayload{
		Title:     "신규 Type NEW_DEV_OK 등록",
		Requester: "테스터",
		Steps:     []ApprovalStepInput{{RoleLabel: "결재", ApproverName: "홍길동"}},
		Changes:   []ApprovalChangeInput{{EntityType: "type", EntityKey: "NEW_DEV_OK", Op: "ADD", BaseRev: 0, After: okTypeJSON}},
	})
	if err != nil {
		t.Fatalf("CreateApprovalRequest failed: %v", err)
	}
	if _, err := store.DecideApproval(req.RequestID, DecideApprovalPayload{Decision: "APPROVED", Actor: "홍길동"}); err != nil {
		t.Fatalf("DecideApproval failed: %v", err)
	}
	st, err := store.GetFrontendStateForPart(DefaultBasePartID)
	if err != nil {
		t.Fatalf("GetFrontendStateForPart failed: %v", err)
	}
	var found *TpType
	for i := range st.State.Types {
		if st.State.Types[i].Type == "NEW_DEV_OK" {
			found = &st.State.Types[i]
			break
		}
	}
	if found == nil {
		t.Fatalf("NEW_DEV_OK not found after approval")
	}
	if found.OptionalPins != "BULK,SUB" {
		t.Fatalf("expected OptionalPins=BULK,SUB, got %q", found.OptionalPins)
	}
	if found.Categories != "IOFF,VT" {
		t.Fatalf("expected Categories=IOFF,VT, got %q", found.Categories)
	}
}



