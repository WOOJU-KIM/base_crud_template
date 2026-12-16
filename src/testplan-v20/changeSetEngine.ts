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

export function dutEntityKey(d: Pick<TpDut, 'module' | 'dut' | 'group'>): string {
  return `${(d.module ?? '').trim()}::${(d.dut ?? '').trim()}::${(d.group ?? '').trim()}`;
}

export function lockMapKey(entityType: EntityType, entityKey: string): string {
  return `${entityType}::${entityKey}`;
}

export function buildLockMap(locks: ApprovalLock[]): Map<string, ApprovalLock> {
  const m = new Map<string, ApprovalLock>();
  for (const lk of locks) {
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

  // 1. Types
  const pubTypes = new Map(published.types.map((t) => [t.type, t]));
  const wrkTypes = new Map(working.types.map((t) => [t.type, t]));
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
  const wrkItems = new Map(working.items.map((it) => [it.item, it]));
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
  const wrkAlgs = new Map(working.algs.map((al) => [al.algorithm, al]));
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

  // 4. DUTs
  const pubDuts = new Map(published.duts.map((d) => [dutEntityKey(d), d]));
  const wrkDuts = new Map(working.duts.map((d) => [dutEntityKey(d), d]));
  for (const [k, a] of wrkDuts) {
    const b = pubDuts.get(k);
    if (!b) {
      out.push({
        id: lockMapKey('dut', k),
        entity_type: 'dut',
        entity_key: k,
        op: 'ADD',
        base_rev: 0,
        after: a,
        entries: [
          {
            section: 'dut',
            action: 'add',
            key: k,
            field: '신규 DUT',
            beforeVal: '',
            afterVal: `type=${a.type}, items=[${a.items}]`,
          },
        ],
        lock: lmap.get(lockMapKey('dut', k)),
      });
    } else {
      const entries: DiffEntry[] = [];
      pushDiff(entries, 'dut', k, 'type', b.type, a.type);
      pushDiff(entries, 'dut', k, 'subtype', b.subtype, a.subtype);
      pushDiff(entries, 'dut', k, 'pins', normPins(b.pins), normPins(a.pins));
      pushDiff(entries, 'dut', k, 'categories', b.items, a.items);
      pushDiff(entries, 'dut', k, 'specs', normSpecs(b.specValues), normSpecs(a.specValues));
      if (entries.length > 0) {
        out.push({
          id: lockMapKey('dut', k),
          entity_type: 'dut',
          entity_key: k,
          op: 'MODIFY',
          base_rev: b.rev_no ?? 1,
          after: a,
          entries,
          lock: lmap.get(lockMapKey('dut', k)),
        });
      }
    }
  }
  for (const [k, b] of pubDuts) {
    if (!wrkDuts.has(k)) {
      out.push({
        id: lockMapKey('dut', k),
        entity_type: 'dut',
        entity_key: k,
        op: 'DELETE',
        base_rev: b.rev_no ?? 1,
        entries: [
          {
            section: 'dut',
            action: 'delete',
            key: k,
            field: 'DUT 삭제',
            beforeVal: `type=${b.type}, items=[${b.items}]`,
            afterVal: '',
          },
        ],
        lock: lmap.get(lockMapKey('dut', k)),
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
