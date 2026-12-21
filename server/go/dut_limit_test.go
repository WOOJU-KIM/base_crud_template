package main

import (
	"fmt"
	"testing"
)

// 승인 후 운영본 재조회(GetFrontendStateForPart)는 DUT 전체를 로드해야 한다.
// 예전 LIMIT 500 때문에 2,373건 중 500건만 화면에 들어왔다.
func TestGetFrontendStateLoadsAllDutsOver500(t *testing.T) {
	store, _ := setupTestServer(t)

	st, err := store.GetFrontendStateForPart(DefaultBasePartID)
	if err != nil {
		t.Fatalf("GetFrontendStateForPart failed: %v", err)
	}
	if len(st.State.Types) == 0 {
		t.Fatalf("expected seeded types")
	}
	typeCode := st.State.Types[0].Type

	const extra = 600
	tx, err := store.db.Begin()
	if err != nil {
		t.Fatalf("begin failed: %v", err)
	}
	stmt, err := tx.Prepare(`INSERT INTO TP_DUT (DUT_ID, REV_ID, MODULE_NAME, DUT_NAME, GRP_NAME, TYPE_CODE, SUBTYPE, SORT_ORDER, CREATED_AT, UPDATED_AT) VALUES (?, ?, 'BULK_MODULE', ?, 'DEFAULT', ?, 'DEFAULT', ?, '2026-12-21', '2026-12-21')`)
	if err != nil {
		t.Fatalf("prepare failed: %v", err)
	}
	for i := 0; i < extra; i++ {
		if _, err := stmt.Exec(fmt.Sprintf("bulk-dut-%d", i), st.RevID, fmt.Sprintf("BULK_%04d", i), typeCode, i); err != nil {
			t.Fatalf("insert %d failed: %v", i, err)
		}
	}
	if err := stmt.Close(); err != nil {
		t.Fatalf("stmt close failed: %v", err)
	}
	if err := tx.Commit(); err != nil {
		t.Fatalf("commit failed: %v", err)
	}

	st2, err := store.GetFrontendStateForPart(DefaultBasePartID)
	if err != nil {
		t.Fatalf("GetFrontendStateForPart after insert failed: %v", err)
	}
	if st2.Counts.Duts <= 500 {
		t.Fatalf("expected total duts > 500, got %d", st2.Counts.Duts)
	}
	if len(st2.State.Duts) != st2.Counts.Duts {
		t.Fatalf("expected all %d duts loaded, got %d", st2.Counts.Duts, len(st2.State.Duts))
	}
}
