// @vitest-environment jsdom
import {afterEach,expect,it,vi} from 'vitest';
import {cleanup,fireEvent,render,screen,waitFor,within} from '@testing-library/react';
import App from '../src/App';
import {ARMLEY_HASH, armleyRoute, armleyAssetLink} from '../src/map/armley-route';
import armleyInventory from '../research/tisdale/candidate-bridges.geojson?raw';
vi.mock('../src/components/TrackMap',()=>({default:()=>null}));

const pilot='#birch-reports';
const collection={type:'FeatureCollection',features:[]};
function openApp(hash=''){
  history.replaceState(null,'','/'+hash);
  vi.stubGlobal('fetch',async(url:string)=>{
    if(String(url).endsWith('network.json'))return Response.json({metadata:{},samples:[],subdivisions:[],tracks:collection,assets:collection});
    if(String(url).endsWith('.geojson'))return Response.json(collection);
    return Response.json({products:{},gauges:[],basins:[],stations:[],errors:[]});
  });
  return render(<App/>);
}
afterEach(()=>{cleanup();vi.unstubAllGlobals();history.replaceState(null,'','/');});

it('links the section inspection watches from the map and both study pages',async()=>{
  openApp();
  fireEvent.click(screen.getByRole('button',{name:'More tools'}));
  const comparison=screen.getByRole('link',{name:'Section inspection watches'});
  expect(comparison.getAttribute('href')).toBe('#compare-crossings');
  fireEvent.click(comparison);
  await screen.findByRole('heading',{name:'Birch Creek and Armley'});
  for(const hash of ['#armley-section','#birch-section']){
    window.location.hash=hash;
    expect((await screen.findByRole('link',{name:'Section inspection watches'})).getAttribute('href')).toBe('#compare-crossings');
    window.location.hash='#compare-crossings';
    await screen.findByRole('heading',{name:'Birch Creek and Armley'});
  }
});

it('finds the section replay by its inspection purpose',async()=>{
  openApp();
  fireEvent.change(screen.getByLabelText('Find a location'),{target:{value:'inspection'}});
  fireEvent.click(screen.getByRole('button',{name:/Section inspection watches/i}));
  expect(await screen.findByRole('heading',{name:'Birch Creek and Armley'})).toBeTruthy();
  expect(location.hash).toBe('#compare-crossings');
});

it('opens the Armley replay from corridor search and exposes a copyable menu link',async()=>{
  openApp();
  fireEvent.click(screen.getByRole('button',{name:'More tools'}));
  expect(screen.getByRole('link',{name:'Armley bridges & May replay'}).getAttribute('href')).toBe(ARMLEY_HASH);
  const field=screen.getByLabelText('Find a location');
  fireEvent.change(field,{target:{value:'Armley bridge'}});
  fireEvent.click(screen.getByRole('button',{name:/Armley bridge replay/i}));
  expect(await screen.findByRole('heading',{name:'Armley bridge replay'})).toBeTruthy();
  expect(location.hash).toBe(ARMLEY_HASH);
});

it('opens the selected public bridge and rejects unrelated assets and unknown routes',()=>{
  const inventory=JSON.parse(armleyInventory);
  for(const {properties:{source_id,research_id}} of inventory.features){
    const link=armleyAssetLink(source_id);
    expect(link).toBe(ARMLEY_HASH+'/'+research_id);
    expect(armleyRoute(link!)).toEqual({initialBridgeId:research_id});
  }
  expect(armleyAssetLink('unrelated')).toBeUndefined();
  expect(armleyRoute(ARMLEY_HASH+'/unknown')).toBeNull();
  expect(armleyRoute('#birch-week')).toBeNull();
});

it('opens the Birch pilot first in an expanded selection from its share URL',async()=>{
  openApp(pilot);
  const panel=await screen.findByRole('complementary',{name:'Selected location dashboard'});
  expect(within(panel).getByRole('button',{name:'Collapse details'}).getAttribute('aria-expanded')).toBe('true');
  expect(panel.querySelector('.selection-scroll')?.firstElementChild?.getAttribute('aria-label')).toBe('Birch Creek local reports');
  fireEvent.click(within(panel).getByRole('button',{name:'Close selection details'}));
  expect(location.hash).toBe('');
  expect(screen.queryByRole('complementary',{name:'Selected location dashboard'})).toBeNull();
});

it('preserves the normal landing, an ordinary copyable pilot link and browser back',async()=>{
  openApp();
  expect(screen.queryByRole('complementary',{name:'Selected location dashboard'})).toBeNull();
  fireEvent.click(screen.getByRole('button',{name:'More tools'}));
  const link=screen.getByRole('link',{name:'Birch Creek local reports'});
  expect(link.getAttribute('href')).toBe(pilot);
  fireEvent.click(link);
  await screen.findByRole('region',{name:'Birch Creek local reports'});
  history.back();
  await waitFor(()=>expect(screen.queryByRole('complementary',{name:'Selected location dashboard'})).toBeNull());
});
