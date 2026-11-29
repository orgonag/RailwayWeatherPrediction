// @vitest-environment jsdom
import {cleanup,render,screen} from '@testing-library/react';
import {afterEach,expect,it} from 'vitest';
import {OfficialForecast,type CommunityForecast} from '../src/components/OfficialForecast';
const now=new Date('2023-01-15T10:00:00Z');
const location={lat:52,lon:-104};
const forecast:CommunityForecast={...location,id:'example',name:'Example village',issuedAt:'2023-01-15T09:00:00Z',
  sourceUrl:'https://weather.gc.ca/en/location/index.html?coords=52,-104',periods:[{name:'Sunday',summary:'Cloudy this morning.'}]};
afterEach(cleanup);
it('shows a nearby official period and its issue time when model data is stale',()=>{
  render(<OfficialForecast now={now} location={location} forecasts={[forecast]} modelStale/>);
  expect(screen.getByRole('heading',{name:'Environment Canada area forecast'})).toBeTruthy();
  expect(screen.getByText(/Cloudy this morning/)).toBeTruthy();
  expect(screen.getByRole('link',{name:'Full Environment Canada forecast'}).getAttribute('href')).toBe(forecast.sourceUrl);
});
it('withholds a prepublished future bulletin and retains its official page link',()=>{
  render(<OfficialForecast now={now} location={location} forecasts={[{...forecast,issuedAt:'2023-01-15T11:00:00Z'}]} modelStale/>);
  expect(screen.queryByText(/Cloudy this morning/)).toBeNull();
  expect(screen.getByRole('link').getAttribute('href')).toBe(forecast.sourceUrl);
});
it('keeps a coordinate-specific official link when no source location is nearby',()=>{
  render(<OfficialForecast now={now} location={{lat:50,lon:-110}} forecasts={[forecast]} modelStale/>);
  expect(screen.getByRole('link').getAttribute('href')).toContain('coords=50.000,-110.000');
});
