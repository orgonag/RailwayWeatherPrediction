import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {expect,it} from 'vitest';
import {ageLabel,chosenSample,locationLabel,nearbyReading,observationAge,parseLocations} from '../src/map/daily-dashboard';
import {HOUR} from '../src/map/weather';

const time=new Date('2024-03-05T18:00:00Z');
const place={id:'test-rail-a',subdivision:'Example Line',chainId:'west',positionKm:12,mp:null,lat:51,lon:-100};
const next={...place,id:'test-rail-b',positionKm:13};
it('matches the lightweight daily location catalogue to the published rail network',()=>{
  const read=(file:string)=>JSON.parse(readFileSync(resolve('public/data',file),'utf-8'));
  const network=read('network.json');
  const catalogue=parseLocations(read('daily-locations.json'));
  expect(catalogue?.samples).toEqual(network.samples);
  expect(catalogue?.subdivisions).toEqual(network.subdivisions.map(({name,extent}:{name:string;extent:string})=>({name,extent})));
});
it('restores a saved sample or a valid fallback and distinguishes parallel chain locations',()=>{
  expect(parseLocations({subdivisions:[],samples:[place]})).toBeNull();
  const catalog=parseLocations({subdivisions:[{name:'Example Line',extent:'Test region'}],samples:[place,next]})!;
  expect(chosenSample(catalog,next.id)).toEqual(next);
  expect(chosenSample(catalog,'retired')).toEqual(place);
  expect(locationLabel(place,[place,{...next,chainId:'east'}],[],[],[])).toBe('Chain 1 · km 12');
});
it('prefers a nearby usable current reading and keeps old or missing readings distinct',()=>{
  const gauges=[
    {lat:51,lon:-100,time:null},
    {lat:51.01,lon:-100,time:'2024-03-05T02:00:00Z'},
    {lat:51.05,lon:-100,time:'2024-03-05T17:00:00Z'},
    {lat:51.001,lon:-100,time:'2024-03-05T19:00:00Z'}];
  const nearest=(r:typeof gauges)=>nearbyReading(place,r,25,g=>g.time,6,time)?.item;
  expect(nearest(gauges)).toBe(gauges[2]);
  expect(nearest(gauges.slice(0,2))).toBe(gauges[1]);
  expect(nearest([gauges[0]])).toBe(gauges[0]);
  expect(nearest([{lat:53,lon:-100,time:time.toISOString()}])).toBeUndefined();
  expect(observationAge('invalid',time)).toBeNull();
  expect(observationAge('2024-03-06T18:00:00Z',time)).toBeNull();
  expect(ageLabel(24*HOUR)).toBe('1 d ago');
});
