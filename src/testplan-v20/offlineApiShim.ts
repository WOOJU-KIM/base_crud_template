import snapshot from './standaloneSnapshot.json';
import { computeLocalChanges, dutEntityKey, lockMapKey } from './changeSetEngine';
import type {
  ApprovalChangeInput,
  ApprovalLock,
  ApprovalRequest,
  DiffEntry,
  TpAlg,
  TpDut,
  TpItem,
  TpState,
  TpType,
} from './types';

function clone<T>(obj: T): T {
  return JSON.parse(JSON.stringify(obj)) as T;
}

function nowISO(): string {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(
    d.getHours()
  )}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
  });
}

export function installOfflineTestplanApi(): void {
  const initial = snapshot as unknown as {
    state: TpState;
    requests: ApprovalRequest[];
    locks: ApprovalLock[];
  };

  let dbState: TpState = clone(initial.state);
  let dbRequests: ApprovalRequest[] = clone(initial.requests);
  let dbLocks: ApprovalLock[] = clone(initial.locks);
  let nextReqId =
    dbRequests.reduce((mx, r) => Math.max(mx, r.request_id), 0) + 1;
  let nextStepId = 1000;
  let nextChangeId = 1000;

  const origFetch = window.fetch.bind(window);

  window.fetch = async (
    input: RequestInfo | URL,
    init?: RequestInit
  ): Promise<Response> => {
    const url =
      typeof input === 'string'
        ? input
        : input instanceof URL
        ? input.pathname
        : input.url;

    if (!url.startsWith('/api/testplan/')) {
      return origFetch(input, init);
    }

    const method = (init?.method ?? 'GET').toUpperCase();
    let body: Record<string, unknown> = {};
    if (typeof init?.body === 'string' && init.body.trim()) {
      try {
        body = JSON.parse(init.body) as Record<string, unknown>;
      } catch {
        return jsonResponse({ error: 'Invalid JSON' }, 400);
      }
    }

    // GET /api/testplan/state
    if (url === '/api/testplan/state' && method === 'GET') {
      return jsonResponse({
        rev_id: 1,
        counts: {
          duts: dbState.duts.length,
          plan_items: dbState.duts.length * 2,
          types: dbState.types.length,
          items: dbState.items.length,
          algs: dbState.algs.length,
          specs: dbState.specs.length,
        },
        state: clone(dbState),
      });
    }

    // GET /api/testplan/approvals
    if (url === '/api/testplan/approvals' && method === 'GET') {
      return jsonResponse({
        requests: clone(dbRequests),
        locks: clone(dbLocks),
      });
    }

    // POST /api/testplan/approvals
    if (url === '/api/testplan/approvals' && method === 'POST') {
      const title = String(body.title ?? '').trim();
      const reason = String(body.reason ?? '').trim();
      const requester = String(body.requester ?? '작성자').trim() || '작성자';
      const stepsIn = Array.isArray(body.steps)
        ? (body.steps as Array<{ role_label: string; approver_name: string }>)
        : [];
      const changesIn = Array.isArray(body.changes)
        ? (body.changes as ApprovalChangeInput[])
        : [];

      if (!title) return jsonResponse({ error: '결재 제목을 입력하세요' }, 400);
      if (stepsIn.length === 0)
        return jsonResponse({ error: '최소 1명 이상의 결재자를 지정하세요' }, 400);
      if (changesIn.length === 0)
        return jsonResponse({ error: '상신할 변경 항목을 선택하세요' }, 400);

      // Interlock #1: Lock check
      const lmap = new Map(
        dbLocks.map((lk) => [lockMapKey(lk.entity_type, lk.entity_key), lk])
      );
      for (const ch of changesIn) {
        const existing = lmap.get(lockMapKey(ch.entity_type, ch.entity_key));
        if (existing) {
          return jsonResponse(
            {
              code: 'ENTITY_LOCKED',
              error: `'${ch.entity_key}'(${ch.entity_type}) 항목은 이미 결재중(#${existing.request_id} · ${existing.locked_by})이어서 상신할 수 없습니다`,
            },
            409
          );
        }
      }

      // Compute diff entries by applying changes to a temp working copy
      const workingCopy = clone(dbState);
      for (const ch of changesIn) {
        if (ch.entity_type === 'type') {
          if (ch.op === 'DELETE') {
            workingCopy.types = workingCopy.types.filter(
              (t) => t.type !== ch.entity_key
            );
          } else if (ch.op === 'ADD') {
            workingCopy.types.push(ch.after as TpType);
          } else {
            workingCopy.types = workingCopy.types.map((t) =>
              t.type === ch.entity_key ? (ch.after as TpType) : t
            );
          }
        } else if (ch.entity_type === 'category') {
          if (ch.op === 'DELETE') {
            workingCopy.items = workingCopy.items.filter(
              (it) => it.item !== ch.entity_key
            );
          } else if (ch.op === 'ADD') {
            workingCopy.items.push(ch.after as TpItem);
          } else {
            workingCopy.items = workingCopy.items.map((it) =>
              it.item === ch.entity_key ? (ch.after as TpItem) : it
            );
          }
        } else if (ch.entity_type === 'algorithm') {
          if (ch.op === 'DELETE') {
            workingCopy.algs = workingCopy.algs.filter(
              (a) => a.algorithm !== ch.entity_key
            );
          } else if (ch.op === 'ADD') {
            workingCopy.algs.push(ch.after as TpAlg);
          } else {
            workingCopy.algs = workingCopy.algs.map((a) =>
              a.algorithm === ch.entity_key ? (ch.after as TpAlg) : a
            );
          }
        } else if (ch.entity_type === 'dut') {
          if (ch.op === 'DELETE') {
            workingCopy.duts = workingCopy.duts.filter(
              (d) => dutEntityKey(d) !== ch.entity_key
            );
          } else if (ch.op === 'ADD') {
            workingCopy.duts.push(ch.after as TpDut);
          } else {
            workingCopy.duts = workingCopy.duts.map((d) =>
              dutEntityKey(d) === ch.entity_key ? (ch.after as TpDut) : d
            );
          }
        }
      }

      const candidates = computeLocalChanges(dbState, workingCopy, []);
      const allEntries: DiffEntry[] = candidates.flatMap((c) => c.entries);
      const added = allEntries.filter((e) => e.action === 'add').length;
      const modified = allEntries.filter((e) => e.action === 'modify').length;
      const deleted = allEntries.filter((e) => e.action === 'delete').length;
      const hasDut = allEntries.some((e) => e.section === 'dut');
      const hasMaster = allEntries.some((e) => e.section !== 'dut');
      const scope =
        hasDut && hasMaster
          ? 'BOTH'
          : hasMaster
          ? 'MASTER'
          : hasDut
          ? 'DUT_SPEC'
          : 'NONE';

      const reqId = nextReqId++;
      const ts = nowISO();
      const newReq: ApprovalRequest = {
        request_id: reqId,
        title,
        reason,
        requester,
        scope,
        status: 'PENDING',
        current_step: 1,
        total_steps: stepsIn.length,
        diff: {
          added,
          modified,
          deleted,
          total: allEntries.length,
          scope,
          entries: allEntries,
        },
        steps: stepsIn.map((st, idx) => ({
          step_id: nextStepId++,
          request_id: reqId,
          step_order: idx + 1,
          role_label: st.role_label || '결재',
          approver_name: st.approver_name,
          status: idx === 0 ? 'PENDING' : 'WAITING',
          comment: '',
          decided_at: '',
        })),
        changes: changesIn.map((ch) => ({
          change_id: nextChangeId++,
          request_id: reqId,
          entity_type: ch.entity_type,
          entity_key: ch.entity_key,
          op: ch.op,
          base_rev: ch.base_rev,
          new_rev: 0,
          after_json: ch.after ? JSON.stringify(ch.after) : '',
        })),
        created_at: ts,
        decided_at: '',
      };

      dbRequests = [newReq, ...dbRequests];
      for (const ch of changesIn) {
        dbLocks.unshift({
          entity_type: ch.entity_type,
          entity_key: ch.entity_key,
          request_id: reqId,
          locked_by: requester,
          locked_at: ts,
          title,
        });
      }

      return jsonResponse({ ok: true, request: clone(newReq) });
    }

    // POST /api/testplan/approvals/{id}/decide or /cancel
    const m = url.match(/^\/api\/testplan\/approvals\/(\d+)\/(decide|cancel)$/);
    if (m && method === 'POST') {
      const reqId = Number(m[1]);
      const action = m[2];
      const req = dbRequests.find((r) => r.request_id === reqId);
      if (!req) return jsonResponse({ error: '결재 요청을 찾을 수 없습니다' }, 404);
      if (req.status !== 'PENDING')
        return jsonResponse({ error: '이미 처리된 결재 요청입니다' }, 400);

      const ts = nowISO();
      if (action === 'cancel') {
        req.status = 'CANCELED';
        req.decided_at = ts;
        dbLocks = dbLocks.filter((lk) => lk.request_id !== reqId);
        return jsonResponse({ ok: true });
      }

      const decision = String(body.decision ?? '').toUpperCase();
      const comment = String(body.comment ?? '').trim();
      if (decision === 'REJECTED' && !comment) {
        return jsonResponse({ error: '반려 사유를 입력하세요' }, 400);
      }

      const step = req.steps.find((s) => s.step_order === req.current_step);
      if (step) {
        step.status = decision === 'APPROVED' ? 'APPROVED' : 'REJECTED';
        step.comment = comment;
        step.decided_at = ts;
      }

      if (decision === 'REJECTED') {
        req.status = 'REJECTED';
        req.decided_at = ts;
        dbLocks = dbLocks.filter((lk) => lk.request_id !== reqId);
      } else if (req.current_step < req.total_steps) {
        req.current_step += 1;
        const nextSt = req.steps.find((s) => s.step_order === req.current_step);
        if (nextSt) nextSt.status = 'PENDING';
      } else {
        // Final approval: apply changes to dbState & bump individual rev_no
        for (const ch of req.changes ?? []) {
          const newRev = ch.op === 'DELETE' ? 0 : ch.base_rev + 1;
          ch.new_rev = newRev;
          const afterObj = ch.after_json ? JSON.parse(ch.after_json) : null;
          if (ch.entity_type === 'type') {
            if (ch.op === 'DELETE') {
              dbState.types = dbState.types.filter((t) => t.type !== ch.entity_key);
            } else if (ch.op === 'ADD' && afterObj) {
              dbState.types.push({ ...afterObj, rev_no: newRev });
            } else if (afterObj) {
              dbState.types = dbState.types.map((t) =>
                t.type === ch.entity_key ? { ...afterObj, rev_no: newRev } : t
              );
            }
          } else if (ch.entity_type === 'category') {
            if (ch.op === 'DELETE') {
              dbState.items = dbState.items.filter((i) => i.item !== ch.entity_key);
            } else if (ch.op === 'ADD' && afterObj) {
              dbState.items.push({ ...afterObj, rev_no: newRev });
            } else if (afterObj) {
              dbState.items = dbState.items.map((i) =>
                i.item === ch.entity_key ? { ...afterObj, rev_no: newRev } : i
              );
            }
          } else if (ch.entity_type === 'algorithm') {
            if (ch.op === 'DELETE') {
              dbState.algs = dbState.algs.filter((a) => a.algorithm !== ch.entity_key);
            } else if (ch.op === 'ADD' && afterObj) {
              dbState.algs.push({ ...afterObj, rev_no: newRev });
            } else if (afterObj) {
              dbState.algs = dbState.algs.map((a) =>
                a.algorithm === ch.entity_key ? { ...afterObj, rev_no: newRev } : a
              );
            }
          } else if (ch.entity_type === 'dut') {
            if (ch.op === 'DELETE') {
              dbState.duts = dbState.duts.filter(
                (d) => dutEntityKey(d) !== ch.entity_key
              );
            } else if (ch.op === 'ADD' && afterObj) {
              dbState.duts.push({ ...afterObj, rev_no: newRev });
            } else if (afterObj) {
              dbState.duts = dbState.duts.map((d) =>
                dutEntityKey(d) === ch.entity_key
                  ? { ...afterObj, rev_no: newRev }
                  : d
              );
            }
          }
        }
        req.status = 'APPROVED';
        req.decided_at = ts;
        dbLocks = dbLocks.filter((lk) => lk.request_id !== reqId);
      }

      return jsonResponse({ ok: true, request: clone(req) });
    }

    // POST /api/testplan/reset
    if (url === '/api/testplan/reset' && method === 'POST') {
      dbState = clone(initial.state);
      dbRequests = clone(initial.requests);
      dbLocks = clone(initial.locks);
      return jsonResponse({ ok: true, state: clone(dbState) });
    }

    return jsonResponse({ ok: true });
  };
}
