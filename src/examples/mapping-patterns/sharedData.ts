export interface MapParent {
  id: string;
  code: string;
  name: string;
  deviceFamily: string;
  processStep: string;
  owner: string;
  updatedAt: string;
}

export interface TextChildItem {
  id: string;
  parentId: string;
  text: string;
  note?: string;
  createdAt: string;
}

export const MAP_PARENTS: MapParent[] = [
  {
    id: 'p-1',
    code: 'PRD-N3E-8800',
    name: 'N3E 플래그십 AP',
    deviceFamily: 'Logic 3nm',
    processStep: 'M1_PCM',
    owner: '김도현',
    updatedAt: '2026-12-14 15:20',
  },
  {
    id: 'p-2',
    code: 'PRD-HBM4-16H',
    name: 'HBM4 16단 스택',
    deviceFamily: 'DRAM HBM4',
    processStep: 'FINAL_PAD',
    owner: '이서연',
    updatedAt: '2026-12-13 11:05',
  },
  {
    id: 'p-3',
    code: 'PRD-N2P-9100',
    name: 'N2P AI 가속기',
    deviceFamily: 'Logic 2nm',
    processStep: 'M1_PCM',
    owner: '박지훈',
    updatedAt: '2026-12-12 09:40',
  },
  {
    id: 'p-4',
    code: 'PRD-CIS-200M',
    name: '200MP 이미지 센서',
    deviceFamily: 'CIS Sensor',
    processStep: 'EDS_SORT',
    owner: '최유진',
    updatedAt: '2026-12-11 17:30',
  },
  {
    id: 'p-5',
    code: 'PRD-PMIC-450',
    name: '전력관리 IC 450',
    deviceFamily: 'Analog',
    processStep: 'FINAL_PAD',
    owner: '정민수',
    updatedAt: '2026-12-10 13:15',
  },
];

export const INITIAL_TEXT_CHILDREN: TextChildItem[] = [
  {
    id: 'tc-1',
    parentId: 'p-1',
    text: 'VTH_NMOS_CORE',
    note: '코어 문턱전압 기준',
    createdAt: '2026-12-14 15:21',
  },
  {
    id: 'tc-2',
    parentId: 'p-1',
    text: 'IDSAT_PMOS_IO',
    note: 'I/O 포화전류',
    createdAt: '2026-12-14 15:22',
  },
  {
    id: 'tc-3',
    parentId: 'p-1',
    text: 'LEAK_GATE_STD',
    note: '게이트 누설',
    createdAt: '2026-12-14 15:25',
  },
  {
    id: 'tc-4',
    parentId: 'p-2',
    text: 'TSV_RES_CHAIN_01',
    note: 'TSV 저항 체인',
    createdAt: '2026-12-13 11:10',
  },
  {
    id: 'tc-5',
    parentId: 'p-2',
    text: 'PAD_CONTACT_CAP',
    note: '패드 접촉 용량',
    createdAt: '2026-12-13 11:15',
  },
  {
    id: 'tc-6',
    parentId: 'p-4',
    text: 'DARK_CURRENT_PX',
    note: '암전류 모니터링',
    createdAt: '2026-12-11 17:42',
  },
];

export function nowStamp(): string {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(
    d.getHours()
  )}:${p(d.getMinutes())}`;
}
