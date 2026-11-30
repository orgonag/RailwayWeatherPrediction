// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import App from '../src/App';
import SearchCoverage from '../src/components/BirchSearchCoverage';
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
it('preserves older snapshots and validates optional public link provenance',()=>{
  expect(readDiscovery(discovery)).toEqual(discovery);
  const reference = {publisherId:'wsa-archive', articleUrl:'https://wsask.ca/sample/',
    articlePublishedAt:stamp(10), firstSeenAt:stamp(99)};
  const post = {platform:'x',postUrl:'https://x.com/i/status/70001',publishedAt:null,citations:[reference]};
  expect(readDiscovery({...discovery,linkedPosts:[post]})).toBeTruthy();
  expect(readDiscovery({...discovery,linkedPosts:[{...post,publishedAt:stamp(10)}]})).toBeNull();
  expect(readDiscovery({...discovery,linkedPosts:[{...post,citations:[{...reference,articleUrl:'https://imposter.test/'}]}]})).toBeNull();
  expect(readDiscovery({...discovery,linkedPosts:[{...post,citations:[{...reference,firstSeenAt:stamp(2)}]}]})).toBeNull();
  const municipal = {status:'snapshot-only',checkedAt:stamp(99),scanned:null,detail:'Only current cards are visible.',posts:[]};
  expect(readDiscovery({...discovery,municipalFacebook:municipal})).toBeTruthy();
  const card = {postUrl:'https://www.facebook.com/sample/posts/70003',firstSeenAt:stamp(10),reason:'Sample card'};
  expect(readDiscovery({...discovery,municipalFacebook:{...municipal,posts:[card]}})).toBeNull();
  expect(readDiscovery({...discovery,municipalFacebook:{...municipal,status:'ok',posts:[{...card,postUrl:'javascript:x'}]}})).toBeNull();
});
it('exposes publisher citations and retained public cards only from their respective first sightings',()=>{
  const data = readDiscovery({...discovery,sources:[{id:'wsa-archive',label:'Example bulletin archive',status:'ok',scanned:1,detail:''}],
    linkedPosts:[{platform:'x',postUrl:'https://x.com/i/status/70001',publishedAt:null,citations:[
      {publisherId:'wsa-archive',articleUrl:'https://wsask.ca/sample/',articlePublishedAt:stamp(10),firstSeenAt:stamp(45)},
    ]}],municipalFacebook:{status:'unavailable',scanned:null,checkedAt:stamp(100),detail:'Retained earlier cards.',posts:[
      {postUrl:'https://www.facebook.com/sample/posts/70003',reason:'Example municipal card',firstSeenAt:stamp(44),lastSeenAt:stamp(60)},
    ]}})!;
  const {rerender} = render(<SearchCoverage data={data} asOf={Date.parse(stamp(43))}/>);
  fireEvent.click(screen.getByText('Search coverage and unreviewed links'));
  expect(screen.queryByText(/Example municipal card/)).toBeNull();
  expect(screen.queryByText('Social posts cited by publishers')).toBeNull();
  rerender(<SearchCoverage data={data} asOf={Date.parse(stamp(44))}/>);
  expect(screen.getByRole('link',{name:/Example municipal card/})).toBeTruthy();
  expect(screen.queryByText(/last seen/i)).toBeNull();
  expect(screen.queryByText('Social posts cited by publishers')).toBeNull();
  rerender(<SearchCoverage data={data} asOf={Date.parse(stamp(45))}/>);
  expect(screen.getByRole('link',{name:/X post/}).getAttribute('href')).toBe('https://x.com/i/status/70001');
  expect(screen.getByRole('link',{name:/Example bulletin archive/}).getAttribute('href')).toBe('https://wsask.ca/sample/');
  rerender(<SearchCoverage data={data}/>);
  expect(screen.getByText(/last seen/i)).toBeTruthy();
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
  window.history.replaceState(null,'','#birch-section');
  render(<App/>);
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
it('opens the week by URL, filters by Saskatchewan day and keeps live links and day reshares separate',async()=>{
  const weekStartMinute = -6*1440;
  const early = {...make('early',weekStartMinute),scope:'regional',summary:'Example earlier road closure.'};
  const advisory = {...make('advisory',weekStartMinute+2*1440),scope:'regional',hazard:'High-flow advisory',
    sourceUrl:'https://x.com/sample/status/70002',originalUrl:'https://wsask.ca/example-bulletin/',summary:'Example regional outlook.'};
  const after = {...make('after',1440),summary:'Example next-day publication.'};
  const files:string[] = [];
  vi.stubGlobal('fetch',async(input:string)=>{
    const file = String(input).split('/').at(-1)!;
    files.push(file);
    if (file==='birch-april15-21-search.json') return Response.json({...discovery,startAt:stamp(weekStartMinute),
      reviewed:[early,advisory,relay,area,after]});
    if (file==='birch-april21-search.json') return Response.json(discovery);
    if (file==='birch-april21-amplification.json') return Response.json({date:'2026-04-21',sources:[{originalUrl:area.originalUrl}],
      shares:[{originalUrl:area.originalUrl,publishedAt:stamp(500),count:2}]});
    if (file==='birch-section-drainage.geojson') return Response.json(shape);
    return new Response('Unavailable',{status:503});
  });
  window.history.replaceState(null,'','#birch-week');
  render(<App/>);
  await screen.findByText('4 reviewed posts');
  expect(screen.getByText(/3 underlying reports/)).toBeTruthy();
  expect(screen.getByRole('link',{name:/Original X post/}).getAttribute('href')).toBe(advisory.sourceUrl);
  expect(screen.getByRole('link',{name:/Agency bulletin/}).getAttribute('href')).toBe(advisory.originalUrl);
  expect(screen.getByText('High-flow advisory')).toBeTruthy();
  expect(screen.queryByText('Example next-day publication.')).toBeNull();
  expect(screen.queryByText(/Public reshares by this time/)).toBeNull();
  expect(screen.queryByRole('slider')).toBeNull();
  const through = screen.getByRole('combobox',{name:'Show posts through the end of'});
  fireEvent.change(through,{target:{value:'1'}});
  expect(screen.getByText('1 reviewed post')).toBeTruthy();
  expect(screen.queryByText(advisory.summary)).toBeNull();
  fireEvent.change(through,{target:{value:'2'}});
  expect(screen.getByText('2 reviewed posts')).toBeTruthy();
  expect(screen.getByText(advisory.summary)).toBeTruthy();
  fireEvent.click(screen.getByRole('button',{name:'April 21 replay'}));
  await screen.findByText('5 verified public posts');
  expect(window.location.hash).toBe('#birch-section');
  expect(screen.queryByRole('combobox')).toBeNull();
  expect(screen.queryByText(early.summary)).toBeNull();
  expect(files).not.toContain('local-reports.json');
});
