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
  const linkedPosts = (data.linkedPosts ?? []).map(post => ({
    ...post, citations: post.citations.filter(c => Date.parse(c.firstSeenAt) <= asOf),
  })).filter(post => post.citations.length);
  const municipal = data.municipalFacebook;
  const cards = municipal?.posts.filter(p => Date.parse(p.firstSeenAt) <= asOf) ?? [];
  const labels = new Map(data.sources.map(s => [s.id, s.label]));
  const manualLinks = Array.isArray(data.manualSearches) ? data.manualSearches.filter(publicSearchLink) : [];
  return <details className="birch-coverage selection-details"><summary>Search coverage and unreviewed links</summary>
    <p>Search checked {timeLabel(data.checkedAt)} CST. New links need a location review before they can trigger a section watch.</p>
    <ul>{data.sources.map(s => <li key={s.id}><strong>{s.label}</strong> · {s.status === 'ok' ? 'Checked'
      : s.status === 'not-configured' ? 'Access not configured' : s.status === 'partial' ? 'Partial search' : 'Unavailable'}
      {typeof s.scanned === 'number' && ' · '+s.scanned+' checked'}<small>{s.detail}</small></li>)}</ul>
    {municipal && <><h4>Facebook on the Town of Foam Lake website</h4>
      <p>{municipal.status === 'snapshot-only' ? 'Historical feed unavailable' :
        municipal.status === 'unavailable' ? 'Latest check unavailable' : 'Checked'}
        {' · '+timeLabel(municipal.checkedAt)+' CST'}
        {typeof municipal.scanned === 'number' && ' · '+municipal.scanned+' cards checked'}</p>
      <p>{municipal.detail}</p>
      {cards.length > 0 && <><p>These links have unknown publication dates.</p>
        <ul>{cards.map(post => <li key={post.postUrl}><a href={post.postUrl} target="_blank" rel="noreferrer">
          {post.reason} ↗</a><small>First seen {timeLabel(post.firstSeenAt)} CST
          {post.lastSeenAt && post.lastSeenAt !== post.firstSeenAt && Date.parse(post.lastSeenAt) <= asOf &&
            ' · last seen '+timeLabel(post.lastSeenAt)+' CST'}</small></li>)}</ul></>}
    </>}
    {linkedPosts.length > 0 && <><h4>Social posts cited by publishers</h4>
      <p>The articles link to these posts. Each post’s publication time and location need verification.</p>
      <ul>{linkedPosts.map(post => <li key={post.postUrl}><a href={post.postUrl} target="_blank" rel="noreferrer">
        {post.platform === 'x' ? 'X' : 'Facebook'} post ↗</a>
        {post.citations.map(c => <small key={c.articleUrl}><a href={c.articleUrl} target="_blank" rel="noreferrer">
          {labels.get(c.publisherId) ?? new URL(c.articleUrl).hostname} ↗</a> · article published {timeLabel(c.articlePublishedAt)} CST
          {' · link first seen '+timeLabel(c.firstSeenAt)+' CST'}</small>)}</li>)}</ul>
    </>}
    {candidates.length>0 && <><h4>Links awaiting review</h4>
      <ul>{candidates.map(c => <li key={c.sourceId+c.sourceUrl}><a href={c.sourceUrl} target="_blank" rel="noreferrer">{c.reason || 'Public post'} ↗</a> · {timeLabel(c.publishedAt)} CST</li>)}</ul></>}
    {manualLinks.length > 0 && <><h4>Search the original platforms</h4>
      <p>Results depend on platform access. Check the original publication time and audience when adding a public report.</p>
      <ul>{manualLinks.map(link => <li key={link.url}><a href={link.url} target="_blank" rel="noreferrer">{link.label} ↗</a></li>)}</ul>
    </>}
  </details>;
}
