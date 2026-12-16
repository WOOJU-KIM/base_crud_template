import * as XLSX from 'xlsx';
import {
  buildTemplateWorkbook,
  mergeDutImport,
  mergeMasterImport,
  parseDelimitedText,
  parseExcelBuffer,
  validateDutImport,
  validateMasterImport,
} from '../src/testplan-v20/importEngine';
import { createInitialState } from '../src/testplan-v20/engine';
import type { TpState } from '../src/testplan-v20/types';

function assert(cond: unknown, msg: string): void {
  if (!cond) {
    throw new Error(`ASSERTION FAILED: ${msg}`);
  }
}

async function run() {
  console.log('=== Testplan v20 Smart Import & DB E2E Test ===');
  const baseState = createInitialState();

  // ------------------------------------------------------------------
  // 1. Type-specific .xlsx template generation & round-trip parsing
  // ------------------------------------------------------------------
  for (const typeName of ['FET', 'CAP', 'VRAMP'] as const) {
    const { wb, fileName } = buildTemplateWorkbook(baseState, {
      kind: 'dut',
      typeName,
    });
    const out = XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer;
    const parsed = parseExcelBuffer(out, typeName);
    assert(parsed.rows.length >= 2, `[${typeName}] template should have header + >=1 sample row`);
    const val = validateDutImport(baseState, typeName, parsed.rows, 'append', {
      autoFillSpecDefaults: true,
    });
    assert(val.headerDetected, `[${typeName}] header must be auto-detected`);
    assert(
      val.errorCount === 0 && val.addCount >= 1,
      `[${typeName}] template round-trip must have 0 errors (got errors=${val.errorCount}, add=${val.addCount}, details=${JSON.stringify(val.rows.map((r) => r.errors))})`
    );
    console.log(`[PASS] 1. Template .xlsx round-trip (${fileName}): ${val.addCount} valid rows, 0 errors`);
  }

  // ------------------------------------------------------------------
  // 2. Headerless Excel Ctrl+V (TSV) paste — positional mapping
  // ------------------------------------------------------------------
  // FET order: module, dut, group, subtype, DRAIN, GATE, SOURCE, BULK, polarity, vdd, width, length, num, vd_lin, i_target, vd_sat, i_force, category
  const tsvNoHeader = [
    'TEG_M02\tNFET_PASTE_01\tNOM\tDEFAULT\t1\t2\t3\t4\tN\t0.9\t2.0\t0.1\t1\t0.05\t1e-7\t0.9\t\tIOFF,VT',
    'TEG_M02\tPFET_PASTE_01\tNOM\tIO\t5\t6\t7\t8\tP\t1.2\t1.5\t0.2\t2\t0.1\t1e-7\t1.2\t\tIOFF,VT,IDSAT',
  ].join('\n');
  const tsvRows = parseDelimitedText(tsvNoHeader);
  const tsvVal = validateDutImport(baseState, 'FET', tsvRows, 'append', {
    autoFillSpecDefaults: false,
  });
  assert(!tsvVal.headerDetected, 'Headerless TSV should use positional mapping');
  assert(
    tsvVal.errorCount === 0 && tsvVal.addCount === 2,
    `Headerless TSV should have 2 valid rows, got err=${tsvVal.errorCount} (${JSON.stringify(tsvVal.rows.map((r) => r.errors))})`
  );
  assert(tsvVal.rows[1].record.specValues.polarity === 'P', 'PFET polarity must be P');
  assert(tsvVal.rows[1].record.subtype === 'IO', 'PFET subtype must be IO');
  console.log('[PASS] 2. Headerless Excel TSV Ctrl+V positional mapping: 2/2 valid');

  // ------------------------------------------------------------------
  // 3. Exhaustive Error Detection (10 distinct error cases)
  // ------------------------------------------------------------------
  const headerLine =
    'module\tdut\tgroup\tsubtype\tDRAIN\tGATE\tSOURCE\tBULK\tpolarity\tvdd\twidth\tlength\tnum\tvd_lin\ti_target\tvd_sat\tcategory';
  const badTsv = [
    headerLine,
    // Row 1: missing module
    '\tE_NOMOD\tNOM\tDEFAULT\t1\t2\t3\t4\tN\t0.8\t1\t0.1\t1\t0.05\t1e-7\t0.8\tIOFF',
    // Row 2: invalid DUT name with space/slash
    'TEG_M01\tBAD DUT/1\tNOM\tDEFAULT\t1\t2\t3\t4\tN\t0.8\t1\t0.1\t1\t0.05\t1e-7\t0.8\tIOFF',
    // Row 3: invalid subtype
    'TEG_M01\tE_SUB\tNOM\tNO_SUCH_SUB\t1\t2\t3\t4\tN\t0.8\t1\t0.1\t1\t0.05\t1e-7\t0.8\tIOFF',
    // Row 4: missing required pin (GATE)
    'TEG_M01\tE_PIN\tNOM\tDEFAULT\t1\t\t3\t4\tN\t0.8\t1\t0.1\t1\t0.05\t1e-7\t0.8\tIOFF',
    // Row 5: invalid pin format (DRAIN=abc)
    'TEG_M01\tE_PINFMT\tNOM\tDEFAULT\tabc\t2\t3\t4\tN\t0.8\t1\t0.1\t1\t0.05\t1e-7\t0.8\tIOFF',
    // Row 6: invalid polarity (X)
    'TEG_M01\tE_POL\tNOM\tDEFAULT\t1\t2\t3\t4\tX\t0.8\t1\t0.1\t1\t0.05\t1e-7\t0.8\tIOFF',
    // Row 7: non-numeric vdd (0.8V)
    'TEG_M01\tE_NUM\tNOM\tDEFAULT\t1\t2\t3\t4\tN\t0.8V\t1\t0.1\t1\t0.05\t1e-7\t0.8\tIOFF',
    // Row 8: unknown category for FET (CAP)
    'TEG_M01\tE_CAT\tNOM\tDEFAULT\t1\t2\t3\t4\tN\t0.8\t1\t0.1\t1\t0.05\t1e-7\t0.8\tCAP',
    // Row 9 & 10: duplicate key inside uploaded batch
    'TEG_M01\tE_DUP\tNOM\tDEFAULT\t1\t2\t3\t4\tN\t0.8\t1\t0.1\t1\t0.05\t1e-7\t0.8\tIOFF',
    'TEG_M01\tE_DUP\tNOM\tDEFAULT\t1\t2\t3\t4\tN\t0.8\t1\t0.1\t1\t0.05\t1e-7\t0.8\tIOFF',
    // Row 11: duplicate against existing DB DUT in append mode
    'TEG_M01\tNFET_01\tNOM\tDEFAULT\t1\t2\t3\t4\tN\t0.8\t1\t0.1\t1\t0.05\t1e-7\t0.8\tIOFF',
  ].join('\n');

  const badVal = validateDutImport(baseState, 'FET', parseDelimitedText(badTsv), 'append', {
    autoFillSpecDefaults: false,
  });
  assert(badVal.headerDetected, 'Bad TSV header should be detected');
  assert(badVal.rows[0].errors.some((e) => e.includes('module')), 'Row 1 must catch missing module');
  assert(badVal.rows[1].errors.some((e) => e.includes('공백/슬래시')), 'Row 2 must catch bad DUT name');
  assert(badVal.rows[2].errors.some((e) => e.includes('subtype')), 'Row 3 must catch invalid subtype');
  assert(badVal.rows[3].errors.some((e) => e.includes('필수 핀')), 'Row 4 must catch missing GATE pin');
  assert(badVal.rows[4].errors.some((e) => e.includes('핀 형식')), 'Row 5 must catch invalid pin format');
  assert(badVal.rows[5].errors.some((e) => e.includes('polarity')), 'Row 6 must catch invalid polarity');
  assert(badVal.rows[6].errors.some((e) => e.includes('숫자 형식')), 'Row 7 must catch non-numeric vdd');
  assert(badVal.rows[7].errors.some((e) => e.includes('없는 category')), 'Row 8 must catch unknown category');
  assert(badVal.rows[9].errors.some((e) => e.includes('파일 내 중복')), 'Row 10 must catch in-batch duplicate');
  assert(badVal.rows[10].errors.some((e) => e.includes('기존 DUT와 중복')), 'Row 11 must catch existing DB duplicate');
  console.log('[PASS] 3. All 10 error detection cases caught accurately');

  // ------------------------------------------------------------------
  // 4. Auto-fill spec defaults + Skip error rows + Upsert & Replace
  // ------------------------------------------------------------------
  const mixedTsv = [
    headerLine,
    // Upsert existing NFET_01 with new vdd=1.25 (missing width/length/num -> auto-filled!)
    'TEG_M01\tNFET_01\tNOM\tDEFAULT\t1\t2\t3\t4\tN\t1.25\t\t\t\t\t\t\tIOFF,VT',
    // New P-type DUT with blank category -> auto-fills FET default categories + specs!
    'TEG_M01\tPFET_E2E_NEW\tHV\tDEFAULT\t11\t12\t13\t14\tP\t1.25\t\t\t\t\t\t\t',
    // Invalid row (missing GATE pin) -> should be skipped when skipErrorRows=true
    'TEG_M01\tBAD_SKIP\tNOM\tDEFAULT\t1\t\t3\t4\tN\t0.8\t\t\t\t\t\t\tIOFF',
  ].join('\n');

  const mixedVal = validateDutImport(baseState, 'FET', parseDelimitedText(mixedTsv), 'upsert', {
    autoFillSpecDefaults: true,
  });
  assert(mixedVal.updateCount === 1, `Expected 1 update, got ${mixedVal.updateCount}`);
  assert(mixedVal.addCount === 1, `Expected 1 add, got ${mixedVal.addCount}`);
  assert(mixedVal.errorCount === 1, `Expected 1 error, got ${mixedVal.errorCount}`);
  assert(
    mixedVal.rows[1].record.specValues.width === '1.0',
    'Auto-fill must populate default width=1.0'
  );

  const mergedUpsert = mergeDutImport(baseState.duts, 'FET', mixedVal, 'upsert', true);
  assert(
    mergedUpsert.updated === 1 && mergedUpsert.added === 1 && mergedUpsert.skipped === 1,
    `Merge counts mismatch: ${JSON.stringify(mergedUpsert)}`
  );

  // Replace mode on CAP only -> FET/RES_2T/etc. must remain intact
  const capReplaceTsv = 'module\tdut\tgroup\tsubtype\tCMU_HIGH\tCMU_LOW\tCMU_GUARD\tcategory\nTEG_M99\tC_REPL_01\tDEFAULT\tDEFAULT\t1\t2\t3\tCAP';
  const capVal = validateDutImport(baseState, 'CAP', parseDelimitedText(capReplaceTsv), 'replace', {
    autoFillSpecDefaults: true,
  });
  const mergedReplace = mergeDutImport(mergedUpsert.next, 'CAP', capVal, 'replace', true);
  assert(
    mergedReplace.next.filter((d) => d.type === 'CAP').length === 1 &&
      mergedReplace.next.filter((d) => d.type === 'FET').length === 5,
    'Replace on CAP must replace ONLY CAP rows and preserve FET rows'
  );
  console.log('[PASS] 4. Auto-fill + Skip-errors + Upsert + Type-scoped Replace verified');

  // ------------------------------------------------------------------
  // 5. Master Catalog Import (A. Type, B. Category, C. Algorithm)
  // ------------------------------------------------------------------
  const algTsv = 'algorithm\tpin_keys\t파라미터\t출력 키\ncustom_sdk / var1\t"P1, P2"\t"[소자]\nVDD:REAL\n[테스트]\nDELAY_S:REAL"\t"OUT1, OUT2"';
  const algVal = validateMasterImport(baseState, 'algorithm', parseDelimitedText(algTsv), 'upsert');
  assert(algVal.errorCount === 0 && algVal.addCount === 1, 'Algorithm import failed');
  assert(algVal.rows[0].record.algorithm === 'custom_sdk', 'Algorithm must normalize slash prefix');

  const mergedAlgs = mergeMasterImport(baseState.algs, algVal as never, 'upsert', true);
  const stateWithAlg: TpState = { ...baseState, algs: mergedAlgs.next };

  const catTsv = [
    'category\t사용 핀\trequired_specs\toptional_specs\talgorithm\t핀 맵핑\t소자 파라미터\t테스트 파라미터\toutput 맵핑',
    'CUSTOM_CAT\t\tvdd\t\tcustom_sdk / var1\t"P1=DRAIN\nP2=SOURCE"\tVDD=vdd\tDELAY_S=0.001\tOUT1=CUSTOM_OUT',
    'BAD_CAT\t\tvdd\t\tno_such_alg\t\t\t\t',
  ].join('\n');
  const catVal = validateMasterImport(stateWithAlg, 'category', parseDelimitedText(catTsv), 'upsert');
  assert(catVal.addCount === 1 && catVal.errorCount === 1, 'Category validation should pass 1 and fail 1');
  assert(
    catVal.rows[1].errors.some((e) => e.includes('존재하지 않는 algorithm')),
    'Category must reject unknown algorithm'
  );
  const mergedCats = mergeMasterImport(stateWithAlg.items, catVal as never, 'upsert', true);

  const typeTsv = 'type\tsubtype\tpin_order\toptional_pins\tcategories\t스펙\nGAN_FET\tHV\t"DRAIN, SOURCE"\tGATE\tCUSTOM_CAT\t"vdd"';
  const typeVal = validateMasterImport(stateWithAlg, 'type', parseDelimitedText(typeTsv), 'upsert');
  assert(typeVal.errorCount === 0 && typeVal.addCount === 1, 'Type import failed');
  const mergedTypes = mergeMasterImport(stateWithAlg.types, typeVal as never, 'upsert', true);
  console.log('[PASS] 5. Master Catalog (Type / Category / Algorithm) import + multi-line Alt+Enter + error detection verified');

  // ------------------------------------------------------------------
  // 5B. Excel-View Unified Format (DUT 핀 번호/스펙 값 통합 열 + Algorithm ; 복원 + '-' 플레이스홀더)
  // ------------------------------------------------------------------
  const excelViewDutTsv = [
    '#\tmodule\tDUT 이름\tgroup\ttype\tsubtype\t핀 번호\t스펙 값\tcategory\t상태',
    // Valid Key=Value pins & specs (P-type)
    '1\tTEG_XL\tPFET_XL_01\tNOM\tFET\tDEFAULT\tDRAIN=1, GATE=2, SOURCE=3, BULK=4\tpolarity=P; vdd=1.35; width=2.0; length=0.1; num=1; vd_lin=0.05; i_target=1e-7; vd_sat=1.35\tIOFF,VT,IDSAT\tOK',
    // Valid positional pins (1,2,3,4) + auto-fill missing specs
    '2\tTEG_XL\tNFET_XL_02\tNOM\tFET\tIO\t5, 6, 7, 8\tpolarity=N; vdd=1.8\tIOFF,VT\tOK',
    // Invalid row 1: missing GATE pin
    '3\tTEG_XL\tBAD_XL_PIN\tNOM\tFET\tDEFAULT\tDRAIN=1, SOURCE=3, BULK=4\tpolarity=N; vdd=0.8\tIOFF\t오류',
    // Invalid row 2: non-numeric vdd + bad polarity + unknown category
    '4\tTEG_XL\tBAD_XL_SPEC\tNOM\tFET\tDEFAULT\t1, 2, 3, 4\tpolarity=Z; vdd=bad\tCAP\t오류',
  ].join('\n');

  const xlDutVal = validateDutImport(
    baseState,
    'FET',
    parseDelimitedText(excelViewDutTsv),
    'upsert',
    { autoFillSpecDefaults: true }
  );
  assert(
    xlDutVal.addCount === 2 && xlDutVal.errorCount === 2,
    `Excel-view DUT validation mismatch: add=${xlDutVal.addCount}, err=${xlDutVal.errorCount}`
  );
  assert(
    xlDutVal.rows[0].record.pins.join(',') === '1,2,3,4' &&
      xlDutVal.rows[0].record.specValues.vdd === '1.35' &&
      xlDutVal.rows[0].record.specValues.polarity === 'P',
    'Excel-view Key=Value pins/specs parse failed'
  );
  assert(
    xlDutVal.rows[1].record.pins.join(',') === '5,6,7,8' &&
      xlDutVal.rows[1].record.specValues.width === '1.0',
    'Excel-view positional pins + autoFillSpecDefaults failed'
  );
  assert(
    xlDutVal.rows[2].errors.some((e) => e.includes('필수 핀 미입력 (GATE)')),
    'Excel-view missing GATE pin not caught'
  );
  assert(
    xlDutVal.rows[3].errors.some((e) => e.includes('polarity')) &&
      xlDutVal.rows[3].errors.some((e) => e.includes('숫자 형식')) &&
      xlDutVal.rows[3].errors.some((e) => e.includes('없는 category')),
    'Excel-view bad polarity/numeric/category not caught'
  );

  // Excel-view Algorithm (; separated params + # + 사용 category 수 + '-' placeholder)
  const xlAlgTsv = [
    '#\talgorithm\tpin_keys\t파라미터\t출력 키\t사용 category 수',
    '1\txl_view_sdk\tPIN01, PIN02\t[소자]; VDD:REAL; [테스트]; DELAY_S:REAL\tOUT_A\t0',
  ].join('\n');
  const xlAlgVal = validateMasterImport(
    stateWithAlg,
    'algorithm',
    parseDelimitedText(xlAlgTsv),
    'upsert'
  );
  assert(xlAlgVal.addCount === 1 && xlAlgVal.errorCount === 0, 'Excel-view Algorithm import failed');
  assert(
    xlAlgVal.rows[0].record.params === '[소자]\nVDD:REAL\n[테스트]\nDELAY_S:REAL',
    `Excel-view Algorithm params semicolon restore failed: ${JSON.stringify(xlAlgVal.rows[0].record.params)}`
  );

  // Excel-view Type ('-' and '미정' placeholders cleaned)
  const xlTypeTsv = [
    '#\ttype\tsubtype\tpin_order\toptional_pins\tcategories\t스펙',
    '1\tXL_TYPE\t-\tP1, P2\t-\tCUSTOM_CAT\tvdd',
  ].join('\n');
  const xlTypeVal = validateMasterImport(
    stateWithAlg,
    'type',
    parseDelimitedText(xlTypeTsv),
    'upsert'
  );
  assert(
    xlTypeVal.addCount === 1 &&
      xlTypeVal.rows[0].record.subtypes === '' &&
      xlTypeVal.rows[0].record.optional_pins === '',
    'Excel-view Type placeholder cleanup failed'
  );
  console.log('[PASS] 5B. Excel-View unified format (DUT + Algorithm ; restore + Type placeholders + error detection) verified');

  const mergedWithXlDuts = mergeDutImport(mergedReplace.next, 'FET', xlDutVal, 'upsert', true);
  const mergedWithXlAlgs = mergeMasterImport(mergedAlgs.next, xlAlgVal as never, 'upsert', true);
  const mergedWithXlTypes = mergeMasterImport(mergedTypes.next, xlTypeVal as never, 'upsert', true);

  // ------------------------------------------------------------------
  // 6. Live SQLite DB Sync & TP_PLAN_ITEM Materialization Round-Trip
  // ------------------------------------------------------------------
  const API = 'http://127.0.0.1:8090/api/testplan';
  const nextState: TpState = {
    ...baseState,
    types: mergedWithXlTypes.next,
    items: mergedCats.next,
    algs: mergedWithXlAlgs.next,
    duts: mergedWithXlDuts.next,
  };

  const syncRes = await fetch(`${API}/state/sync`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ state: nextState }),
  });
  assert(syncRes.ok, `DB sync failed with HTTP ${syncRes.status}`);
  const syncJson = (await syncRes.json()) as { counts: Record<string, number> };
  console.log('[INFO] DB sync counts:', syncJson.counts);

  // Reload from SQLite DB to prove full persistence
  const loadRes = await fetch(`${API}/state`);
  assert(loadRes.ok, 'DB load failed');
  const loaded = ((await loadRes.json()) as { state: TpState }).state;

  const reloadedPfet = loaded.duts.find((d) => d.dut === 'PFET_E2E_NEW');
  const reloadedNfet = loaded.duts.find((d) => d.dut === 'NFET_01' && d.group === 'NOM');
  const reloadedXlPfet = loaded.duts.find((d) => d.dut === 'PFET_XL_01');
  const reloadedXlAlg = loaded.algs.find((a) => a.algorithm === 'xl_view_sdk');
  assert(reloadedPfet && reloadedPfet.specValues.vdd === '1.25', 'PFET_E2E_NEW not persisted in SQLite');
  assert(reloadedNfet && reloadedNfet.specValues.vdd === '1.25', 'NFET_01 upsert vdd=1.25 not persisted');
  assert(reloadedXlPfet && reloadedXlPfet.specValues.vdd === '1.35', 'Excel-view PFET_XL_01 not persisted');
  assert(
    reloadedXlAlg && reloadedXlAlg.params.includes('[소자]\nVDD:REAL'),
    'Excel-view xl_view_sdk algorithm not persisted with restored newlines'
  );
  assert(loaded.types.some((t) => t.type === 'GAN_FET'), 'GAN_FET type not persisted');
  assert(loaded.types.some((t) => t.type === 'XL_TYPE'), 'XL_TYPE type not persisted');
  assert(loaded.items.some((i) => i.item === 'CUSTOM_CAT'), 'CUSTOM_CAT category not persisted');
  assert(loaded.algs.some((a) => a.algorithm === 'custom_sdk'), 'custom_sdk algorithm not persisted');

  // Verify materialized TP_PLAN_ITEM in SQLite
  const planRes = await fetch(`${API}/plan?limit=200`);
  assert(planRes.ok, 'DB plan query failed');
  const planJson = (await planRes.json()) as {
    total: number;
    rows: Array<{
      DUT_NAME: string;
      MEAS_CODE: string;
      ERR_CNT: number;
      POLARITY: string;
      RESOLVED_VALUES_JSON: string;
    }>;
  };
  const pfetRows = planJson.rows.filter((r) => r.DUT_NAME === 'PFET_E2E_NEW');
  assert(
    pfetRows.length === 5,
    `Expected 5 plan rows for PFET_E2E_NEW, got ${pfetRows.length}`
  );
  const xlPfetRows = planJson.rows.filter((r) => r.DUT_NAME === 'PFET_XL_01');
  assert(
    xlPfetRows.length === 3 && xlPfetRows.every((r) => r.ERR_CNT === 0 && r.POLARITY === 'P'),
    `Expected 3 clean P-type plan rows for PFET_XL_01, got ${xlPfetRows.length}`
  );
  const ioffRow = pfetRows.find((r) => r.MEAS_CODE === 'IOFF');
  assert(ioffRow && ioffRow.ERR_CNT === 0, 'PFET_E2E_NEW IOFF row must have 0 errors');
  assert(ioffRow.POLARITY === 'P', 'PFET_E2E_NEW IOFF row polarity must be P');
  console.log(
    '[PASS] 6. Live SQLite DB persistence & TP_PLAN_ITEM materialization verified (PFET_E2E_NEW=5 rows, PFET_XL_01=3 rows, 0 errors, total=' +
      planJson.total +
      ')'
  );

  // Restore clean seed DB
  const resetRes = await fetch(`${API}/reset`, { method: 'POST' });
  await resetRes.text();
  assert(resetRes.ok, 'DB reset failed');
  console.log('[PASS] 7. SQLite DB cleanly restored to initial seed state');
  console.log('\nALL SMART IMPORT & DB E2E TESTS PASSED!');
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
