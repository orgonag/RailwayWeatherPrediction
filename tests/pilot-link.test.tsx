// @vitest-environment jsdom
import {afterEach,expect,it,vi} from 'vitest';
import {cleanup,fireEvent,render,screen,waitFor,within} from '@testing-library/react';
import App from '../src/App';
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
