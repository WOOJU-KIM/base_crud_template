import loadHighs, { type Highs } from 'highs';
import type { ProbeCardSpec, SolverParameters, SolverResult, WaferDie } from '../types';
import { solveWaferShotMapWithHighs } from './sparseMipCore';

const highsWasmUrl = new URL(
  '../../../node_modules/highs/build/highs.wasm',
  import.meta.url
).href;

export interface WorkerSolveRequest {
  requestId: number;
  waferDies: WaferDie[];
  probeCard: ProbeCardSpec;
  params: SolverParameters;
}

export interface WorkerSolveResponse {
  requestId: number;
  ok: boolean;
  result?: SolverResult;
  error?: string;
}

let highsPromise: Promise<Highs> | null = null;

function getHighsInstance(): Promise<Highs> {
  if (!highsPromise) {
    highsPromise = loadHighs({
      locateFile: () => highsWasmUrl,
    });
  }
  return highsPromise;
}

self.onmessage = async (event: MessageEvent<WorkerSolveRequest>) => {
  const { requestId, waferDies, probeCard, params } = event.data;
  try {
    const highs = await getHighsInstance();
    const result = solveWaferShotMapWithHighs(highs, waferDies, probeCard, params);
    const response: WorkerSolveResponse = {
      requestId,
      ok: true,
      result,
    };
    self.postMessage(response);
  } catch (err) {
    // Reset WASM instance if a low-level WebAssembly trap occurred so subsequent solves recover cleanly
    if (err instanceof WebAssembly.RuntimeError) {
      highsPromise = null;
    }
    const message = err instanceof Error ? err.message : String(err);
    const response: WorkerSolveResponse = {
      requestId,
      ok: false,
      error: message,
    };
    self.postMessage(response);
  }
};
