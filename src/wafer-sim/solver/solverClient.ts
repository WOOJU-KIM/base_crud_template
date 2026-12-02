import type { ProbeCardSpec, SolverParameters, SolverResult, WaferDie } from '../types';
import type { WorkerSolveRequest, WorkerSolveResponse } from './solver.worker';

class SolverWorkerManager {
  private worker: Worker | null = null;
  private nextRequestId = 1;
  private pending = new Map<
    number,
    {
      resolve: (res: SolverResult) => void;
      reject: (err: Error) => void;
    }
  >();

  private ensureWorker(): Worker {
    if (!this.worker) {
      this.worker = new Worker(new URL('./solver.worker.ts', import.meta.url), {
        type: 'module',
      });

      this.worker.onmessage = (event: MessageEvent<WorkerSolveResponse>) => {
        const { requestId, ok, result, error } = event.data;
        const entry = this.pending.get(requestId);
        if (!entry) return;
        this.pending.delete(requestId);
        if (ok && result) {
          entry.resolve(result);
        } else {
          entry.reject(new Error(error ?? 'Solver worker failed'));
        }
      };

      this.worker.onerror = (err) => {
        const errorObj = new Error(err.message || 'Solver Web Worker runtime error');
        for (const [, entry] of this.pending) {
          entry.reject(errorObj);
        }
        this.pending.clear();
        this.worker?.terminate();
        this.worker = null;
      };
    }
    return this.worker;
  }

  public solve(
    waferDies: WaferDie[],
    probeCard: ProbeCardSpec,
    params: SolverParameters
  ): Promise<SolverResult> {
    const worker = this.ensureWorker();
    const requestId = this.nextRequestId++;

    return new Promise<SolverResult>((resolve, reject) => {
      this.pending.set(requestId, { resolve, reject });
      const payload: WorkerSolveRequest = {
        requestId,
        waferDies,
        probeCard,
        params,
      };
      worker.postMessage(payload);
    });
  }

  /**
   * 실행 중인 무거운 작업이나 25매 연속 배치 작업을 즉시 강제 중단할 때 Worker를 재생성합니다.
   */
  public abortAll(): void {
    if (this.worker) {
      this.worker.terminate();
      this.worker = null;
    }
    const abortErr = new Error('SOLVE_ABORTED');
    for (const [, entry] of this.pending) {
      entry.reject(abortErr);
    }
    this.pending.clear();
  }
}

export const solverClient = new SolverWorkerManager();
