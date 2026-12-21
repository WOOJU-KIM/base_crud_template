package main

import (
	"encoding/json"
	"strings"
	"testing"
)

// Algorithm 타입이 REAL이어도 self 참조 형식
// self."카테고리"[i_target=숫자].출력핀 (i_target이 없으면
// self."카테고리".출력핀) 을 만족하면 원문 그대로 통과한다.
// 참조 카테고리는 기준정보에 존재하는 카테고리명이면 된다. 같은 Type
// 소속 여부와 출력핀 실존 여부는 검사하지 않는다.
func selfRefRows(t *testing.T, paramsExpr string) []PlanItemRow {
	t.Helper()
	return selfRefRowsWithSpecs(t, paramsExpr, `{}`)
}

func selfRefRowsWithSpecs(t *testing.T, paramsExpr string, specsJSON string) []PlanItemRow {
	t.Helper()
	mc := &masterCache{
		Types:    map[string]bool{"FET": true},
		TypePins: map[string][]masterPinDef{"FET": {{Name: "DRAIN", Required: true}}},
		TypeCats: map[string][]string{"FET": {"VT", "IDSAT"}, "BJT": {"OTHER"}},
		Cats: map[string]masterCatRow{
			"VT": {
				CategoryCode: "VT",
				AlgorithmID:  "alg1",
				UsePins:      "DRAIN",
				PinMap:       "DRAIN_PIN=DRAIN",
				ParamsExpr:   paramsExpr,
				OutputMap:    "VT_LIN=VTLIN",
			},
			"IDSAT": {
				CategoryCode: "IDSAT",
				AlgorithmID:  "alg1",
				UsePins:      "DRAIN",
				PinMap:       "DRAIN_PIN=DRAIN",
				OutputMap:    "ID_SAT=IDSAT_OUT",
			},
			"OTHER": {
				CategoryCode: "OTHER",
				AlgorithmID:  "alg1",
				UsePins:      "DRAIN",
				PinMap:       "DRAIN_PIN=DRAIN",
				OutputMap:    "OTHER_OUT=OTHER_OUT",
			},
			"VBD": {
				CategoryCode: "VBD",
				AlgorithmID:  "alg1",
				UsePins:      "DRAIN",
				PinMap:       "DRAIN_PIN=DRAIN",
				OutputMap:    "BV_OUT=BV",
			},
		},
		Algs: map[string]masterAlgRow{
			"alg1": {AlgorithmID: "alg1", SDKName: "alg1", ParamsDef: "[테스트]\nVT_REF:REAL\nVSTART:REAL"},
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

func TestSelfRefRealParamPasses(t *testing.T) {
	for _, expr := range []string{
		"VT_REF=self.VT[i_target=100E-9].VTLIN",
		`VT_REF=self."VT"[i_target=100E-9].VTLIN`,
		"VT_REF=self.VT[i_target=-1.5e-7].VTLIN",
		"VT_REF=self.VT.VTLIN",
		`VT_REF=self."VT".VTLIN`,
		"VT_REF=self.IDSAT[i_target=100E-9].IDSAT_OUT",
		"VT_REF=self.IDSAT.IDSAT_OUT",
		"VT_REF=self.OTHER.OTHER_OUT",
		"VT_REF=self.OTHER[i_target=100E-9].ANY_OUT",
		"VT_REF=self.IDSAT[i_target=100E-9].NO_SUCH_OUT",
		"VT_REF=self.VT.VT_LIN",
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

func TestSelfRefTargetMustBeKnownCategory(t *testing.T) {
	for _, tc := range []struct {
		expr string
		want string
	}{
		{"VT_REF=self.MISSING.MISSING_OUT", "카테고리 'MISSING'가 기준정보에 없음"},
		{"VT_REF=self.MISSING[i_target=100E-9].MISSING_OUT", "카테고리 'MISSING'가 기준정보에 없음"},
	} {
		rows := selfRefRows(t, tc.expr)
		if len(rows) != 1 || rows[0].ErrCnt == 0 {
			t.Fatalf("expected error row for %q: %+v", tc.expr, rows)
		}
		if !strings.Contains(rows[0].ErrsJSON, tc.want) {
			t.Fatalf("error should contain %q for %q: %s", tc.want, tc.expr, rows[0].ErrsJSON)
		}
	}
}

// 스펙값 경유: Category params VSTART=vstart + 스펙 vstart=self.VBD.BV도
// REAL이어도 원문 그대로 통과한다.
func TestSelfRefViaSpecValuePasses(t *testing.T) {
	for _, tc := range []struct {
		params string
		specs  string
		want   string
	}{
		{"VSTART=vstart", `{"vstart":"self.VBD.BV"}`, "self.VBD.BV"},
		{"VSTART=vstart", `{"vstart":"self.VBD[i_target=100E-9].BV"}`, "self.VBD[i_target=100E-9].BV"},
		{"VSTART=VSTART", `{"vstart":"self.VBD.BV"}`, "self.VBD.BV"},
		// 변수 연결 경로: params에 VSTART 줄이 없어도 스펙값 self 참조가 연결된다.
		{"VT_REF=1", `{"vstart":"self.VBD.BV"}`, "self.VBD.BV"},
	} {
		rows := selfRefRowsWithSpecs(t, tc.params, tc.specs)
		if len(rows) != 1 || rows[0].ErrCnt != 0 {
			t.Fatalf("expected 1 row no errors for %q %q: %+v", tc.params, tc.specs, rows)
		}
		var rv map[string]any
		if err := json.Unmarshal([]byte(rows[0].ResolvedValuesJSON), &rv); err != nil {
			t.Fatalf("resolved json: %v", err)
		}
		if rv["VSTART"] != tc.want {
			t.Fatalf("VSTART not passed through for %q %q: %v", tc.params, tc.specs, rv["VSTART"])
		}
	}
}

// 스펙값 경유에서도 없는 카테고리명·형식 오류는 오류로 잡힌다.
// 변수 연결 경로에서도 조용히 누락되지 않는다.
func TestSelfRefViaSpecValueErrors(t *testing.T) {
	for _, tc := range []struct {
		params string
		specs  string
		want   string
	}{
		{"VSTART=vstart", `{"vstart":"self.MISSING.BV"}`, "카테고리 'MISSING'가 기준정보에 없음"},
		{"VSTART=vstart", `{"vstart":"self.VBD"}`, "self 참조 형식 오류"},
		{"VT_REF=1", `{"vstart":"self.MISSING.BV"}`, "카테고리 'MISSING'가 기준정보에 없음"},
		{"VT_REF=1", `{"vstart":"self.VBD"}`, "self 참조 형식 오류"},
	} {
		rows := selfRefRowsWithSpecs(t, tc.params, tc.specs)
		if len(rows) != 1 || rows[0].ErrCnt == 0 {
			t.Fatalf("expected error row for %q %q: %+v", tc.params, tc.specs, rows)
		}
		if !strings.Contains(rows[0].ErrsJSON, tc.want) {
			t.Fatalf("error should contain %q for %q %q: %s", tc.want, tc.params, tc.specs, rows[0].ErrsJSON)
		}
	}
}
