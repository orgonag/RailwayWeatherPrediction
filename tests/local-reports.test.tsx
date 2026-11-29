// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import LocalReports from '../src/components/LocalReports';

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
const now = new Date().toISOString();
const source = { id:'regional-video', label:'Example source', status:'ok', lastSuccessAt:now, candidatesChecked:2 };
const snapshot = { schemaVersion:1, pilot:'birch-elfros', checkedAt:now, sources:[source],reports:[] };
function load(data: unknown) {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ok:true,json:async()=>data}));
  render(<LocalReports/>);
}

it('distinguishes a successful scan with no matches from an outage',async()=>{
  load(snapshot);
  expect(await screen.findByText(/No matching reports/)).toBeTruthy();
  expect(screen.queryByText(/sources unavailable/i)).toBeNull();
});

it('shows a total outage without reporting a clear search area',async()=>{
  load({...snapshot,sources:[{...source,status:'unavailable',candidatesChecked:null}]});
  expect(await screen.findByText(/All report sources unavailable/)).toBeTruthy();
  expect(screen.queryByText(/No matching reports/)).toBeNull();
});

const mention = {sourceId:source.id,sourceUrl:'https://www.youtube.com/watch?v=example1234',publishedAt:now,firstSeenAt:now};
const report = {id:'demo',location:'Example Creek',hazard:'High water',publishedAt:now,firstSeenAt:now,
  observedAt:null,mentions:[mention]};
it('renders a grouped original with unknown event time and a source link',async()=>{
  load({...snapshot,reports:[report]});
  expect(await screen.findByText('Example Creek · High water mentioned')).toBeTruthy();
  expect(screen.getByText(/Event time unknown/)).toBeTruthy();
  expect(screen.getByRole('link',{name:/View original/}).getAttribute('href')).toBe(mention.sourceUrl);
});

it('rejects unexpected or unsafe source links',async()=>{
  load({...snapshot,reports:[{...report,mentions:[{...mention,sourceUrl:'javascript:alert(1)'}]}]});
  expect(await screen.findByText('Local reports unavailable.')).toBeTruthy();
  expect(screen.queryByRole('link')).toBeNull();
});

it('expires old items when the snapshot stops updating',async()=>{
  const old = new Date(Date.now()-8*86_400_000).toISOString();
  load({...snapshot,checkedAt:old,reports:[{...report,publishedAt:old}]});
  expect(await screen.findByText(/update overdue/)).toBeTruthy();
  expect(screen.queryByRole('link')).toBeNull();
});
