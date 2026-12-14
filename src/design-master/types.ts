export type ModuleAngle = 0 | 270;

export interface WaferCoord {
  id: string;
  x: number;
  y: number;
  zone: 'Center' | 'Mid' | 'Edge';
}

export interface SiteEntry {
  id: string;
  name: string;
  /** Pipe-delimited coordinate string, e.g. "0,0|1,0|-1,0" */
  coordsText: string;
  coordIds: string[];
  description?: string;
}

export interface ModuleItem {
  id: string;
  name: string;
  /** Bottom-left corner X (µm), right is + */
  x: number;
  /** Bottom-left corner Y (µm), up is + */
  y: number;
  isUsed: boolean;
  isRef: boolean;
  angle: ModuleAngle;
  offsetX: number;
  offsetY: number;
}

export interface EffectiveCoord {
  effX: number;
  effY: number;
}

export interface FinalModuleRow extends ModuleItem {
  effX: number;
  effY: number;
  finalX: number;
  finalY: number;
}

export type DesignApprovalStatus = '결재대기' | '승인완료' | '반려';

export interface DesignMasterRecord {
  id: string;
  designCode: string;
  designName: string;
  author: string;
  createdAt: string;
  status: DesignApprovalStatus;
  siteCount: number;
  coordCount: number;
  usedModuleCount: number;
  refModuleName: string;
  sitesSummary: string;
  comment?: string;
}

export interface DesignMappingItem {
  id: string;
  productCode: string;
  deviceFamily: string;
  processStep: string;
  designCode: string;
  designName: string;
  mappedAt: string;
  isActive: boolean;
}

export type DesignSubMenu = 'new' | 'review-approval' | 'mapping';

export const MODULE_LENGTH = 2000;
export const MODULE_WIDTH = 54;

/**
 * Computes effective bottom-left coordinate after applying offset.
 * - angle 0:   X right (+), Y up (+)   -> (x + offsetX, y + offsetY)
 * - angle 270: X right (+), Y down (+) -> (x + offsetX, y - offsetY)
 */
export function computeEffectiveCoord(mod: Pick<ModuleItem, 'x' | 'y' | 'angle' | 'offsetX' | 'offsetY'>): EffectiveCoord {
  const effX = mod.x + mod.offsetX;
  const effY = mod.angle === 270 ? mod.y - mod.offsetY : mod.y + mod.offsetY;
  return { effX, effY };
}

/**
 * Computes final relative coordinates where the Ref module is (0, 0).
 */
export function computeFinalModuleRows(modules: ModuleItem[]): FinalModuleRow[] {
  const used = modules.filter((m) => m.isUsed);
  const refMod = used.find((m) => m.isRef) ?? used[0];
  const refEff = refMod ? computeEffectiveCoord(refMod) : { effX: 0, effY: 0 };

  return used.map((m) => {
    const { effX, effY } = computeEffectiveCoord(m);
    return {
      ...m,
      effX,
      effY,
      finalX: effX - refEff.effX,
      finalY: effY - refEff.effY,
    };
  });
}

export function formatCoordKey(x: number, y: number): string {
  return `${x},${y}`;
}

export function formatCoordsPipe(coords: Array<{ x: number; y: number }>): string {
  return coords.map((c) => `${c.x},${c.y}`).join('|');
}
