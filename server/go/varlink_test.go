package main

import (
	"encoding/json"
	"testing"
)

// Algorithm 파라미터 ABC:REAL와 Test Plan 스펙 abc=1의 이름 기반 자동 연결 검증.
func varLinkRows(t *testing.T, paramsExpr string) []PlanItemRow {
	t.Helper()
	mc := &masterCache{
		Types:    map[string]bool{"FET": true},
		TypePins: map[string][]masterPinDef{"FET": {{Name: "DRAIN", Required: true}}},
		TypeCats: map[string][]string{"FET": {"CAT"}},
		Cats: map[string]masterCatRow{
			"CAT": {
				CategoryCode: "CAT",
				AlgorithmID:  "alg1",
				UsePins:      "DRAIN",
				PinMap:       "DRAIN_PIN=DRAIN",
				ParamsExpr:   paramsExpr,
				OutputMap:    "OUT_KEY=OUT",
			},
		},
		Algs: map[string]masterAlgRow{
			"alg1": {AlgorithmID: "alg1", SDKName: "alg1", ParamsDef: "[테스트]\nABC:REAL"},
		},
	}
	d := dutDBRow{
		DutID: "d1", RevID: 1, ModuleName: "M1", DutName: "NFET_01", GrpName: "NOM",
		TypeCode: "FET", Subtype: "DEFAULT", Polarity: "N",
		PinsJSON:     `{"DRAIN":"1"}`,
		SpecsJSON:    `{"abc":"1"}`,
		SelectedCats: `["CAT"]`,
	}
	return computePlanRowsForDut(d, mc, 1)
}

func resolvedABC(t *testing.T, r PlanItemRow) float64 {
	t.Helper()
	var rv map[string]any
	if err := json.Unmarshal([]byte(r.ResolvedValuesJSON), &rv); err != nil {
		t.Fatalf("resolved json: %v", err)
	}
	v, ok := rv["ABC"].(float64)
	if !ok {
		t.Fatalf("ABC missing/not number in %s", r.ResolvedValuesJSON)
	}
	return v
}

func TestVarLinkAutoConnectsCaseInsensitiveSpec(t *testing.T) {
	rows := varLinkRows(t, "XYZ=2")
	if len(rows) != 1 || resolvedABC(t, rows[0]) != 1 || rows[0].ErrCnt != 0 {
		t.Fatalf("expected ABC=1 without params line: %+v", rows)
	}
}

func TestVarLinkExplicitParamsWins(t *testing.T) {
	rows := varLinkRows(t, "ABC=abc*10")
	if len(rows) != 1 || resolvedABC(t, rows[0]) != 10 || rows[0].ErrCnt != 0 {
		t.Fatalf("expected explicit params ABC=10: %+v", rows)
	}
}
