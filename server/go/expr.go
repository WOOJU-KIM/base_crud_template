package main

import (
	"fmt"
	"math"
	"regexp"
	"strconv"
	"strings"
	"unicode"
)

var (
	validPinRe = regexp.MustCompile(`^[0-9]+([ _][0-9]+)*$`)
	identRe    = regexp.MustCompile(`^[A-Za-z_][A-Za-z0-9_]*$`)
	ptypeRe    = regexp.MustCompile(`\b(REAL_LIST|REAL|INTEGER|NUM_STRING|STRING)\b`)
	domainRe   = regexp.MustCompile(`(?i)\b(device|test)\b`)
	twoNumRe   = regexp.MustCompile(`^\s*[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?\s+[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?\s*$`)
	// self 참조 형식: self."카테고리"[i_target=숫자].출력핀
	// i_target이 없으면 대괄호 없이 self."카테고리".출력핀도 허용한다.
	// 카테고리는 쌍따옴표 유·무 모두 허용하고, 출력핀은 output_map
	// 오른쪽 값(VTLIN 등)을 쓴다. 최종 Test Plan을 만들 때 같은
	// 모듈·DUT·그룹·타입 안에서 참조 카테고리 행을 찾고, i_target이
	// 있으면 그 값이 같은 행을 골라, 점 뒤 출력핀이 매칭되는 row의
	// item_out에 언더바 그룹을 붙인 값으로 치환한다
	// (resolveSelfRefsInPlanRows). 즉 `DUT~출력_그룹` 형태이며 그룹이
	// DEFAULT여도 `_DEFAULT`가 붙는다 (예: TPL033_1FET_RP_PD~VTLIN_DEFAULT).
	// 프론트 engine.ts SELF_REF_RE와 같은 규칙.
	selfRefRe = regexp.MustCompile(`^self\.("[^"]+"|[A-Za-z_][A-Za-z0-9_]*)(?:\[i_target=([+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)\])?\.([A-Za-z_][A-Za-z0-9_]*)$`)
)

// isSelfRefExpr는 값이 self. 참조로 시작하는지 본다. Algorithm 타입이
// REAL이어도 self 참조 형식을 만족하면 숫자 평가를 건너뛰고 통과시킨다
// (다른 측정값을 가져다 쓰는 참조). 실제 item_out 치환은 모든 행을
// 만든 뒤 resolveSelfRefsInPlanRows에서 한다.
func isSelfRefExpr(expr string) bool {
	return strings.HasPrefix(strings.TrimSpace(expr), "self.")
}

// validateSelfRef는 self 참조 형식을 검사하고, 참조 카테고리가
// 기준정보에 있으면 원문을 반환한다. 실패하면 오류 문구를 반환한다.
// 프론트 engine.ts validateSelfRef와 같은 규칙.
func validateSelfRef(ref string, categoryExists func(string) bool) (string, string) {
	trimmed := strings.TrimSpace(ref)
	refCategory, _, _, _, ok := parseSelfRef(trimmed)
	if !ok {
		return "", `self 참조 형식 오류: self."카테고리"[i_target=숫자].출력핀 또는 self."카테고리".출력핀 형식이어야 함`
	}
	if !categoryExists(refCategory) {
		return "", fmt.Sprintf("self 참조 오류: 카테고리 '%s'가 기준정보에 없음", refCategory)
	}
	return trimmed, ""
}

// selfRefFromSpecVar는 params 식이 단일 스펙 변수이고 그 스펙값이
// self 참조이면 그 값을 반환한다.
// 예: Category params VSTART=vstart + 스펙 vstart=self.VBD.BV
// 스펙 이름은 대소문자를 구분하지 않는다 (변수 연결과 같은 규칙).
func selfRefFromSpecVar(expr string, specsMap map[string]string) (string, bool) {
	varName := strings.TrimSpace(expr)
	if !identRe.MatchString(varName) {
		return "", false
	}
	for k, v := range specsMap {
		if strings.EqualFold(strings.TrimSpace(k), varName) && isSelfRefExpr(v) {
			return strings.TrimSpace(v), true
		}
	}
	return "", false
}

