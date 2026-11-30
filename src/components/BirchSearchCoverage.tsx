import { timeLabel } from '../lib/presentation';
import type { Discovery } from '../map/birch-section';

function publicSearchLink(link: {label: string; url: string}) {
  try {
    const url = new URL(link.url);
    return typeof link.label === 'string' && url.protocol === 'https:' && !url.username && !url.password
      && ((url.host === 'x.com' && url.pathname === '/search')
        || (url.host === 'www.facebook.com' && url.pathname === '/search/posts/'));
  } catch { return false; }
}

export default function SearchCoverage({data, asOf = Infinity}: {data: Discovery; asOf?: number}) {
  const candidates = data.candidates.filter(c => Date.parse(c.publishedAt)<=asOf);
  const manualLinks = Array.isArray(data.manualSearches) ? data.manualSearches.filter(publicSearchLink) : [];
  return <details className="birch-coverage selection-details"><summary>Search coverage and unreviewed links</summary>
    <p>Search checked {timeLabel(data.checkedAt)} CST. New links need a location review before they can trigger a section watch.</p>
    <ul>{data.sources.map(s => <li key={s.id}><strong>{s.label}</strong> · {s.status === 'ok' ? 'Checked'
      : s.status === 'not-configured' ? 'Access not configured' : s.status === 'partial' ? 'Partial search' : 'Unavailable'}
      {typeof s.scanned === 'number' && ' · '+s.scanned+' checked'}<small>{s.detail}</small></li>)}</ul>
    {candidates.length>0 && <><h4>Links awaiting review</h4>
      <ul>{candidates.map(c => <li key={c.sourceId+c.sourceUrl}><a href={c.sourceUrl} target="_blank" rel="noreferrer">{c.reason || 'Public post'} ↗</a> · {timeLabel(c.publishedAt)} CST</li>)}</ul></>}
    {manualLinks.length > 0 && <><h4>Search the original platforms</h4>
      <p>Results depend on platform access. Check the original publication time and audience when adding a public report.</p>
      <ul>{manualLinks.map(link => <li key={link.url}><a href={link.url} target="_blank" rel="noreferrer">{link.label} ↗</a></li>)}</ul>
    </>}
  </details>;
}
