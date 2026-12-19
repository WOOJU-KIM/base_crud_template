package main

import (
	"strings"
	"testing"
)

// i_target 두 값은 행 복제 없이 원래대로 계산 실패 오류로 잡힌다.
func TestITargetTwoValuesError(t *testing.T) {
	mc := &masterCache{
		Types:    map[string]bool{"FET": true},
		TypePins: map[string][]masterPinDef{"FET": {{Name: "DRAIN", Required: true}, {Name: "GATE", Required: true}}},
		TypeCats: map[string][]string{"FET": {"VT"}},
		Cats: map[string]masterCatRow{
			"VT": {
				CategoryCode: "VT",
				AlgorithmID:  "alg1",
				UsePins:      "DRAIN",
				PinMap:       "DRAIN_PIN=DRAIN",
				ParamsExpr:   "I_TARGET=i_target * width / length",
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
		SpecsJSON:    `{"width":"1.0","length":"0.1","i_target":"-100E-9 -10E-9"}`,
		SelectedCats: `["VT"]`,
	}
	rows := computePlanRowsForDut(d, mc, 1)
	if len(rows) != 1 || rows[0].MeasCode != "VT" {
		t.Fatalf("expected single VT row without duplication: %+v", rows)
	}
	if rows[0].ErrCnt == 0 || !strings.Contains(rows[0].ErrsJSON, "인자 계산 실패") {
		t.Fatalf("expected calculation error, got %s", rows[0].ErrsJSON)
	}
	if strings.Contains(rows[0].OutputsJSON, "100E-9") || strings.Contains(rows[0].OutputsJSON, "10E-9") {
		t.Fatalf("outputs must not carry i_target suffixes: %s", rows[0].OutputsJSON)
	}
}

func TestITargetParamsConstantTwoValuesError(t *testing.T) {
	mc := &masterCache{
		Types:    map[string]bool{"FET": true},
		TypePins: map[string][]masterPinDef{"FET": {{Name: "DRAIN", Required: true}}},
		TypeCats: map[string][]string{"FET": {"VT"}},
		Cats: map[string]masterCatRow{
			"VT": {
				CategoryCode: "VT", AlgorithmID: "alg1", UsePins: "DRAIN",
				PinMap: "DRAIN_PIN=DRAIN", ParamsExpr: "I_TARGET=-10E-9 -100E-9",
				OutputMap: "VTLIN_OUT=VTLIN",
			},
		},
		Algs: map[string]masterAlgRow{
			"alg1": {AlgorithmID: "alg1", SDKName: "threshold_search_fet8", ParamsDef: "[소자]\nI_TARGET:REAL"},
		},
	}
	d := dutDBRow{
		DutID: "d1", RevID: 1, ModuleName: "M1", DutName: "NFET_01", GrpName: "NOM",
		TypeCode: "FET", Subtype: "DEFAULT", Polarity: "N",
		PinsJSON: `{"DRAIN":"1"}`, SpecsJSON: `{"width":"1.0","length":"0.1"}`,
		SelectedCats: `["VT"]`,
	}
	rows := computePlanRowsForDut(d, mc, 1)
	if len(rows) != 1 || rows[0].MeasCode != "VT" || rows[0].ErrCnt == 0 ||
		!strings.Contains(rows[0].ErrsJSON, "두 값 입력은 허용되지 않음") {
		t.Fatalf("expected params constant two-values error: %+v", rows)
	}
}
