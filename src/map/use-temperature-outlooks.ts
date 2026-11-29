import { useCallback, useEffect, useRef, useState } from 'react';
import type { TemperatureObservation } from '../types';
import { mergeOutlooks, outlookFresh, refreshOutlooks, type TemperatureForecast, type TemperatureForecastSnapshot } from './temperature-outlook';

/** A failed update keeps dated forecasts; station observations are never changed. */
export function useTemperatureOutlooks(stations:TemperatureObservation[],ids:string){
 const [forecasts,setForecasts]=useState<Record<string,TemperatureForecast>>({}),[loaded,setLoaded]=useState(false),[loading,setLoading]=useState(false),[error,setError]=useState(''),[request,setRequest]=useState(0);
 const current=useRef(forecasts),catalogue=useRef(stations);current.current=forecasts;catalogue.current=stations;
 const retry=useCallback(()=>{setError('');setRequest(n=>n+1);},[]);
 useEffect(()=>{const abort=new AbortController();fetch(import.meta.env.BASE_URL+'data/temperature-forecast.json',{signal:abort.signal}).then(r=>{if(!r.ok)throw Error();return r.json();}).then((snapshot:TemperatureForecastSnapshot)=>{if(snapshot.stations&&!abort.signal.aborted)setForecasts(p=>mergeOutlooks(p,snapshot.stations));}).catch(()=>{}).finally(()=>{if(!abort.signal.aborted)setLoaded(true);});return()=>abort.abort();},[]);
 useEffect(()=>{
  if(!loaded||!ids){setLoading(false);return;}const abort=new AbortController();
  const needed=ids.split(',').map(id=>catalogue.current.find(s=>s.id===id)).filter((s):s is TemperatureObservation=>!!s&&(request>0||!outlookFresh(current.current[s.id],new Date())));
  if(!needed.length){setLoading(false);return;}
  setLoading(true);setError('');
  void (async()=>{let failures=0;for(let i=0;i<needed.length&&!abort.signal.aborted;i+=10){try{const next=await refreshOutlooks(needed.slice(i,i+10),abort.signal);if(!abort.signal.aborted)setForecasts(p=>mergeOutlooks(p,next));}catch{if(!abort.signal.aborted)failures++;}}
   if(!abort.signal.aborted){setLoading(false);if(failures)setError('Some temperature forecasts could not update. Try Refresh.');}
  })();return()=>abort.abort();
 },[ids,loaded,request]);
 return {forecasts,loading,error,retry};
}
