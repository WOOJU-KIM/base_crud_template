package main

import (
	"encoding/json"
	"strings"
	"testing"
)

// Algorithm 타입이 REAL이어도 self 참조 형식
// self."카테고리"[i_target=숫자].출력핀 (i_target이 없으면
// self."카테고리".출력핀) 을 만족하면 통과하고, 최종 Test Plan을 만들 때
// 같은 모듈·DUT·그룹·타입 안에서 참조 카테고리 행을 찾아 i_target이
// 같은 행의, 점 뒤 출력핀이 매칭되는 item_out으로 치환한다.
// 치환 결과는 item_out에 언더바 그룹을 붙인 `DUT~출력_그룹` 형태이며
// 그룹이 DEFAULT여도 `_DEFAULT`가 붙는다.
// 매칭되는 행이 없으면 오류로 잡지 않고 원문 그대로 통과시킨다.
// 없는 카테고리명만 오류다.
func selfRefMaster(paramsExpr string) *masterCache {
	return &masterCache{
		Types:    map[string]bool{"FET": true},
		TypePins: map[string][]masterPinDef{"FET": {{Name: "DRAIN", Required: true}}},
		TypeCats: map[string][]string{"FET": {"VT", "IDSAT", "VBD", "SS"}, "BJT": {"OTHER"}},
		Cats: map[string]masterCatRow{
			"VT": {
				CategoryCode: "VT",
				AlgorithmID:  "alg1",
				UsePins:      "DRAIN",
				PinMap:       "DRAIN_PIN=DRAIN",
				ParamsExpr:   paramsExpr,
				OutputMap:    "VT_LIN=VTLIN\nVT_SAT=VTSAT",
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
			"SS": {
				CategoryCode: "SS",
				AlgorithmID:  "alg1",
				UsePins:      "DRAIN",
				PinMap:       "DRAIN_PIN=DRAIN",
				ParamsExpr:   paramsExpr,
				OutputMap:    "IS1=IS1",
			},
		},
		Algs: map[string]masterAlgRow{
			"alg1": {AlgorithmID: "alg1", SDKName: "alg1", ParamsDef: "[테스트]\nVT_REF:REAL\nVSTART:REAL"},
		},
	}
}

func selfRefRows(t *testing.T, paramsExpr string) []PlanItemRow {
	t.Helper()
	return selfRefRowsWithSpecs(t, paramsExpr, `{"i_target":"100E-9"}`)
}

func selfRefRowsWithSpecs(t *testing.T, paramsExpr string, specsJSON string) []PlanItemRow {
	t.Helper()
	mc := selfRefMaster(paramsExpr)
	d := dutDBRow{
		DutID: "d1", RevID: 1, ModuleName: "M1", DutName: "NFET_01", GrpName: "NOM",
		TypeCode: "FET", Subtype: "DEFAULT", Polarity: "N",
		PinsJSON:     `{"DRAIN":"1"}`,
		SpecsJSON:    specsJSON,
		SelectedCats: `["VT","IDSAT","VBD"]`,
	}
	rows := computePlanRowsForDut(d, mc, 1)
	return resolveSelfRefsInPlanRows(rows, []dutDBRow{d}, mc)
}

func selfRefVtRow(t *testing.T, rows []PlanItemRow) PlanItemRow {
	t.Helper()
	for _, r := range rows {
		if r.MeasCode == "VT" {
			return r
		}
	}
	t.Fatalf("VT row not found: %+v", rows)
	return PlanItemRow{}
}

func selfRefResolved(t *testing.T, row PlanItemRow) map[string]any {
	t.Helper()
	var rv map[string]any
	if err := json.Unmarshal([]byte(row.ResolvedValuesJSON), &rv); err != nil {
		t.Fatalf("resolved json: %v", err)
	}
	return rv
}

func TestSelfRefRealParamResolvesToItemOut(t *testing.T) {
	for _, tc := range []struct {
		expr string
		want string
	}{
		{"VT_REF=self.VT[i_target=100E-9].VTLIN", "NFET_01~VTLIN_NOM"},
		{`VT_REF=self."VT"[i_target=100E-9].VTLIN`, "NFET_01~VTLIN_NOM"},
		{"VT_REF=self.VT[i_target=1e-7].VTSAT", "NFET_01~VTSAT_NOM"},
		{"VT_REF=self.VT.VTLIN", "NFET_01~VTLIN_NOM"},
		{`VT_REF=self."VT".VTLIN`, "NFET_01~VTLIN_NOM"},
		{"VT_REF=self.IDSAT[i_target=100E-9].IDSAT_OUT", "NFET_01~IDSAT_OUT_NOM"},
		{"VT_REF=self.IDSAT.IDSAT_OUT", "NFET_01~IDSAT_OUT_NOM"},
	} {
		row := selfRefVtRow(t, selfRefRows(t, tc.expr))
		if row.ErrCnt != 0 {
			t.Fatalf("expected no errors for %q: %s", tc.expr, row.ErrsJSON)
		}
		if got := selfRefResolved(t, row)["VT_REF"]; got != tc.want {
			t.Fatalf("VT_REF not resolved for %q: got %v want %v", tc.expr, got, tc.want)
		}
	}
}

// 매칭되는 행이 없어도 오류가 아니다: i_target 불일치, 같은 타입에 없는
// 카테고리, output_map 오른쪽 값이 아닌 출력핀이면 원문 그대로 통과한다.
func TestSelfRefNoMatchingRowPassesThrough(t *testing.T) {
	for _, expr := range []string{
		"VT_REF=self.VT[i_target=-1.5e-7].VTLIN",
		"VT_REF=self.VT[i_target=10E-9].VTLIN",
		"VT_REF=self.VT[i_target=100E-9].VTSAT",
		"VT_REF=self.OTHER.OTHER_OUT",
		"VT_REF=self.OTHER[i_target=100E-9].ANY_OUT",
		"VT_REF=self.IDSAT[i_target=100E-9].NO_SUCH_OUT",
		"VT_REF=self.VT.VT_LIN",
	} {
		row := selfRefVtRow(t, selfRefRows(t, expr))
		if row.ErrCnt != 0 {
			t.Fatalf("expected no errors for %q: %s", expr, row.ErrsJSON)
		}
		want := strings.TrimPrefix(expr, "VT_REF=")
		// VTSAT는 매칭되는 행이 있어 치환된다.
		if expr == "VT_REF=self.VT[i_target=100E-9].VTSAT" {
			want = "NFET_01~VTSAT_NOM"
		}
		if got := selfRefResolved(t, row)["VT_REF"]; got != want {
			t.Fatalf("VT_REF should pass through for %q: got %v want %v", expr, got, want)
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
		row := selfRefVtRow(t, selfRefRows(t, expr))
		if row.ErrCnt == 0 {
			t.Fatalf("expected error row for %q: %+v", expr, row)
		}
		if !strings.Contains(row.ErrsJSON, "self 참조 형식 오류") {
			t.Fatalf("error should be self ref format error for %q: %s", expr, row.ErrsJSON)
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
		row := selfRefVtRow(t, selfRefRows(t, tc.expr))
		if row.ErrCnt == 0 {
			t.Fatalf("expected error row for %q: %+v", tc.expr, row)
		}
		if !strings.Contains(row.ErrsJSON, tc.want) {
			t.Fatalf("error should contain %q for %q: %s", tc.want, tc.expr, row.ErrsJSON)
		}
	}
}

// 스펙값 경유: Category params VSTART=vstart + 스펙 vstart=self.VBD.BV도
// REAL이어도 통과하고 item_out으로 치환된다.
func TestSelfRefViaSpecValueResolves(t *testing.T) {
	for _, tc := range []struct {
		params string
		specs  string
		want   string
	}{
		{"VSTART=vstart", `{"i_target":"100E-9","vstart":"self.VBD.BV"}`, "NFET_01~BV_NOM"},
		{"VSTART=vstart", `{"i_target":"100E-9","vstart":"self.VBD[i_target=100E-9].BV"}`, "NFET_01~BV_NOM"},
		{"VSTART=VSTART", `{"i_target":"100E-9","vstart":"self.VBD.BV"}`, "NFET_01~BV_NOM"},
		// 변수 연결 경로: params에 VSTART 줄이 없어도 스펙값 self 참조가 연결된다.
		{"VT_REF=1", `{"i_target":"100E-9","vstart":"self.VBD.BV"}`, "NFET_01~BV_NOM"},
	} {
		row := selfRefVtRow(t, selfRefRowsWithSpecs(t, tc.params, tc.specs))
		if row.ErrCnt != 0 {
			t.Fatalf("expected no errors for %q %q: %s", tc.params, tc.specs, row.ErrsJSON)
		}
		if got := selfRefResolved(t, row)["VSTART"]; got != tc.want {
			t.Fatalf("VSTART not resolved for %q %q: got %v want %v", tc.params, tc.specs, got, tc.want)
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
		{"VSTART=vstart", `{"i_target":"100E-9","vstart":"self.MISSING.BV"}`, "카테고리 'MISSING'가 기준정보에 없음"},
		{"VSTART=vstart", `{"i_target":"100E-9","vstart":"self.VBD"}`, "self 참조 형식 오류"},
		{"VT_REF=1", `{"i_target":"100E-9","vstart":"self.MISSING.BV"}`, "카테고리 'MISSING'가 기준정보에 없음"},
		{"VT_REF=1", `{"i_target":"100E-9","vstart":"self.VBD"}`, "self 참조 형식 오류"},
	} {
		row := selfRefVtRow(t, selfRefRowsWithSpecs(t, tc.params, tc.specs))
		if row.ErrCnt == 0 {
			t.Fatalf("expected error row for %q %q: %+v", tc.params, tc.specs, row)
		}
		if !strings.Contains(row.ErrsJSON, tc.want) {
			t.Fatalf("error should contain %q for %q %q: %s", tc.want, tc.params, tc.specs, row.ErrsJSON)
		}
	}
}

// 같은 모듈·DUT·그룹·타입이지만 DUT 행이 나뉜 경우에도, i_target이
// 같은 VT 행을 다른 DUT 행에서 찾아가 치환한다.
func TestSelfRefResolvesAcrossDutRowsByITarget(t *testing.T) {
	mc := selfRefMaster("VT_REF=self.VT[i_target=100E-9].VTLIN")
	target := dutDBRow{
		DutID: "d-target", RevID: 1, ModuleName: "M1", DutName: "NFET_01", GrpName: "NOM",
		TypeCode: "FET", Subtype: "DEFAULT", Polarity: "N",
		PinsJSON:     `{"DRAIN":"1"}`,
		SpecsJSON:    `{"i_target":"100E-9"}`,
		SelectedCats: `["VT"]`,
	}
	// VT 카테고리 params에도 같은 참조가 들어 있어 자기 행으로도 매칭된다.
	// 참조 행(SS)만 있는 DUT 행에서는 다른 DUT 행의 VT를 찾아야 한다.
	ref := dutDBRow{
		DutID: "d-ref", RevID: 1, ModuleName: "M1", DutName: "NFET_01", GrpName: "NOM",
		TypeCode: "FET", Subtype: "DEFAULT", Polarity: "N",
		PinsJSON:     `{"DRAIN":"1"}`,
		SpecsJSON:    `{"i_target":"10E-9"}`,
		SelectedCats: `["SS"]`,
	}
	duts := []dutDBRow{target, ref}
	var rows []PlanItemRow
	seq := 1
	for _, d := range duts {
		prows := computePlanRowsForDut(d, mc, seq)
		rows = append(rows, prows...)
		seq += len(prows)
	}
	rows = resolveSelfRefsInPlanRows(rows, duts, mc)
	for _, r := range rows {
		if r.ErrCnt != 0 {
			t.Fatalf("expected no errors: %s %+v", r.ErrsJSON, r)
		}
		if got := selfRefResolved(t, r)["VT_REF"]; got != "NFET_01~VTLIN_NOM" {
			t.Fatalf("VT_REF not resolved across DUT rows: %v", got)
		}
	}
}

// 그룹이 DEFAULT여도 치환 결과에는 _DEFAULT가 붙는다.
func TestSelfRefDefaultGroupSuffix(t *testing.T) {
	mc := selfRefMaster("VT_REF=self.VT[i_target=100E-9].VTLIN")
	d := dutDBRow{
		DutID: "d1", RevID: 1, ModuleName: "M1", DutName: "TPL033_1FET_RP_PD", GrpName: "DEFAULT",
		TypeCode: "FET", Subtype: "DEFAULT", Polarity: "N",
		PinsJSON:     `{"DRAIN":"1"}`,
		SpecsJSON:    `{"i_target":"100E-9"}`,
		SelectedCats: `["VT"]`,
	}
	rows := resolveSelfRefsInPlanRows(computePlanRowsForDut(d, mc, 1), []dutDBRow{d}, mc)
	row := selfRefVtRow(t, rows)
	if row.ErrCnt != 0 {
		t.Fatalf("expected no errors: %s", row.ErrsJSON)
	}
	if got := selfRefResolved(t, row)["VT_REF"]; got != "TPL033_1FET_RP_PD~VTLIN_DEFAULT" {
		t.Fatalf("VT_REF should carry _DEFAULT suffix: %v", got)
	}
}
