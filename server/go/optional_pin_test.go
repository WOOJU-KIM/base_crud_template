package main

import (
	"strings"
	"testing"
)

// Type 옵션 핀은 Category 사용 핀에 있어도 Algorithm·pin_map에 없으면 오류가 아니다.
// 필수 핀의 pin_map 없음 오류는 유지된다.
func optionalPinRows(usePins, pinMap string) []PlanItemRow {
	mc := &masterCache{
		Types: map[string]bool{"FET": true},
		TypePins: map[string][]masterPinDef{"FET": {
			{Name: "DRAIN", Required: true},
			{Name: "GATE", Required: true},
			{Name: "BODY", Required: false},
		}},
		TypeCats: map[string][]string{"FET": {"CAT"}},
		Cats: map[string]masterCatRow{
			"CAT": {
				CategoryCode: "CAT",
				AlgorithmID:  "alg1",
				UsePins:      usePins,
				PinMap:       pinMap,
				ParamsExpr:   "XYZ=2",
				OutputMap:    "OUT_KEY=OUT",
			},
		},
		Algs: map[string]masterAlgRow{
			"alg1": {AlgorithmID: "alg1", SDKName: "alg1", ParamsDef: "[테스트]\nXYZ:REAL"},
		},
	}
	d := dutDBRow{
		DutID: "d1", RevID: 1, ModuleName: "M1", DutName: "NFET_01", GrpName: "NOM",
		TypeCode: "FET", Subtype: "DEFAULT", Polarity: "N",
		PinsJSON:     `{"DRAIN":"1","GATE":"2"}`,
		SpecsJSON:    `{}`,
		SelectedCats: `["CAT"]`,
	}
	return computePlanRowsForDut(d, mc, 1)
}

func TestOptionalPinWithoutPinMapIsNotError(t *testing.T) {
	rows := optionalPinRows("DRAIN,GATE,BODY", "DRAIN_PIN=DRAIN\nGATE_PIN=GATE")
	if len(rows) != 1 || rows[0].ErrCnt != 0 {
		t.Fatalf("expected no error for optional pin without pin_map: %+v", rows)
	}
}

func TestRequiredPinWithoutPinMapIsError(t *testing.T) {
	rows := optionalPinRows("DRAIN,GATE,BODY", "DRAIN_PIN=DRAIN")
	if len(rows) != 1 || rows[0].ErrCnt == 0 ||
		!strings.Contains(rows[0].ErrsJSON, "핀 맵핑 없음: GATE") {
		t.Fatalf("expected required pin_map error: %+v", rows)
	}
	if strings.Contains(rows[0].ErrsJSON, "핀 맵핑 없음: BODY") {
		t.Fatalf("optional pin must not raise pin_map error: %s", rows[0].ErrsJSON)
	}
}
