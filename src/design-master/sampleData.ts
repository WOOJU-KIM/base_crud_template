import {
  formatCoordKey,
  type DesignMappingItem,
  type DesignMasterRecord,
  type ModuleAngle,
  type ModuleItem,
  type SiteEntry,
  type WaferCoord,
} from './types';

/**
 * Generate circular wafer die coordinates (45 dies in radius ~3.8 grid).
 * X increases to the right, Y increases upward.
 */
export function generateWaferCoords(): WaferCoord[] {
  const coords: WaferCoord[] = [];
  const radius = 3.7;
  for (let y = 3; y >= -3; y--) {
    for (let x = -3; x <= 3; x++) {
      const dist = Math.hypot(x, y);
      if (dist <= radius) {
        const zone: WaferCoord['zone'] =
          dist <= 1.5 ? 'Center' : dist <= 2.7 ? 'Mid' : 'Edge';
        coords.push({
          id: formatCoordKey(x, y),
          x,
          y,
          zone,
        });
      }
    }
  }
  return coords;
}

export const SAMPLE_WAFER_COORDS: WaferCoord[] = generateWaferCoords();

const MODULE_GROUPS = [
  'TEG_NMOS',
  'TEG_PMOS',
  'CAP_MIM',
  'RES_POLY',
  'VIA_CHAIN',
  'SRAM_BIT',
  'ESD_CLAMP',
  'RING_OSC',
  'PAD_ALIGN',
  'ISO_LEAK',
];

/**
 * Generates 50 non-overlapping sample modules inside a die.
 * - 35 horizontal modules (angle 0°, 2000 x 54) arranged in 5 columns x 7 rows on the left/center
 * - 15 vertical modules (angle 270°, 54 x 2000) arranged in 5 columns x 3 rows on the right
 * All (x, y) coordinates represent the bottom-left corner of the module rectangle.
 */
export function createSampleModules(): ModuleItem[] {
  const modules: ModuleItem[] = [];
  let idx = 1;

  // 35 horizontal modules (0°: width=2000, height=54)
  // 5 columns (step 2400) x 7 rows (step 900)
  for (let row = 0; row < 7; row++) {
    for (let col = 0; col < 5; col++) {
      const group = MODULE_GROUPS[(idx - 1) % MODULE_GROUPS.length];
      const numStr = String(idx).padStart(2, '0');
      const x = 400 + col * 2400;
      const y = 600 + row * 950;
      const angle: ModuleAngle = 0;

      modules.push({
        id: `MOD_${numStr}`,
        name: `M${numStr}_${group}`,
        x,
        y,
        isUsed: idx <= 12,
        isRef: idx === 1,
        angle,
        offsetX: 0,
        offsetY: 0,
      });
      idx++;
    }
  }

  // 15 vertical modules (270°: width=54, height=2000)
  // 5 columns (step 700) x 3 rows (step 2350) positioned to the right of horizontal blocks
  for (let row = 0; row < 3; row++) {
    for (let col = 0; col < 5; col++) {
      const group = MODULE_GROUPS[(idx - 1) % MODULE_GROUPS.length];
      const numStr = String(idx).padStart(2, '0');
      const x = 12800 + col * 720;
      const y = 400 + row * 2350;
      const angle: ModuleAngle = 270;

      modules.push({
        id: `MOD_${numStr}`,
        name: `M${numStr}_${group}_V`,
        x,
        y,
        isUsed: idx >= 36 && idx <= 40,
        isRef: false,
        angle,
        offsetX: 0,
        offsetY: 0,
      });
      idx++;
    }
  }

  return modules;
}

export function cloneModules(modules: ModuleItem[]): ModuleItem[] {
  return modules.map((m) => ({ ...m }));
}

export const INITIAL_SITES: SiteEntry[] = [
  {
    id: 'site-1',
    name: 'Site 1 (Center)',
    coordsText: '0,0|1,0|-1,0|0,1|0,-1',
    coordIds: ['0,0', '1,0', '-1,0', '0,1', '0,-1'],
    description: '중앙 기준 5포인트',
  },
  {
    id: 'site-2',
    name: 'Site 2 (Edge)',
    coordsText: '3,0|-3,0|0,3|0,-3',
    coordIds: ['3,0', '-3,0', '0,3', '0,-3'],
    description: '외곽 4방위 모니터링',
  },
];

export const INITIAL_DESIGN_RECORDS: DesignMasterRecord[] = [
  {
    id: 'dsn-101',
    designCode: 'DSN-2026-001',
    designName: 'N3E 로직 TEG 기본 레이아웃',
    author: '김도현',
    createdAt: '2026-12-10 14:22',
    status: '승인완료',
    siteCount: 2,
    coordCount: 9,
    usedModuleCount: 17,
    refModuleName: 'M01_TEG_NMOS',
    sitesSummary: '0,0|1,0|-1,0|0,1|0,-1',
    comment: '표준 0°/270° 패드 오프셋 검증 완료',
  },
  {
    id: 'dsn-102',
    designCode: 'DSN-2026-002',
    designName: 'HBM4 I/O 패드 오프셋 보정안',
    author: '이서연',
    createdAt: '2026-12-12 09:45',
    status: '결재대기',
    siteCount: 3,
    coordCount: 12,
    usedModuleCount: 22,
    refModuleName: 'M05_VIA_CHAIN',
    sitesSummary: '0,0|2,0|-2,0|0,2|0,-2',
    comment: '270° 세로 모듈 Y축 보정 반영',
  },
  {
    id: 'dsn-103',
    designCode: 'DSN-2026-003',
    designName: 'CIS 픽셀 어레이 엣지 시편',
    author: '박지훈',
    createdAt: '2026-12-13 17:10',
    status: '반려',
    siteCount: 1,
    coordCount: 4,
    usedModuleCount: 10,
    refModuleName: 'M09_PAD_ALIGN',
    sitesSummary: '3,0|-3,0|0,3|0,-3',
    comment: 'Ref 모듈 지정 재검토 필요',
  },
];

export const INITIAL_MAPPING_ITEMS: DesignMappingItem[] = [
  {
    id: 'map-1',
    productCode: 'PRD-N3E-8800',
    deviceFamily: 'Logic 3nm',
    processStep: 'M1_PCM',
    designCode: 'DSN-2026-001',
    designName: 'N3E 로직 TEG 기본 레이아웃',
    mappedAt: '2026-12-11 10:15',
    isActive: true,
  },
  {
    id: 'map-2',
    productCode: 'PRD-HBM4-16H',
    deviceFamily: 'DRAM HBM4',
    processStep: 'FINAL_PAD',
    designCode: 'DSN-2026-002',
    designName: 'HBM4 I/O 패드 오프셋 보정안',
    mappedAt: '2026-12-12 16:40',
    isActive: true,
  },
];