// parseSelfRef는 self 참조에서 카테고리·i_target·출력핀을 꺼낸다.
// i_target이 없으면 hasITarget이 false다.
func parseSelfRef(expr string) (category string, iTarget float64, iTargetText string, output string, ok bool) {
	match := selfRefRe.FindStringSubmatch(strings.TrimSpace(expr))
	if match == nil {
		return "", 0, "", "", false
	}
	category = strings.TrimSpace(strings.Trim(match[1], `"`))
	iTargetText = match[2]
	if iTargetText != "" {
		iTarget, _ = strconv.ParseFloat(iTargetText, 64)
	}
	output = strings.TrimSpace(match[3])
	return category, iTarget, iTargetText, output, true
}

func sameITarget(a, b float64) bool {
	return math.Abs(a-b) <= math.Max(1e-18, math.Abs(b)*1e-9)
}

func splitList(s string) []string {
	var out []string
	for _, part := range strings.FieldsFunc(s, func(r rune) bool {
		return r == ',' || r == ';' || r == '\n' || r == '\r'
	}) {
		t := strings.TrimSpace(part)
		if t != "" {
			out = append(out, t)
		}
	}
	return out
}

func splitKeyList(s string) []string {
	var out []string
	for _, part := range strings.FieldsFunc(s, func(r rune) bool {
		return r == ',' || r == '\n' || r == '\r'
	}) {
		t := strings.TrimSpace(part)
		if t != "" {
			out = append(out, t)
		}
	}
	return out
}

func kvLines(s string) [][2]string {
	var out [][2]string
	for _, line := range strings.Split(strings.ReplaceAll(s, "\r\n", "\n"), "\n") {
		idx := strings.IndexByte(line, '=')
		if idx > 0 {
			k := strings.TrimSpace(line[:idx])
			v := strings.TrimSpace(line[idx+1:])
			if k != "" {
				out = append(out, [2]string{k, v})
			}
		}
	}
	return out
}

func parseKV(s string) map[string]string {
	out := make(map[string]string)
	for _, part := range strings.FieldsFunc(s, func(r rune) bool {
		return r == ';' || r == '\n' || r == '\r'
	}) {
		idx := strings.IndexByte(part, '=')
		if idx > 0 {
			k := strings.TrimSpace(part[:idx])
			v := strings.TrimSpace(part[idx+1:])
			if k != "" {
				out[k] = v
			}
		}
	}
	return out
}

func sdkNameOf(s string) string {
	parts := strings.SplitN(s, " / ", 2)
	return strings.TrimSpace(parts[0])
}

func toNum(s string) (float64, bool) {
	t := strings.TrimSpace(s)
	if t == "" {
		return 0, false
	}
	v, err := strconv.ParseFloat(t, 64)
	if err != nil || math.IsNaN(v) || math.IsInf(v, 0) {
		return 0, false
	}
	return v, true
}

func formatTyped(ptype string, val float64) any {
	if math.Abs(val) < 1e-18 {
		val = 0
	}
	switch ptype {
	case "INTEGER":
		return int64(math.Round(val))
	case "NUM_STRING":
		return strconv.FormatFloat(val, 'g', -1, 64)
	default:
		// Round minor floating noise (e.g. 0.30000000000000004)
		rounded, err := strconv.ParseFloat(strconv.FormatFloat(val, 'g', 12, 64), 64)
		if err == nil {
			return rounded
		}
		return val
	}
}

