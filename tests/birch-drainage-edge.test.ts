import { describe, expect, it } from 'vitest';
import { routeToBirch, type Drainage, type Reviewed } from '../src/map/birch-section';

const drainage: Drainage = {
  type: 'FeatureCollection',
  drainage: {method: 'Test grid', areaKm2: null, limitations: '', sourceUrl: 'https://example.com'},
  features: [{
    type: 'Feature', properties: {kind: 'crossing-catchment'},
    geometry: {type: 'Polygon', coordinates: [
      [[-104,52],[-103.9,52],[-103.9,52.1],[-104,52.1],[-104,52]],
      [[-103.96,52.04],[-103.95,52.04],[-103.95,52.05],[-103.96,52.05],[-103.96,52.04]],
    ]},
  }],
};

function located(lon: number, lat: number, sceneUncertaintyM?: number): Reviewed {
  return {scope:'located', sceneCoordinates:[lon,lat], sceneUncertaintyM,
    originalUrl:'https://example.com/post',sourceUrl:'https://example.com/post',sourceLabel:'Test',
    summary:'', location:'', hazard:'', publishedAt:'2020-01-01T12:00:00Z', observedAt:null};
}

describe('crossing catchment location uncertainty', () => {
  it('sends points just inside, on and outside the boundary to review', () => {
    for (const lon of [-104.0001, -104, -103.9999]) {
      expect(routeToBirch(located(lon, 52.06), drainage)).toBe('review');
    }
  });
  it('checks hole edges as well as the outer ring', () => {
    expect(routeToBirch(located(-103.9601, 52.045), drainage)).toBe('review');
    expect(routeToBirch(located(-103.955, 52.045), drainage)).toBe('review');
  });
  it('uses a larger reported uncertainty and keeps precise interior reports eligible', () => {
    expect(routeToBirch(located(-103.998, 52.06), drainage)).toBe('upstream');
    expect(routeToBirch(located(-103.998, 52.06, 200), drainage)).toBe('review');
    expect(routeToBirch(located(-103.98, 52.06, 200), drainage)).toBe('upstream');
    expect(routeToBirch(located(-103.98, 52.06, -1), drainage)).toBe('review');
  });
});
