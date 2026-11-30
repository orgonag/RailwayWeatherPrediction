import {lazy, Suspense, useEffect, useState} from 'react';
import {BookOpen, CloudSun, Route} from 'lucide-react';
import {armleyRoute} from './map/armley-route';
import './workspace.css';

const WeatherSummary=lazy(()=>import('./components/DailyDashboard'));
const WashoutStudies=lazy(()=>import('./components/WashoutStudies'));
const CorridorMap=lazy(()=>import('./CorridorMap'));
const CrossingComparison=lazy(()=>import('./components/CrossingComparison'));
const BirchSection=lazy(()=>import('./components/BirchSection'));
const ArmleySection=lazy(()=>import('./components/ArmleySection'));
const birchModes={'#birch-section':'replay','#birch-week':'week','#birch-latest':'latest'} as const;

function WorkspaceHeader({studies}:{studies:boolean}) {
  return <header className="workspace-header"><div className="workspace-bar">
    <a className="workspace-brand" href="#dashboard" aria-label="Railway Weather home">
      <span aria-hidden="true"><Route size={21}/></span> Railway Weather
    </a>
    <nav aria-label="Workspaces">
      <a href="#dashboard" aria-current={studies?undefined:'page'}><CloudSun size={17}/> Daily dashboard</a>
      <a href="#washout-studies" aria-current={studies?'page':undefined}><BookOpen size={17}/> Washout studies</a>
    </nav>
  </div></header>;
}

export default function App() {
  const [hash,setHash]=useState(()=>location.hash);
  useEffect(()=>{
    const sync=()=>setHash(location.hash);
    window.addEventListener('hashchange',sync);
    window.addEventListener('popstate',sync);
    return ()=>{window.removeEventListener('hashchange',sync);window.removeEventListener('popstate',sync);};
  },[]);
  const armley=armleyRoute(hash);
  const birch=Object.hasOwn(birchModes,hash) ? birchModes[hash as keyof typeof birchModes] : undefined;
  const compare=hash==='#compare-crossings';
  const summary=hash==='#daily-summary';
  const studies=hash==='#washout-studies';
  const research=!!(compare || armley || birch);
  const title=compare?'Section inspection watches':armley?'Armley bridge replay':birch?'Birch Creek replay':studies?'Washout studies':summary?'Weather summary':'Railway weather and water map';
  useEffect(()=>{document.title=title+' · Railway Weather';},[title]);
  const loading=<main className="workspace-loading" role="status">Loading {title.toLowerCase()}…</main>;

  if(research) {
    return <Suspense fallback={loading}>
      {compare ? <CrossingComparison/> : armley ? <ArmleySection key={hash} initialBridgeId={armley.initialBridgeId}/> : <BirchSection mode={birch!}/>}
    </Suspense>;
  }
  const map=!summary && !studies;
  return <div className={map?'workspace-shell workspace-map-shell':'workspace-shell'} key={studies?'studies':summary?'summary':'map'}>
    {!map&&<WorkspaceHeader studies={studies}/>}
    <Suspense fallback={loading}>{map?<CorridorMap/>:studies?<WashoutStudies/>:<WeatherSummary/>}</Suspense>
  </div>;
}