// substituteStringParamVars는 STRING 파라미터 값 안의 변수명(Category
// required_specs에 설정된 스펙명)을 Test Plan 스펙값으로 치환한다.
// 프론트 engine.ts substituteStringParamVars와 같은 규칙이다.
//   - 따옴표 안 형식(토큰 순서·개수)은 그대로 유지하고, 소문자 변수
//     토큰만 값으로 교체하며, 숫자 등 나머지 토큰은 원문 그대로 둔다.
//   - `GEOMETRY="width 0 length 0 num"` + width=0.14, length=33, num=0.11
//     → `"0.14 0 33 0 0.11"` (5개 토큰 유지, 변수명 없이 값만 대입)
//   - 단독 변수 `vdd` / `"vdd"` → 스펙값 자체
//
// required_specs에 없는 토큰은 리터럴로 보고 그대로 둔다.
// 변수인데 스펙값이 없으면 오류를 반환해 계산 실패로 잡는다.
func substituteStringParamVars(expr string, requiredSpecs []string, specValues map[string]string) (string, error) {
	if len(requiredSpecs) == 0 {
		return expr, nil
	}
	specByLower := make(map[string]string, len(specValues))
	for k, v := range specValues {
		if val := strings.TrimSpace(v); val != "" {
			specByLower[strings.ToLower(strings.TrimSpace(k))] = val
		}
	}
	reqByLower := make(map[string]string, len(requiredSpecs))
	for _, k := range requiredSpecs {
		if name := strings.TrimSpace(k); name != "" {
			reqByLower[strings.ToLower(name)] = name
		}
	}
	if len(reqByLower) == 0 {
		return expr, nil
	}
	isIdentStart := func(c byte) bool {
		return c == '_' || (c >= 'A' && c <= 'Z') || (c >= 'a' && c <= 'z')
	}
	isWord := func(c byte) bool {
		return isIdentStart(c) || (c >= '0' && c <= '9')
	}
	var b strings.Builder
	i := 0
	for i < len(expr) {
		c := expr[i]
		if !isIdentStart(c) || (i > 0 && (isWord(expr[i-1]) || expr[i-1] == '.')) {
			b.WriteByte(c)
			i++
			continue
		}
		j := i
		for j < len(expr) && isWord(expr[j]) {
			j++
		}
		token := expr[i:j]
		// 토큰 단위 교체: 소문자 변수 토큰만 값으로 바꾸고, 숫자·기타
		// 토큰과 공백 등 형식은 원문 그대로 둔다 (토큰 개수·순서 유지).
		reqName, isVar := reqByLower[strings.ToLower(token)]
		// 변수명은 required_specs 표기 그대로이거나 소문자일 때만 변수로 본다.
		if isVar && token != reqName && token != strings.ToLower(token) {
			isVar = false
		}
		if !isVar {
			b.WriteString(token)
			i = j
			continue
		}
		val, ok := specByLower[strings.ToLower(token)]
		if !ok {
			return "", fmt.Errorf("스펙 변수 '%s' 값 없음", reqName)
		}
		b.WriteString(val)
		i = j
	}
	return b.String(), nil
}

// Recursive-descent arithmetic expression evaluator supporting +, -, *, /, (), unary +-, numbers, and variables.
type exprParser struct {
	src  string
	pos  int
	vars map[string]float64
}

func evalExpr(expr string, vars map[string]float64) (float64, error) {
	p := &exprParser{src: strings.TrimSpace(expr), vars: vars}
	if p.src == "" {
		return 0, fmt.Errorf("empty expression")
	}
	v, err := p.parseAddSub()
	if err != nil {
		return 0, err
	}
	p.skipWS()
	if p.pos < len(p.src) {
		return 0, fmt.Errorf("unexpected token at %q", p.src[p.pos:])
	}
	if math.IsNaN(v) || math.IsInf(v, 0) {
		return 0, fmt.Errorf("non-finite result")
	}
	return v, nil
}

func (p *exprParser) skipWS() {
	for p.pos < len(p.src) && unicode.IsSpace(rune(p.src[p.pos])) {
		p.pos++
	}
}

func (p *exprParser) parseAddSub() (float64, error) {
	left, err := p.parseMulDiv()
	if err != nil {
		return 0, err
	}
	for {
		p.skipWS()
		if p.pos >= len(p.src) {
			break
		}
		op := p.src[p.pos]
		if op != '+' && op != '-' {
			break
		}
		p.pos++
		right, err := p.parseMulDiv()
		if err != nil {
			return 0, err
		}
		if op == '+' {
			left += right
		} else {
			left -= right
		}
	}
	return left, nil
}

