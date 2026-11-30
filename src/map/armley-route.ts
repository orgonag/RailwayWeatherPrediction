import candidateInventory from '../../research/tisdale/candidate-bridges.geojson?raw';

export const ARMLEY_HASH = '#armley-section';
const inventory: { features: {properties: {source_id: string; research_id: string}}[] } = JSON.parse(candidateInventory);
const bridgesByAsset = new Map(inventory.features.map(({properties: p}) => [p.source_id, p.research_id]));

export function armleyAssetLink(assetId: string): string | undefined {
  const bridge = bridgesByAsset.get(assetId);
  return bridge ? ARMLEY_HASH + '/' + bridge : undefined;
}

export function armleyRoute(hash: string): {initialBridgeId?: string} | null {
  if (hash === ARMLEY_HASH) return {};
  if (!hash.startsWith(ARMLEY_HASH + '/')) return null;
  const initialBridgeId = hash.slice(ARMLEY_HASH.length + 1);
  return [...bridgesByAsset.values()].includes(initialBridgeId) ? {initialBridgeId} : null;
}
