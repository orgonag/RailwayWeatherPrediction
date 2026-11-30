// @vitest-environment jsdom
import {afterEach,expect,it,vi} from 'vitest';
import {cleanup,render,screen} from '@testing-library/react';
import {OfficialWarnings} from '../src/components/OfficialWarnings';
import {currentWarnings, warningsAt,corridorBounds,type OfficialAlert,type WarningSnapshot} from '../src/map/warnings';
import {nearestLocation} from '../src/map/locations';
const now=new Date('2023-01-15T12:00:00Z'),location={lat:52.1,lon:-104.1};
function bulletin(status:string,issued:string,id:string):OfficialAlert{
  return {id,type:'Feature',geometry:{type:'Polygon',coordinates:[[[-105,52],[-104,52],[-104,53],[-105,53],[-105,52]],
    [[-104.8,52.3],[-104.5,52.3],[-104.5,52.6],[-104.8,52.6],[-104.8,52.3]]]},
    properties:{alert_code:'EX',alert_name_en:'Example warning',alert_type:'warning',feature_id:'zone-test',
      feature_name_en:'Example area',status_en:status,publication_datetime:issued,validity_datetime:'2023-01-15T06:00:00Z',expiration_datetime:'2023-01-15T13:00:00Z'}};
}
const initial=bulletin('new','2023-01-15T10:00:00Z','record-test');
function snapshot(alerts:OfficialAlert[]):WarningSnapshot{return {fetchedAt:now.toISOString(),bounds:corridorBounds,alerts,sourceUrl:'https://example.test/data'};}
afterEach(()=>{cleanup();vi.unstubAllGlobals();});
it('matches polygons without holes, honors each effective, publication and expiry time',()=>{
  const s=snapshot([initial]);
  expect(warningsAt(s,location,now)).toEqual([initial]);
  expect(warningsAt(s,{lat:52.5,lon:-104.6},now)).toEqual([]);
  expect(warningsAt(s,{lat:48,lon:-104},now)).toBeNull();
  expect(warningsAt(s,location,new Date(initial.properties.expiration_datetime))).toEqual([]);
  expect(warningsAt(s,location,new Date('2023-01-15T09:30:00Z'))).toEqual([]);
  const upcoming={...initial,properties:{...initial.properties,validity_datetime:'2023-01-15T12:30:00Z'}};
  expect(warningsAt(snapshot([upcoming]),location,now)).toEqual([]);
});
it('chooses the last applicable revision independent of response order',()=>{
  const end=bulletin('ended','2023-01-15T11:00:00Z','cancel-test');
  const future=bulletin('updated','2023-01-15T12:30:00Z','future-test');
  expect(warningsAt(snapshot([end,future,initial]),location,now)).toEqual([]);
});
it('shows the exact official bulletin; stale or failed feeds cannot declare a clear location',()=>{
  const {rerender}=render(<OfficialWarnings snapshot={snapshot([initial])} location={location} now={now}/>);
  expect(screen.getByRole('link',{name:/Example warning/}).getAttribute('href')).toContain('/items/record-test?f=html');
  rerender(<OfficialWarnings snapshot={snapshot([])} location={location} now={now} failed/>);
  expect(screen.getByText(/Latest alert status unconfirmed/)).toBeTruthy();
  expect(screen.queryByText(/No active alerts/)).toBeNull();
});
it('distinguishes a recent empty regional scan from unavailable regional coverage on the overview',()=>{
  const {rerender}=render(<OfficialWarnings snapshot={snapshot([])} now={now}/>);
  expect(screen.getByText(/No active bulletins in the monitored region/i)).toBeTruthy();
  rerender(<OfficialWarnings snapshot={snapshot([])} now={now} failed/>);
  expect(screen.queryByText(/No active bulletins/i)).toBeNull();
  expect(screen.getByText(/status unconfirmed/i)).toBeTruthy();
  rerender(<OfficialWarnings now={now} failed/>);
  expect(screen.getByText(/warning status is unavailable/i)).toBeTruthy();
});
it('rejects a partial official download even when the first page was empty',async()=>{
  vi.stubGlobal('fetch',async()=>Response.json({type:'FeatureCollection',features:[],numberMatched:1,links:[]}));
  await expect(currentWarnings(new AbortController().signal)).rejects.toThrow('Incomplete');
});
it('bounds geographic context and preserves the original location',()=>{
  const point={lat:52,lon:-104},near={lat:52.01,lon:-104},far={lat:54,lon:-104};
  expect(nearestLocation(point,[far,near],25)?.item).toBe(near);
  expect(nearestLocation(point,[far],25)).toBeNull();
});
