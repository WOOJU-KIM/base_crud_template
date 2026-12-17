import type {
  ApprovalChangeInput,
  ApprovalLock,
  DiffEntry,
  EntityType,
  TpDut,
  TpState,
} from './types';

export interface LocalChangeCandidate {
  id: string; // `${entity_type}::${entity_key}`
  entity_type: EntityType;
  entity_key: string;
  op: 'ADD' | 'MODIFY' | 'DELETE';
  base_rev: number;
  after?: unknown;
  entries: DiffEntry[];
  lock?: ApprovalLock;
}

export function dutEntityKey(
  d: Pick<TpDut, 'module' | 'dut' | 'group' | 'type' | 'subtype'>
): string {
  return `${(d.module ?? '').trim()}::${(d.dut ?? '').trim()}::${(d.group ?? '').trim() || 'DEFAULT'}::${(d.type ?? '').trim()}::${(d.subtype ?? '').trim() || 'DEFAULT'}`;
}

export function lockMapKey(entityType: EntityType, entityKey: string): string {
  return `${entityType}::${entityKey}`;
}

export const DEFAULT_BASE_PART_ID = 'N2_LOGIC::__BASE__';

export function filterLocksForPart(
  locks: ApprovalLock[],
  partId?: string
): ApprovalLock[] {
  const curPart = (partId || DEFAULT_BASE_PART_ID).trim();
  return locks.filter((lk) => {
    if (lk.entity_type !== 'module') return true;
    const lkPart = (lk.part_id || DEFAULT_BASE_PART_ID).trim();
    return lkPart === curPart;
  });
}

export function buildLockMap(
  locks: ApprovalLock[],
  partId?: string
): Map<string, ApprovalLock> {
  const m = new Map<string, ApprovalLock>();
  const scoped = partId ? filterLocksForPart(locks, partId) : locks;
  for (const lk of scoped) {
    m.set(lockMapKey(lk.entity_type, lk.entity_key), lk);
  }
  return m;
}

function normPins(pins: string[] | undefined): string {
  const arr = [...(pins ?? [])];
  while (arr.length > 0 && !(arr[arr.length - 1] ?? '').trim()) {
    arr.pop();
  }
  return arr.join(', ');
}

function normSpecs(m: Record<string, string> | undefined): string {
  if (!m) return '';
  return Object.keys(m)
    .sort()
    .filter((k) => (m[k] ?? '').trim() !== '')
    .map((k) => `${k}=${m[k]}`)
    .join(', ');
}

