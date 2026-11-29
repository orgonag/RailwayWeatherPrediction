import { useState } from 'react';
import { dailyOutlook, outlookFresh, temperatureAt, type TemperatureForecast } from '../map/temperature-outlook';
import { fmt, timeLabel } from '../lib/presentation';

export default function TemperatureOutlook({forecast,now,at,onTime}:{forecast?:TemperatureForecast;now:Date;at:Date;onTime?:(date:Date)=>void}){
 const [days,setDays]=useState<3|7>(3),daily=dailyOutlook(forecast,now,days),fresh=outlookFresh(forecast,now);
 const value=temperatureAt(forecast,at);
 const start=daily[0].start.getTime(),end=start+days*24*3600000;
 const points=forecast?.hourly.time.map((time,i)=>({time:Date.parse(time),value:forecast.hourly.temperatureC[i]})).filter(p=>p.time>=start&&p.time<end)??[];
 const values=points.flatMap(p=>p.value===null?[]:[p.value]),low=values.length?Math.min(...values)-2:-5,high=values.length?Math.max(...values)+2:5;
 const x=(time:number)=>36+(time-start)/(end-start)*264,y=(v:number)=>90-(v-low)/(high-low)*68;
 let previous=false;const path=points.map(p=>{if(p.value===null){previous=false;return '';}const segment=`${previous?'L':'M'}${x(p.time).toFixed(1)},${y(p.value).toFixed(1)}`;previous=true;return segment;}).join(' ');
 return <section className='temperature-outlook' aria-label='Temperature outlook'>
   <div className='selection-section-heading'><h3>Temperature outlook</h3><div className='outlook-period' role='group' aria-label='Temperature outlook period'>{([3,7] as const).map(day=><button key={day} aria-pressed={day===days} onClick={()=>setDays(day)}>{day} days</button>)}</div></div>
   <div className='outlook-selected'><div><span>Forecast</span><strong aria-label='Forecast temperature at selected time'>{value===null?'Unavailable':fmt(value)+' °C'}</strong></div><span>{timeLabel(at.toISOString())} CST</span></div>
   {!forecast?<p className='selection-context'>Forecast unavailable. Try Refresh.</p>:<>
     <table className='outlook-table'><caption>Daily high / low · °C · CST</caption><thead><tr><th>Day</th><th>High</th><th>Low</th></tr></thead><tbody>{daily.map((d,i)=><tr key={d.date}><th><button onClick={()=>onTime?.(new Date(d.start.getTime()+12*3600000))} disabled={!onTime}>{i===0?'Today':d.start.toLocaleDateString('en-CA',{timeZone:'America/Regina',weekday:'short',month:'short',day:'numeric'})}</button></th><td>{d.high===null?'—':fmt(d.high,0)+'°'}</td><td>{d.low===null?'—':fmt(d.low,0)+'°'}</td></tr>)}</tbody></table>
     <svg viewBox='0 0 320 120' role='img' aria-label={`${days}-day temperature forecast in degrees Celsius`}>
       {[low,(low+high)/2,high].map(v=><g key={v}><line x1='36' x2='300' y1={y(v)} y2={y(v)} stroke='#e3e9e6'/><text x='30' y={y(v)+3} textAnchor='end'>{fmt(v,0)}°</text></g>)}
       {low<=0&&high>=0&&<line x1='36' x2='300' y1={y(0)} y2={y(0)} stroke='#94aebe' strokeDasharray='3 3'/>}
       <path d={path} fill='none' stroke='#286e92' strokeWidth='2'/>
       {at.getTime()>=start&&at.getTime()<end&&<line x1={x(at.getTime())} x2={x(at.getTime())} y1='16' y2='94' stroke='#d99b3b' strokeDasharray='3 3'/>}
       {daily.map(d=><text key={d.date} x={x(d.start.getTime()+12*3600000)} y='111' textAnchor='middle'>{d.start.toLocaleDateString('en-CA',{timeZone:'America/Regina',weekday:'short'})}</text>)}
     </svg>
     {!fresh&&<p className='selection-source-line needs-refresh'>Forecast needs refresh · {timeLabel(forecast.fetchedAt)} CST</p>}
     <p className='selection-context'>Open-Meteo forecast · updated {timeLabel(forecast.fetchedAt)} CST</p>
   </>}
 </section>;
}
