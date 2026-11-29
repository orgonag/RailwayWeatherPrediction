import { useState } from 'react';
import type { Metric, Network, Sample, WeatherSnapshot } from '../types';
import { fmt, metricColor, metricValue, timeLabel } from '../lib/presentation';
import { summarizeWeather } from '../lib/weather';
import { forecastFresh, sumHours } from '../map/weather';
export interface LinearProps { network: Network; subdivision: string; weather: WeatherSnapshot | null; now: Date; selectedAt?:Date; periodStart?:Date; periodHours?:number; selected: string; onSelect: (sample: Sample) => void }
export default function LinearWeather({network,subdivision,weather,now,selectedAt=now,periodStart,periodHours,selected,onSelect}: LinearProps) {
  const [metric,setMetric]=useState<Metric>(periodHours?'rain':'temperature');
  const samples=network.samples.filter(s=>s.subdivision===subdivision).sort((a,b)=>(a.mp??Infinity)-(b.mp??Infinity));
  const unit=metric==='temperature'?'°C':metric==='rain'?'mm in preceding hour':'km/h gusts';
  const outdated=samples.some(s=>!forecastFresh(weather?.points[s.id],now));
  const hours=[0,3,6,9,12,18,24,36,48,60,72];
  return <div className="linear-view">
    <div className="section-heading"><div><h2>{subdivision} forecast</h2></div><select aria-label="Linear weather metric" value={metric} onChange={e=>setMetric(e.target.value as Metric)}><option value="temperature">Temperature · °C</option><option value="rain">Hourly precipitation · mm</option><option value="wind">Wind gusts · km/h</option></select></div>
    <p className="note">Forecasts at selected railway locations. From {timeLabel(selectedAt.toISOString())} CST.</p>
    {outdated&&<p className='selection-source-line needs-refresh'>Some forecasts need refresh.</p>}
    {periodStart&&periodHours&&<p>Selected period: {periodStart.toLocaleString('en-CA',{timeZone:'America/Regina'})} to {new Date(periodStart.getTime()+periodHours*3600000).toLocaleString('en-CA',{timeZone:'America/Regina'})} CST. The last column sums this period.</p>}
    <div className="table-scroll"><table className="weather-table"><thead><tr><th>Calculated position</th>{hours.map(h=><th key={h}>{timeLabel(new Date(selectedAt.getTime()+h*3600000).toISOString())}</th>)}<th>{periodHours?`${periodHours}h precipitation · mm`:'24-hour precipitation · mm'}</th></tr></thead><tbody>{samples.map(s=>{
      const p=weather?.points[s.id],summary=summarizeWeather(p,selectedAt),water=periodStart&&periodHours?(forecastFresh(p,now)?sumHours(p,'precipitation',periodStart,periodHours):null):summary.rain24Mm;
      return <tr key={s.id} className={selected===s.id?'selected':''}><th><button onClick={()=>onSelect(s)} aria-pressed={selected===s.id}><span className="track-dot"/>{s.mp===null?'Mileage unavailable':`Mile ${fmt(s.mp,1)}`}</button></th>{hours.map(h=>{const v=metricValue(p,metric,selectedAt,h);return <td key={h} style={{background: v===null?'#f1f3ef':`${metricColor(v,metric)}24`}} title={`${unit}${!forecastFresh(p,now)?' · stale source':''}`}>{v===null?<span className="unavailable">Unavailable</span>:fmt(v,metric==='rain'?1:0)}</td>})}<td className="rain-total">{water===null?'Unavailable':`${fmt(water)} mm`}{!forecastFresh(p,now)&&<small>stale source</small>}</td></tr>
    })}</tbody></table></div>
    <div className="legend"><span className="dot" style={{background:'#70a5c5'}}/>Lower value <span className="dot" style={{background:'#c79b49'}}/>Higher value <span className="muted">{unit} · CST</span></div>
    <details className="panel-details"><summary>Sources & details</summary><p>Open-Meteo grid forecasts, sampled about every 32 km plus track endpoints. Mileage is calculated from public anchors. Hourly precipitation is the amount for the hour ending at the displayed time. Missing hours remain unavailable.</p></details>
  </div>;
}
