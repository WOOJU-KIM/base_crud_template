package main

import (
	"encoding/json"
	"strings"
	"testing"
)

// STRING 파라미터 값 안의 변수명(required_specs)이 Test Plan 스펙값으로
// 치환되는지 검증. 따옴표 안 형식(토큰 순서·개수)은 유지하고 소문자
// 변수 토큰만 교체하며 숫자 토큰은 그대로 둔다.
// 예: GEOMETRY="width 0 length 0 num" + width=0.14, length=33, num=0.11
// → "0.14 0 33 0 0.11"(5개 토큰 유지), 단독 변수 vdd → 스펙값.
func stringParamRows(t *testing.T, specsJSON string) []PlanItemRow {
	t.Helper()
	mc := &masterCache{
		Types:    map[string]bool{"FET": true},
		TypePins: map[string][]masterPinDef{"FET": {{Name: "DRAIN", Required: true}}},
		TypeCats: map[string][]string{"FET": {"VT"}},
		Cats: map[string]masterCatRow{
			"VT": {
				CategoryCode:  "VT",
				AlgorithmID:   "alg1",
				UsePins:       "DRAIN",
				RequiredSpecs: "width, length, num, vdd",
				PinMap:        "DRAIN_PIN=DRAIN",
				ParamsExpr:    "GEOMETRY=\"width 0 length 0 num\"\nBIAS=vdd",
				OutputMap:     "VT_LIN=VTLIN",
			},
		},
		Algs: map[string]masterAlgRow{
			"alg1": {AlgorithmID: "alg1", SDKName: "alg1", ParamsDef: "[테스트]\nGEOMETRY:STRING\nBIAS:STRING"},
		},
	}
	d := dutDBRow{
		DutID: "d1", RevID: 1, ModuleName: "M1", DutName: "NFET_01", GrpName: "NOM",
		TypeCode: "FET", Subtype: "DEFAULT", Polarity: "N",
		PinsJSON:     `{"DRAIN":"1"}`,
		SpecsJSON:    specsJSON,
		SelectedCats: `["VT"]`,
	}
	return computePlanRowsForDut(d, mc, 1)
}

func TestStringParamVarsSubstituted(t *testing.T) {
	rows := stringParamRows(t, `{"width":"0.14","length":"33","num":"0.11","vdd":"1.8"}`)
	if len(rows) != 1 || rows[0].ErrCnt != 0 {
		t.Fatalf("expected 1 row no errors: %+v", rows)
	}
	var rv map[string]any
	if err := json.Unmarshal([]byte(rows[0].ResolvedValuesJSON), &rv); err != nil {
		t.Fatalf("resolved json: %v", err)
	}
	if rv["GEOMETRY"] != `"0.14 0 33 0 0.11"` {
		t.Fatalf("GEOMETRY not substituted: %v", rv["GEOMETRY"])
	}
	if rv["BIAS"] != "1.8" {
		t.Fatalf("BIAS not substituted: %v", rv["BIAS"])
	}
}

func TestStringParamVarsMissingSpecIsError(t *testing.T) {
	rows := stringParamRows(t, `{"width":"10","length":"0.1","vdd":"1.8"}`)
	if len(rows) != 1 || rows[0].ErrCnt == 0 {
		t.Fatalf("expected error row: %+v", rows)
	}
	if !strings.Contains(rows[0].ErrsJSON, "num") {
		t.Fatalf("error should name missing spec num: %s", rows[0].ErrsJSON)
	}
	if strings.Contains(rows[0].ResolvedValuesJSON, "width 0") {
		t.Fatalf("raw template must not be exported: %s", rows[0].ResolvedValuesJSON)
	}
}