export function computeLocalChanges(
  published: TpState,
  working: TpState,
  locks: ApprovalLock[]
): LocalChangeCandidate[] {
  const lmap = buildLockMap(locks);
  const out: LocalChangeCandidate[] = [];

  const pushDiff = (
    entries: DiffEntry[],
    section: EntityType,
    key: string,
    field: string,
    b: string | undefined,
    a: string | undefined
  ) => {
    const bv = (b ?? '').trim();
    const av = (a ?? '').trim();
    if (bv !== av) {
      entries.push({
        section,
        action: 'modify',
        key,
        field,
        beforeVal: bv,
        afterVal: av,
      });
    }
  };

  // 1. Types (exclude _pendingDelete rows from active working set so they produce DELETE changes)
  const pubTypes = new Map(published.types.map((t) => [t.type, t]));
  const wrkTypes = new Map(
    working.types.filter((t) => !t._pendingDelete).map((t) => [t.type, t])
  );
  for (const [k, a] of wrkTypes) {
    const b = pubTypes.get(k);
    if (!b) {
      out.push({
        id: lockMapKey('type', k),
        entity_type: 'type',
        entity_key: k,
        op: 'ADD',
        base_rev: 0,
        after: a,
        entries: [
          {
            section: 'type',
            action: 'add',
            key: k,
            field: '신규 Type',
            beforeVal: '',
            afterVal: `pins=[${a.pin_order}]`,
          },
        ],
        lock: lmap.get(lockMapKey('type', k)),
      });
    } else {
      const entries: DiffEntry[] = [];
      pushDiff(entries, 'type', k, 'subtypes', b.subtypes, a.subtypes);
      pushDiff(entries, 'type', k, 'pin_order', b.pin_order, a.pin_order);
      pushDiff(entries, 'type', k, 'optional_pins', b.optional_pins, a.optional_pins);
      pushDiff(entries, 'type', k, 'categories', b.categories, a.categories);
      pushDiff(entries, 'type', k, 'polarity', b.polarity, a.polarity);
      pushDiff(entries, 'type', k, 'specs', b.specs, a.specs);
      pushDiff(entries, 'type', k, 'memo', b.memo, a.memo);
      if (entries.length > 0) {
        out.push({
          id: lockMapKey('type', k),
          entity_type: 'type',
          entity_key: k,
          op: 'MODIFY',
          base_rev: b.rev_no ?? 1,
          after: a,
          entries,
          lock: lmap.get(lockMapKey('type', k)),
        });
      }
    }
  }
  for (const [k, b] of pubTypes) {
    if (!wrkTypes.has(k)) {
      out.push({
        id: lockMapKey('type', k),
        entity_type: 'type',
        entity_key: k,
        op: 'DELETE',
        base_rev: b.rev_no ?? 1,
        entries: [
          {
            section: 'type',
            action: 'delete',
            key: k,
            field: 'Type 삭제',
            beforeVal: `pins=[${b.pin_order}]`,
            afterVal: '',
          },
        ],
        lock: lmap.get(lockMapKey('type', k)),
      });
    }
  }

  // 2. Categories (items)
  const pubItems = new Map(published.items.map((it) => [it.item, it]));
  const wrkItems = new Map(
    working.items.filter((it) => !it._pendingDelete).map((it) => [it.item, it])
  );
  for (const [k, a] of wrkItems) {
    const b = pubItems.get(k);
    if (!b) {
      out.push({
        id: lockMapKey('category', k),
        entity_type: 'category',
        entity_key: k,
        op: 'ADD',
        base_rev: 0,
        after: a,
        entries: [
          {
            section: 'category',
            action: 'add',
            key: k,
            field: '신규 Category',
            beforeVal: '',
            afterVal: `alg=${a.algorithm}`,
          },
        ],
        lock: lmap.get(lockMapKey('category', k)),
      });
    } else {
      const entries: DiffEntry[] = [];
      pushDiff(entries, 'category', k, 'algorithm', b.algorithm, a.algorithm);
      pushDiff(entries, 'category', k, 'use_pins', b.use_pins, a.use_pins);
      pushDiff(entries, 'category', k, 'required_specs', b.required_specs, a.required_specs);
      pushDiff(entries, 'category', k, 'optional_specs', b.optional_specs, a.optional_specs);
      pushDiff(entries, 'category', k, 'params', b.params, a.params);
      pushDiff(entries, 'category', k, 'pin_map', b.pin_map, a.pin_map);
      pushDiff(entries, 'category', k, 'output_map', b.output_map, a.output_map);
      pushDiff(entries, 'category', k, 'memo', b.memo, a.memo);
      if (entries.length > 0) {
        out.push({
          id: lockMapKey('category', k),
          entity_type: 'category',
          entity_key: k,
          op: 'MODIFY',
          base_rev: b.rev_no ?? 1,
          after: a,
          entries,
          lock: lmap.get(lockMapKey('category', k)),
        });
      }
    }
  }
  for (const [k, b] of pubItems) {
    if (!wrkItems.has(k)) {
      out.push({
        id: lockMapKey('category', k),
        entity_type: 'category',
        entity_key: k,
        op: 'DELETE',
        base_rev: b.rev_no ?? 1,
        entries: [
          {
            section: 'category',
            action: 'delete',
            key: k,
            field: 'Category 삭제',
            beforeVal: `alg=${b.algorithm}`,
            afterVal: '',
          },
        ],
        lock: lmap.get(lockMapKey('category', k)),
      });
    }
  }

  // 3. Algorithms
  const pubAlgs = new Map(published.algs.map((al) => [al.algorithm, al]));
  const wrkAlgs = new Map(
    working.algs.filter((al) => !al._pendingDelete).map((al) => [al.algorithm, al])
  );
  for (const [k, a] of wrkAlgs) {
    const b = pubAlgs.get(k);
    if (!b) {
      out.push({
        id: lockMapKey('algorithm', k),
        entity_type: 'algorithm',
        entity_key: k,
        op: 'ADD',
        base_rev: 0,
        after: a,
        entries: [
          {
            section: 'algorithm',
            action: 'add',
            key: k,
            field: '신규 Algorithm',
            beforeVal: '',
            afterVal: a.algorithm,
          },
        ],
        lock: lmap.get(lockMapKey('algorithm', k)),
      });
    } else {
      const entries: DiffEntry[] = [];
      pushDiff(entries, 'algorithm', k, 'pins', b.pins, a.pins);
      pushDiff(entries, 'algorithm', k, 'params', b.params, a.params);
      pushDiff(entries, 'algorithm', k, 'outputs', b.outputs, a.outputs);
      pushDiff(entries, 'algorithm', k, 'memo', b.memo, a.memo);
      if (entries.length > 0) {
        out.push({
          id: lockMapKey('algorithm', k),
          entity_type: 'algorithm',
          entity_key: k,
          op: 'MODIFY',
          base_rev: b.rev_no ?? 1,
          after: a,
          entries,
          lock: lmap.get(lockMapKey('algorithm', k)),
        });
      }
    }
  }
  for (const [k, b] of pubAlgs) {
    if (!wrkAlgs.has(k)) {
      out.push({
        id: lockMapKey('algorithm', k),
        entity_type: 'algorithm',
        entity_key: k,
        op: 'DELETE',
        base_rev: b.rev_no ?? 1,
        entries: [
          {
            section: 'algorithm',
            action: 'delete',
            key: k,
            field: 'Algorithm 삭제',
            beforeVal: b.algorithm,
            afterVal: '',
          },
        ],
        lock: lmap.get(lockMapKey('algorithm', k)),
      });
    }
  }

  // 4. Modules (grouped DUTs — preserves exact DUT order inside each module!)
  const groupByModule = (duts: TpDut[]) => {
    const m = new Map<string, TpDut[]>();
    for (const d of duts) {
      const mod = (d.module ?? '').trim() || 'DEFAULT';
      const arr = m.get(mod) ?? [];
      arr.push(d);
      m.set(mod, arr);
    }
    return m;
  };
  const dutLocalKey = (d: TpDut) =>
    `${(d.dut ?? '').trim()} (${(d.group ?? '').trim() || 'DEFAULT'} · ${(d.type ?? '').trim()}/${(d.subtype ?? '').trim() || 'DEFAULT'})`;

  const pubMods = groupByModule(published.duts);
  const wrkMods = groupByModule(working.duts.filter((d) => !d._pendingDelete));

  for (const [modName, afterDuts] of wrkMods) {
    const beforeDuts = pubMods.get(modName);
    if (!beforeDuts || beforeDuts.length === 0) {
      out.push({
        id: lockMapKey('module', modName),
        entity_type: 'module',
        entity_key: modName,
        op: 'ADD',
        base_rev: 0,
        after: afterDuts,
        entries: [
          {
            section: 'module',
            action: 'add',
            key: modName,
            field: `신규 모듈 (${afterDuts.length} DUT)`,
            beforeVal: '',
            afterVal: afterDuts
              .map((d, i) => `${i + 1}. ${dutLocalKey(d)} [${d.type}]`)
              .join('\n'),
          },
        ],
        lock: lmap.get(lockMapKey('module', modName)),
      });
    } else {
      const entries: DiffEntry[] = [];
      const bOrder = beforeDuts.map(dutLocalKey);
      const aOrder = afterDuts.map(dutLocalKey);
      if (bOrder.join(',') !== aOrder.join(',')) {
        entries.push({
          section: 'module',
          action: 'modify',
          key: modName,
          field: 'DUT 순서',
          beforeVal: bOrder.join(', '),
          afterVal: aOrder.join(', '),
        });
      }
      const bMap = new Map(beforeDuts.map((d) => [dutLocalKey(d), d]));
      const aMap = new Map(afterDuts.map((d) => [dutLocalKey(d), d]));
      for (const a of afterDuts) {
        const dk = dutLocalKey(a);
        const b = bMap.get(dk);
        if (!b) {
          entries.push({
            section: 'module',
            action: 'add',
            key: modName,
            field: `DUT 추가 · ${dk}`,
            beforeVal: '',
            afterVal: `type=${a.type}, items=[${a.items}]`,
          });
          continue;
        }
        pushDiff(entries, 'module', modName, `${dk} · type`, b.type, a.type);
        pushDiff(entries, 'module', modName, `${dk} · subtype`, b.subtype, a.subtype);
        pushDiff(entries, 'module', modName, `${dk} · pins`, normPins(b.pins), normPins(a.pins));
        pushDiff(entries, 'module', modName, `${dk} · categories`, b.items, a.items);
        pushDiff(entries, 'module', modName, `${dk} · specs`, normSpecs(b.specValues), normSpecs(a.specValues));
      }
      for (const b of beforeDuts) {
        const dk = dutLocalKey(b);
        if (!aMap.has(dk)) {
          entries.push({
            section: 'module',
            action: 'delete',
            key: modName,
            field: `DUT 삭제 · ${dk}`,
            beforeVal: `type=${b.type}, items=[${b.items}]`,
            afterVal: '',
          });
        }
      }
      if (entries.length > 0) {
        const modRev = Math.max(...beforeDuts.map((d) => d.rev_no ?? 1), 1);
        out.push({
          id: lockMapKey('module', modName),
          entity_type: 'module',
          entity_key: modName,
          op: 'MODIFY',
          base_rev: modRev,
          after: afterDuts,
          entries,
          lock: lmap.get(lockMapKey('module', modName)),
        });
      }
    }
  }
  for (const [modName, beforeDuts] of pubMods) {
    if (!wrkMods.has(modName)) {
      const modRev = Math.max(...beforeDuts.map((d) => d.rev_no ?? 1), 1);
      out.push({
        id: lockMapKey('module', modName),
        entity_type: 'module',
        entity_key: modName,
        op: 'DELETE',
        base_rev: modRev,
        entries: [
          {
            section: 'module',
            action: 'delete',
            key: modName,
            field: `모듈 삭제 (${beforeDuts.length} DUT)`,
            beforeVal: beforeDuts
              .map((d, i) => `${i + 1}. ${dutLocalKey(d)} [${d.type}]`)
              .join('\n'),
            afterVal: '',
          },
        ],
        lock: lmap.get(lockMapKey('module', modName)),
      });
    }
  }

  return out;
}

export function toChangeInputs(
  candidates: LocalChangeCandidate[]
): ApprovalChangeInput[] {
  return candidates.map((c) => ({
    entity_type: c.entity_type,
    entity_key: c.entity_key,
    op: c.op,
    base_rev: c.base_rev,
    after: c.op === 'DELETE' ? undefined : c.after,
  }));
}
