import assert from 'node:assert/strict';
import * as XLSX from 'xlsx';
import {
  buildTemplateWorkbook,
  mergeDutImport,
  parseDelimitedText,
  parseExcelBuffer,
  validateDutImport,
} from '../src/testplan-v20/importEngine';
import { computeLocalChanges, toChangeInputs } from '../src/testplan-v20/changeSetEngine';
import type { ApprovalLock, TpState } from '../src/testplan-v20/types';

const API = 'http://127.0.0.1:8090/api/testplan';

async function api<T = Record<string, unknown>>(
  path: string,
  method = 'GET',
  body?: unknown
): Promise<{ status: number; data: T }> {
  const res = await fetch(`${API}${path}`, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = (await res.json()) as T;
  return { status: res.status, data };
}

async function run() {
  console.log('=== E2E: Multi-Type Module Import & Interlock Suite ===');

  // 0. Load live published state & active module locks from Go API
  const stRes = await api<{ state: TpState }>('/state');
  assert.equal(stRes.status, 200, 'GET /state must return 200');
  const state = stRes.data.state;

  const apRes = await api<{ locks: ApprovalLock[] }>('/approvals');
  assert.equal(apRes.status, 200, 'GET /approvals must return 200');
  const lockedModules = new Set(
    apRes.data.locks
      .filter((l) => l.entity_type === 'module')
      .map((l) => l.entity_key)
  );
  assert.ok(lockedModules.has('TEG_M01'), 'Expected TEG_M01 to be actively locked');
  console.log('[PASS] 0. Loaded live state & active locks:', Array.from(lockedModules));

  // 1. ALL Mode Multi-Type .xlsx Template Round-Trip
  const { wb, fileName } = buildTemplateWorkbook(state, { kind: 'dut', typeName: 'ALL' });
  assert.ok(fileName.includes('전체모듈'), `Unexpected template filename: ${fileName}`);
  const xlsxBuf = XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer;
  const parsed = parseExcelBuffer(xlsxBuf);
  assert.ok(parsed.rows.length >= 3, 'ALL template must contain header + multi-type sample rows');
  const tplVal = validateDutImport(state, 'ALL', parsed.rows, 'upsert', {
    autoFillSpecDefaults: true,
    lockedModules,
  });
  assert.equal(tplVal.errorCount, 0, `Template round-trip errors: ${JSON.stringify(tplVal.rows.map((r) => r.errors))}`);
  const distinctTypes = new Set(tplVal.rows.map((r) => r.record.type));
  assert.equal(
    distinctTypes.size,
    state.types.length,
    `Expected all ${state.types.length} master types in ALL template, got ${distinctTypes.size}`
  );
  console.log(`[PASS] 1. ALL-mode .xlsx template round-trip (${tplVal.validCount} rows covering ALL ${distinctTypes.size}/${state.types.length} master types with 0 errors)`);

  // 2. ALL Mode Mixed-Type TSV Paste (FET + CAP in TEG_M05, unified Excel format)
  const capSample = state.duts.find((d) => d.type === 'CAP');
  assert.ok(capSample, 'Expected CAP sample in seed state');
  const capPinsStr = capSample.pins.filter(Boolean).join(', ');
  const capSpecsStr = Object.entries(capSample.specValues)
    .map(([k, v]) => `${k}=${v}`)
    .join(', ');

  const mixedTsv = [
    'module\tdut\tgroup\ttype\tsubtype\t핀 번호\tcategory\t스펙 값',
    'TEG_M05\tNFET_MIX_01\tNOM\tFET\tDEFAULT\tDRAIN=1, GATE=2, SOURCE=3, BULK=4\tIOFF,VT,IDSAT\tpolarity=N, vdd=0.9, width=1.2, length=0.1, num=1, vd_lin=0.05, vd_sat=0.9, i_target=1e-7',
    `TEG_M05\tCAP_MIX_01\tNOM\tCAP\tDEFAULT\t${capPinsStr}\t${capSample.items}\t${capSpecsStr}`,
  ].join('\n');

  const mixedVal = validateDutImport(state, 'ALL', parseDelimitedText(mixedTsv), 'upsert', {
    autoFillSpecDefaults: true,
    lockedModules,
  });
  assert.equal(mixedVal.errorCount, 0, `Mixed TSV errors: ${JSON.stringify(mixedVal.rows.map((r) => r.errors))}`);
  assert.equal(mixedVal.validCount, 2);
  console.log('[PASS] 2. ALL-mode mixed-type TSV paste (FET + CAP in TEG_M05) validated with 0 errors');

  // 3. Full Interlock & Parameter Error Matrix (10 error rows + 1 valid row)
  const interlockTsv = [
    'module\tdut\tgroup\ttype\tsubtype\t핀 번호\tcategory\t스펙 값',
    // Row 1: Locked module TEG_M01
    'TEG_M01\tNFET_LOCK_TRY\tNOM\tFET\tDEFAULT\t1,2,3,4\tIOFF,VT\tpolarity=N, vdd=0.8, width=1.0, length=0.1, num=1',
    // Row 2: Unknown Type
    'TEG_M05\tBAD_TYPE_01\tNOM\tNO_SUCH_TYPE\tDEFAULT\t1,2\tIOFF\tvdd=0.8',
    // Row 3: Missing module
    '\tNO_MOD_01\tNOM\tFET\tDEFAULT\t1,2,3,4\tIOFF\tpolarity=N, vdd=0.8, width=1.0, length=0.1, num=1',
    // Row 4: Invalid DUT name (contains space; slash is allowed)
    'TEG_M05\tBAD NAME\tNOM\tFET\tDEFAULT\t1,2,3,4\tIOFF\tpolarity=N, vdd=0.8, width=1.0, length=0.1, num=1',
    // Row 5: Invalid subtype
    'TEG_M05\tBAD_SUB_01\tNOM\tFET\tINVALID_SUB\t1,2,3,4\tIOFF\tpolarity=N, vdd=0.8, width=1.0, length=0.1, num=1',
    // Row 6: Missing required pin (only 2 pins for FET which requires 4)
    'TEG_M05\tMISSING_PIN_01\tNOM\tFET\tDEFAULT\t1,2\tIOFF\tpolarity=N, vdd=0.8, width=1.0, length=0.1, num=1',
    // Row 7: Invalid polarity (Z)
    'TEG_M05\tBAD_POL_01\tNOM\tFET\tDEFAULT\t1,2,3,4\tIOFF\tpolarity=Z, vdd=0.8, width=1.0, length=0.1, num=1',
    // Row 8: Invalid category for FET
    'TEG_M05\tBAD_CAT_01\tNOM\tFET\tDEFAULT\t1,2,3,4\tBAD_CAT\tpolarity=N, vdd=0.8, width=1.0, length=0.1, num=1',
    // Row 9: Multi-number & variable-name spec values are allowed (no numeric-only restriction)
    'TEG_M05\tVAR_SPEC_01\tNOM\tFET\tDEFAULT\t1,2,3,4\tIOFF\tpolarity=N, vdd="0.35 0.4", width=W_NOM, length=0.1, num=1',
    // Row 10 & Row 11: Valid row + Duplicate key row in same batch
    'TEG_M05\tVALID_OK_01\tNOM\tFET\tDEFAULT\t1,2,3,4\tIOFF,VT\tpolarity=N, vdd=0.85, width=1.5, length=0.1, num=1, vd_lin=0.05, vd_sat=0.85, i_target=1e-7',
    'TEG_M05\tVALID_OK_01\tNOM\tFET\tDEFAULT\t1,2,3,4\tIOFF,VT\tpolarity=N, vdd=0.85, width=1.5, length=0.1, num=1, vd_lin=0.05, vd_sat=0.85, i_target=1e-7',
  ].join('\n');

  const matrixVal = validateDutImport(state, 'ALL', parseDelimitedText(interlockTsv), 'upsert', {
    autoFillSpecDefaults: true,
    lockedModules,
  });

  assert.equal(matrixVal.rows.length, 11);
  assert.equal(matrixVal.errorCount, 9, `Expected 9 error rows, got ${matrixVal.errorCount}`);
  assert.equal(matrixVal.validCount, 2, `Expected 2 valid rows, got ${matrixVal.validCount}`);
  assert.ok(matrixVal.rows[0].errors.some((e) => e.includes('결재중 모듈 잠금')), 'Row 1 must catch locked module TEG_M01');
  assert.ok(matrixVal.rows[1].errors.some((e) => e.includes('존재하지 않는 Type')), 'Row 2 must catch unknown type');
  assert.ok(matrixVal.rows[2].errors.some((e) => e.includes('module 미입력')), 'Row 3 must catch missing module');
  assert.ok(matrixVal.rows[3].errors.some((e) => e.includes('공백 불가')), 'Row 4 must catch invalid DUT name');
  assert.ok(matrixVal.rows[4].errors.some((e) => e.includes('subtype')), 'Row 5 must catch invalid subtype');
  assert.ok(matrixVal.rows[5].errors.some((e) => e.includes('필수 핀 미입력')), 'Row 6 must catch missing required pin');
  assert.ok(matrixVal.rows[6].errors.some((e) => e.includes('polarity')), 'Row 7 must catch invalid polarity Z');
  assert.ok(matrixVal.rows[7].errors.some((e) => e.includes('category')), 'Row 8 must catch invalid category');
  assert.equal(matrixVal.rows[8].errors.length, 0, 'Row 9 must allow variable-name & multi-number spec values');
  assert.equal(matrixVal.rows[9].errors.length, 0, 'Row 10 must be valid');
  assert.ok(matrixVal.rows[10].errors.some((e) => e.includes('중복 키')), 'Row 11 must catch duplicate key in batch');
  console.log('[PASS] 3. All 9 interlock & parameter validation error rules + variable-name spec allowance verified');

  // 4. Skip-error merge + Live Go API Module Approval + Server-side 409 Lock Guard
  const merged = mergeDutImport(state.duts, 'ALL', matrixVal, 'upsert', true);
  assert.equal(merged.added, 2);
  assert.equal(merged.skipped, 9);

  const nextState: TpState = { ...state, duts: merged.next };
  const candidates = computeLocalChanges(state, nextState, apRes.data.locks);
  assert.equal(candidates.length, 1);
  assert.equal(candidates[0].entity_type, 'module');
  assert.equal(candidates[0].entity_key, 'TEG_M05');
  assert.equal(candidates[0].op, 'ADD');

  const submitRes = await api<{ ok: boolean; request: { request_id: number } }>(
    '/approvals',
    'POST',
    {
      title: 'E2E 다중타입 모듈(TEG_M05) 업로드 결재',
      requester: 'E2E테스터',
      reason: 'ALL 모드 업로드 E2E 검증',
      steps: [{ role_label: '결재', approver_name: '박지훈 팀장' }],
      changes: toChangeInputs(candidates),
    }
  );
  assert.equal(submitRes.status, 200, `Approval submit failed: ${JSON.stringify(submitRes.data)}`);
  const newReqId = submitRes.data.request.request_id;

  const approveRes = await api<{ ok: boolean; request: { status: string } }>(
    `/approvals/${newReqId}/decide`,
    'POST',
    { decision: 'APPROVED', actor: '박지훈 팀장', comment: 'E2E 승인 완료' }
  );
  assert.equal(approveRes.status, 200);
  assert.equal(approveRes.data.request.status, 'APPROVED');

  // Verify TEG_M05 materialized in DB
  const verifySt = await api<{ state: TpState }>('/state');
  const m05Duts = verifySt.data.state.duts.filter((d) => d.module === 'TEG_M05');
  assert.equal(m05Duts.length, 1);
  assert.equal(m05Duts[0].dut, 'VALID_OK_01');
  console.log('[PASS] 4. Skip-errors merge -> Module approval -> DB publish & materialization verified');

  // 5. Server-side bypass attempt on locked TEG_M01 must return 409 ENTITY_LOCKED
  const m01Duts = verifySt.data.state.duts.filter((d) => d.module === 'TEG_M01');
  const bypassRes = await api<{ code: string }>('/approvals', 'POST', {
    title: '잠긴 TEG_M01 우회 시도',
    requester: '우회유저',
    steps: [{ role_label: '결재', approver_name: '박지훈 팀장' }],
    changes: [
      {
        entity_type: 'module',
        entity_key: 'TEG_M01',
        op: 'MODIFY',
        base_rev: 2,
        after: m01Duts,
      },
    ],
  });
  assert.equal(bypassRes.status, 409, `Expected 409 on locked module bypass, got ${bypassRes.status}`);
  assert.equal(bypassRes.data.code, 'ENTITY_LOCKED');
  console.log('[PASS] 5. Server-side 409 ENTITY_LOCKED interlock verified on TEG_M01 bypass attempt');

  console.log('\nALL 5 E2E SCENARIOS PASSED!');
}

run().catch((err) => {
  console.error('E2E FAILED:', err);
  process.exit(1);
});
