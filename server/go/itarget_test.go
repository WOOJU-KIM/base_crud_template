package main

import (
	"encoding/json"
	"strings"
	"testing"
)

// I_TARGET 출처(대입 vs params 상수)에 따른 행 복제 판정 검증.
func itargetRows(t *testing.T, cat, paramsExpr, specsJSON string) []PlanItemRow {
	t.Helper()
	mc := &masterCache{
		Types:    map[string]bool{"FET": true},
		TypePins: map[string][]masterPinDef{"FET": {{Name: "DRAIN", Required: true}, {Name: "GATE", Required: true}}},
		TypeCats: map[string][]string{"FET": {cat}},
		Cats: map[string]masterCatRow{
			cat: {
				CategoryCode: cat,
				AlgorithmID:  "alg1",
				UsePins:      "DRAIN",
				PinMap:       "DRAIN_PIN=DRAIN",
				ParamsExpr:   paramsExpr,
				OutputMap:    "VTLIN_OUT=VTLIN\nVTSAT_OUT=VTSAT",
			},
		},
		Algs: map[string]masterAlgRow{
			"alg1": {AlgorithmID: "alg1", SDKName: "threshold_search_fet8", ParamsDef: "[소자]\nI_TARGET:REAL"},
		},
	}
	d := dutDBRow{
		DutID: "d1", RevID: 1, ModuleName: "M1", DutName: "NFET_01", GrpName: "NOM",
		TypeCode: "FET", Subtype: "DEFAULT", Polarity: "N",
		PinsJSON:     `{"DRAIN":"1","GATE":"2"}`,
		SpecsJSON:    specsJSON,
		SelectedCats: `["` + cat + `"]`,
	}
	return computePlanRowsForDut(d, mc, 1)
}

func resolvedI(t *testing.T, r PlanItemRow) float64 {
	t.Helper()
	var rv map[string]any
	if err := json.Unmarshal([]byte(r.ResolvedValuesJSON), &rv); err != nil {
		t.Fatalf("resolved json: %v", err)
	}
	v, ok := rv["I_TARGET"].(float64)
	if !ok {
		t.Fatalf("I_TARGET missing/not number in %s", r.ResolvedValuesJSON)
	}
	return v
}

func TestITargetParamsConstantTwoValues(t *testing.T) {
	// params 상수 두 값 + spec 없음 → 복제, 값은 토큰 그대로
	rows := itargetRows(t, "VT", "I_TARGET=-10E-9 -100E-9", `{"width":"1.0","length":"0.1"}`)
	if len(rows) != 2 {
		t.Fatalf("expected 2 rows, got %d", len(rows))
	}
	if rows[0].MeasCode != "VT_10E-9" || rows[1].MeasCode != "VT_100E-9" {
		t.Fatalf("meas codes: %s %s", rows[0].MeasCode, rows[1].MeasCode)
	}
	if resolvedI(t, rows[0]) != -1e-8 || resolvedI(t, rows[1]) != -1e-7 {
		t.Fatalf("I_TARGET values: %s %s", rows[0].ResolvedValuesJSON, rows[1].ResolvedValuesJSON)
	}
	if rows[0].ErrCnt != 0 || rows[1].ErrCnt != 0 {
		t.Fatalf("errors: %s %s", rows[0].ErrsJSON, rows[1].ErrsJSON)
	}
	if !strings.Contains(rows[0].OutputsJSON, "VTLIN_10E-9") {
		t.Fatalf("outputs: %s", rows[0].OutputsJSON)
	}
}

func TestITargetParamsConstantConflictWarns(t *testing.T) {
	rows := itargetRows(t, "VT", "I_TARGET=-10E-9 -100E-9",
		`{"width":"1.0","length":"0.1","i_target":"-1E-9 -2E-9"}`)
	if len(rows) != 2 || rows[0].MeasCode != "VT_10E-9" {
		t.Fatalf("params should win: %+v", rows)
	}
	if !strings.Contains(rows[0].WarnsJSON, "params 상수를 우선") {
		t.Fatalf("expected warning, got %s", rows[0].WarnsJSON)
	}
}

func TestITargetParamsSingleConstantNoDup(t *testing.T) {
	rows := itargetRows(t, "VT", "I_TARGET=-10E-9",
		`{"width":"1.0","length":"0.1","i_target":"-1E-9 -2E-9"}`)
	if len(rows) != 1 || rows[0].MeasCode != "VT" || resolvedI(t, rows[0]) != -1e-8 {
		t.Fatalf("expected single row: %+v", rows)
	}
}

func TestITargetExprRefUsesSpec(t *testing.T) {
	rows := itargetRows(t, "VT", "I_TARGET=i_target * width / length",
		`{"width":"1.0","length":"0.1","i_target":"-100E-9 -10E-9"}`)
	if len(rows) != 2 || rows[0].MeasCode != "VT_100E-9" {
		t.Fatalf("expected spec dup: %+v", rows)
	}
	if resolvedI(t, rows[0]) != -1e-6 || resolvedI(t, rows[1]) != -1e-7 {
		t.Fatalf("scaled values: %s %s", rows[0].ResolvedValuesJSON, rows[1].ResolvedValuesJSON)
	}
}

func TestITargetParamsConstantVariantsAndNonVT(t *testing.T) {
	for _, p := range []string{
		`I_TARGET="-10E-9 -100E-9"`,
		"I_TARGET='-10E-9, -100E-9'",
		"I_TARGET=-10E-9; -100E-9",
		"I_TARGET=-10E-9/-100E-9",
	} {
		rows := itargetRows(t, "VT", p, `{"width":"1.0","length":"0.1"}`)
		if len(rows) != 2 || resolvedI(t, rows[0]) != -1e-8 || resolvedI(t, rows[1]) != -1e-7 {
			t.Fatalf("%s: %+v", p, rows)
		}
	}
	rows := itargetRows(t, "VT2", "I_TARGET=-10E-9 -100E-9", `{"width":"1.0","length":"0.1"}`)
	if len(rows) != 2 || rows[0].MeasCode != "VT2_10E-9" {
		t.Fatalf("non-VT params constant: %+v", rows)
	}
}
