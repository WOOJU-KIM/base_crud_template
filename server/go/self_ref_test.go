package main

import (
	"encoding/json"
	"strings"
	"testing"
)

// Algorithm 타입이 REAL이어도 self 참조 형식
// self."카테고리"[i_target=숫자].출력핀 (i_target이 없으면
// self."카테고리".출력핀) 을 만족하면 형식만 검사하고
// 원문 그대로 통과한다. 출력핀은 output_map 오른쪽 값(VTLIN 등)이다.
func selfRefRows(t *testing.T, paramsExpr string) []PlanItemRow {
	t.Helper()
	mc := &masterCache{
		Types:    map[string]bool{"FET": true},
		TypePins: map[string][]masterPinDef{"FET": {{Name: "DRAIN", Required: true}}},
		TypeCats: map[string][]string{"FET": {"VT"}},
		Cats: map[string]masterCatRow{
			"VT": {
				CategoryCode: "VT",
				AlgorithmID:  "alg1",
				UsePins:      "DRAIN",
				PinMap:       "DRAIN_PIN=DRAIN",
				ParamsExpr:   paramsExpr,
				OutputMap:    "VT_LIN=VTLIN",
			},
		},
		Algs: map[string]masterAlgRow{
			"alg1": {AlgorithmID: "alg1", SDKName: "alg1", ParamsDef: "[테스트]\nVT_REF:REAL"},
		},
	}
	d := dutDBRow{
		DutID: "d1", RevID: 1, ModuleName: "M1", DutName: "NFET_01", GrpName: "NOM",
		TypeCode: "FET", Subtype: "DEFAULT", Polarity: "N",
		PinsJSON:     `{"DRAIN":"1"}`,
		SpecsJSON:    `{}`,
		SelectedCats: `["VT"]`,
	}
	return computePlanRowsForDut(d, mc, 1)
}

func TestSelfRefRealParamPasses(t *testing.T) {
	for _, expr := range []string{
		"VT_REF=self.VT[i_target=100E-9].VTLIN",
		`VT_REF=self."VT"[i_target=100E-9].VTLIN`,
		"VT_REF=self.VT[i_target=-1.5e-7].VTLIN",
		"VT_REF=self.VT.VTLIN",
		`VT_REF=self."VT".VTLIN`,
	} {
		rows := selfRefRows(t, expr)
		if len(rows) != 1 || rows[0].ErrCnt != 0 {
			t.Fatalf("expected 1 row no errors for %q: %+v", expr, rows)
		}
		var rv map[string]any
		if err := json.Unmarshal([]byte(rows[0].ResolvedValuesJSON), &rv); err != nil {
			t.Fatalf("resolved json: %v", err)
		}
		want := strings.TrimPrefix(expr, "VT_REF=")
		if rv["VT_REF"] != want {
			t.Fatalf("VT_REF not passed through for %q: %v", expr, rv["VT_REF"])
		}
	}
}

func TestSelfRefMalformedIsError(t *testing.T) {
	for _, expr := range []string{
		"VT_REF=self.VT",
		"VT_REF=self.VT[].VTLIN",
		"VT_REF=self.VT[i_target=abc].VTLIN",
		"VT_REF=self.VT[i_target=100E-9]",
		"VT_REF=self.[i_target=100E-9].VTLIN",
	} {
		rows := selfRefRows(t, expr)
		if len(rows) != 1 || rows[0].ErrCnt == 0 {
			t.Fatalf("expected error row for %q: %+v", expr, rows)
		}
		if !strings.Contains(rows[0].ErrsJSON, "self 참조 형식 오류") {
			t.Fatalf("error should be self ref format error for %q: %s", expr, rows[0].ErrsJSON)
		}
	}
}
