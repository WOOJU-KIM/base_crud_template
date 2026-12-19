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
)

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
//   - `GEOMETRY="width 0 length 0 num"` + width=10, length=0.1, num=4
//     → `"width 10 length 0.1 num 4"` (변수명 뒤 숫자 자리표시자를 값으로 교체)
//   - 단독 변수 `vdd` / `"vdd"` → 스펙값 자체
//   - 템플릿 안에서 숫자 자리표시자 없는 변수(`... num`) → `num 4`처럼 이름 뒤에 값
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
	// 값 전체가 변수 하나면(vdd) 값 자체로, 템플릿 안 변수면 이름 뒤에 값을 붙인다.
	bareWhole := strings.TrimSuffix(strings.TrimPrefix(strings.TrimSpace(expr), "\""), "\"")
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
		// 변수명 뒤 공백+숫자 자리표시자 확인
		gapEnd, numEnd := j, j
		for gapEnd < len(expr) && (expr[gapEnd] == ' ' || expr[gapEnd] == '\t') {
			gapEnd++
		}
		hasPlaceholder := false
		if gapEnd > j && gapEnd < len(expr) {
			k := gapEnd
			if expr[k] == '+' || expr[k] == '-' {
				k++
			}
			digits, dot := 0, false
			for k < len(expr) {
				if expr[k] >= '0' && expr[k] <= '9' {
					digits++
					k++
				} else if expr[k] == '.' && !dot {
					dot = true
					k++
				} else {
					break
				}
			}
			if digits > 0 {
				if k < len(expr) && (expr[k] == 'e' || expr[k] == 'E') {
					m := k + 1
					if m < len(expr) && (expr[m] == '+' || expr[m] == '-') {
						m++
					}
					expDigits := 0
					for m < len(expr) && expr[m] >= '0' && expr[m] <= '9' {
						expDigits++
						m++
					}
					if expDigits > 0 {
						k = m
					}
				}
				if k >= len(expr) || (!isWord(expr[k]) && expr[k] != '.') {
					hasPlaceholder = true
					numEnd = k
				}
			}
		}
		reqName, isVar := reqByLower[strings.ToLower(token)]
		// 변수명은 required_specs 표기 그대로이거나 소문자일 때만 변수로 본다.
		if isVar && token != reqName && token != strings.ToLower(token) {
			isVar = false
		}
		if !isVar {
			if hasPlaceholder {
				b.WriteString(expr[i:numEnd])
				i = numEnd
			} else {
				b.WriteString(token)
				i = j
			}
			continue
		}
		val, ok := specByLower[strings.ToLower(token)]
		if !ok {
			return "", fmt.Errorf("스펙 변수 '%s' 값 없음", reqName)
		}
		if hasPlaceholder {
			b.WriteString(token)
			b.WriteString(expr[j:gapEnd])
			b.WriteString(val)
			i = numEnd
		} else if bareWhole == token {
			b.WriteString(val)
			i = j
		} else {
			b.WriteString(token)
			b.WriteString(" ")
			b.WriteString(val)
			i = j
		}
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