func (p *exprParser) parseMulDiv() (float64, error) {
	left, err := p.parseUnary()
	if err != nil {
		return 0, err
	}
	for {
		p.skipWS()
		if p.pos >= len(p.src) {
			break
		}
		op := p.src[p.pos]
		if op != '*' && op != '/' {
			break
		}
		p.pos++
		right, err := p.parseUnary()
		if err != nil {
			return 0, err
		}
		if op == '*' {
			left *= right
		} else {
			if right == 0 {
				return 0, fmt.Errorf("division by zero")
			}
			left /= right
		}
	}
	return left, nil
}

func (p *exprParser) parseUnary() (float64, error) {
	p.skipWS()
	if p.pos < len(p.src) {
		if p.src[p.pos] == '+' {
			p.pos++
			return p.parseUnary()
		}
		if p.src[p.pos] == '-' {
			p.pos++
			v, err := p.parseUnary()
			return -v, err
		}
	}
	return p.parsePrimary()
}

func (p *exprParser) parsePrimary() (float64, error) {
	p.skipWS()
	if p.pos >= len(p.src) {
		return 0, fmt.Errorf("unexpected end of expression")
	}
	if p.src[p.pos] == '(' {
		p.pos++
		v, err := p.parseAddSub()
		if err != nil {
			return 0, err
		}
		p.skipWS()
		if p.pos >= len(p.src) || p.src[p.pos] != ')' {
			return 0, fmt.Errorf("missing ')'")
		}
		p.pos++
		return v, nil
	}
	start := p.pos
	ch := p.src[p.pos]
	if (ch >= '0' && ch <= '9') || ch == '.' {
		for p.pos < len(p.src) {
			c := p.src[p.pos]
			if (c >= '0' && c <= '9') || c == '.' {
				p.pos++
			} else if (c == 'e' || c == 'E') && p.pos > start {
				p.pos++
				if p.pos < len(p.src) && (p.src[p.pos] == '+' || p.src[p.pos] == '-') {
					p.pos++
				}
			} else {
				break
			}
		}
		v, err := strconv.ParseFloat(p.src[start:p.pos], 64)
		if err != nil {
			return 0, fmt.Errorf("invalid number %q", p.src[start:p.pos])
		}
		return v, nil
	}
	if (ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z') || ch == '_' {
		for p.pos < len(p.src) {
			c := p.src[p.pos]
			if (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9') || c == '_' {
				p.pos++
			} else {
				break
			}
		}
		name := strings.ToLower(p.src[start:p.pos])
		if val, ok := p.vars[name]; ok {
			return val, nil
		}
		return 0, fmt.Errorf("unknown variable %q", name)
	}
	return 0, fmt.Errorf("unexpected char %q", ch)
}

type parsedAlgParam struct {
	Name   string
	Type   string
	Domain string
	Signed bool
}

func parseAlgParamsDef(text string) []parsedAlgParam {
	dom := "test"
	var out []parsedAlgParam
	for _, rawLine := range strings.Split(strings.ReplaceAll(text, "\r\n", "\n"), "\n") {
		line := strings.TrimSpace(rawLine)
		if line == "" {
			continue
		}
		if line == "[소자]" {
			dom = "device"
			continue
		}
		if line == "[테스트]" {
			dom = "test"
			continue
		}
		var nm, ty string
		var signed bool
		if idx := strings.IndexByte(line, ':'); idx > 0 {
			nm = strings.TrimSpace(line[:idx])
			rest := strings.Split(line[idx+1:], ":")
			ty = strings.TrimSpace(rest[0])
			if len(rest) > 1 && strings.TrimSpace(rest[1]) == "±" {
				signed = true
			}
		} else {
			nm = line
		}
		if ty == "" {
			ty = "STRING"
		}
		if nm != "" {
			out = append(out, parsedAlgParam{Name: nm, Type: ty, Domain: dom, Signed: signed})
		}
	}
	return out
}

func majorityStr(vals []string) string {
	counts := make(map[string]int)
	best := ""
	bestCnt := 0
	for _, v := range vals {
		counts[v]++
		if counts[v] > bestCnt {
			best = v
			bestCnt = counts[v]
		}
	}
	return best
}
