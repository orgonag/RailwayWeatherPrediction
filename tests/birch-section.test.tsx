// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import BirchSection from '../src/components/BirchSection';
import { ELFROS_AREA, SECTION_START, readDiscovery, reviewedBy, routeToBirch,
  type Drainage, type Reviewed } from '../src/map/birch-section';

vi.mock('../src/components/BirchDrainageMap', () => ({default:({areaVisible}:{areaVisible:boolean}) =>
  <div>{areaVisible ? 'Municipal boundary visible' : 'Drainage only'}</div>}));
const stamp = (minute:number) => new Date(SECTION_START+minute*60000).toISOString();
const shape: Drainage = {type:'FeatureCollection', drainage:{method:'Example model',sourceUrl:'https://example.org/data',areaKm2:1,limitations:'Example terrain.'},
  features:[
    ...['section','gauge','crossing'].map(kind=>({type:'Feature' as const, properties:{kind, sourceId:'example-site'}, geometry:{type:'Point' as const,coordinates:[5,5]}})),
    {type:'Feature', properties:{kind:'crossing-catchment'}, geometry:{type:'Polygon',coordinates:[
      [[0,0],[10,0],[10,10],[0,10],[0,0]],[[6,6],[7,6],[7,7],[6,7],[6,6]],
    ]}},
  ]};
const make = (path:string, minute:number): Reviewed => ({sourceLabel:'Example local publisher', location:'Example district',
  sourceUrl:'https://example.org/'+path,originalUrl:'https://example.org/'+path,hazard:'Road flooding', summary:'Example road notice.',
  publishedAt:stamp(minute), observedAt:null, scope:'area',areaId:ELFROS_AREA});
const area = make('notice',360);
const relay = {...make('share',370),originalUrl:area.originalUrl};
const other = {...make('other',350),summary:'Example other stream.',scope:'outside'};
const discovery = {startAt:stamp(0),endExclusive:stamp(1440),checkedAt:stamp(55_000),sources:[],candidates:[],reviewed:[relay,area,other]};

afterEach(()=>{cleanup();vi.unstubAllGlobals();});
it('routes reviewed scenes and verified assets, preserves polygon holes and leaves unlocated posts for review',()=>{
  expect(routeToBirch(area,shape)).toBe('area');
  expect(routeToBirch({...area,areaId:'different'},shape)).toBe('review');
  expect(routeToBirch({...area,scope:'located',sceneCoordinates:[3,3]},shape)).toBe('upstream');
  expect(routeToBirch({...area,scope:'located',sceneCoordinates:[6.5,6.5]},shape)).toBe('review');
  expect(routeToBirch({...area,scope:'located'},shape)).toBe('review');
  expect(routeToBirch({...area,scope:'located',sceneCoordinates:[3,3]},null)).toBe('review');
  expect(routeToBirch({...area,scope:'crossing',assetId:'example-site'},shape)).toBe('direct');
  expect(routeToBirch({...area,scope:'crossing',assetId:'another'},shape)).toBe('review');
  expect(routeToBirch(other,shape)).toBe('outside');
});
it('retains separately timed shares, deduplicates the same publication, rejects unsafe links',()=>{
  expect(reviewedBy([area,relay,area],SECTION_START,Date.parse(stamp(369)))).toEqual([area]);
  expect(reviewedBy([area,relay,relay],SECTION_START,Date.parse(stamp(370)))).toEqual([area,relay]);
  expect(readDiscovery({...discovery,reviewed:[{...area,originalUrl:'javascript:alert(1)'}]})).toBeNull();
});
it('replays posts and gauge measurements without revealing later evidence, and keeps live errors separate',async()=>{
  vi.stubGlobal('fetch',async(input:string)=>{
    const file=String(input).split('/').at(-1);
    if(file==='birch-april21-search.json')return Response.json(discovery);
    if(file==='birch-april21-amplification.json')return Response.json({date:'2026-04-21',sources:[{originalUrl:area.originalUrl}],shares:[{originalUrl:area.originalUrl,publishedAt:stamp(500),count:2}]});
    if(file==='birch-report-area.geojson')return Response.json({type:'Feature',properties:{areaId:ELFROS_AREA},geometry:{type:'Polygon',coordinates:[]}});
    if(file==='birch-section-drainage.geojson')return Response.json(shape);
    if(file==='birch-april21-gauge.json')return Response.json({station:'05MA011',date:'2026-04-21',sourceUrl:'https://example.org/gauge',
      readings:[{at:stamp(0),flow:2,level:1},{at:stamp(360),flow:7,level:2}]});
    return new Response('Unavailable',{status:503});
  });
  render(<BirchSection/>);
  const time = await screen.findByRole('slider');
  await screen.findByText('5 verified public posts');
  fireEvent.change(time,{target:{value:'359'}});
  expect(screen.getByText('Example other stream.')).toBeTruthy();
  expect(screen.queryByText('Example road notice.')).toBeNull();
  expect(screen.getByText('2.0 m³/s')).toBeTruthy();
  expect(screen.getByText('Drainage only')).toBeTruthy();
  fireEvent.change(time,{target:{value:'360'}});
  expect(screen.getByText('7.0 m³/s')).toBeTruthy();
  expect(screen.getByText('Municipal boundary visible')).toBeTruthy();
  expect(screen.getByText('2 verified public posts')).toBeTruthy();
  expect(screen.queryByText(/Public reshares by this time/)).toBeNull();
  fireEvent.click(screen.getByRole('button',{name:'Latest reports'}));
  await waitFor(()=>expect(screen.getByText('Search data unavailable')).toBeTruthy());
  expect(screen.queryByText('Example road notice.')).toBeNull();
  expect(screen.queryByText('7.0 m³/s')).toBeNull();
});
