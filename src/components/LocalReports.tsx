import { useEffect, useState } from 'react';
import { timeLabel } from '../lib/presentation';

import SearchCoverage from './BirchSearchCoverage';
import {readDiscovery} from '../map/birch-section';

type Source = {
  id: string;
  label: string;
  status: 'ok' | 'unavailable';
  lastSuccessAt: string | null;
  candidatesChecked: number | null;
};
type Mention = { sourceId: string; sourceUrl: string; publishedAt: string; firstSeenAt: string };
type Report = {
  id: string; location: string; hazard: string; publishedAt: string;
  observedAt: string | null; firstSeenAt: string; mentions: Mention[];
};
type Snapshot = {
  schemaVersion: 1; pilot: 'birch-elfros'; checkedAt: string;
  sources: Source[]; reports: Report[]; discovery?: unknown;
};

function date(value: unknown): value is string {
  return typeof value === 'string' && Number.isFinite(Date.parse(value));
}

const sourceHosts: Record<string, string[]> = {
  'regional-video': ['www.youtube.com'],
  'community-posts': ['bsky.app'],
  'water-news': ['bsky.app'],
  'public-notices': ['www.wsask.ca', 'wsask.ca'],
};
function validLink(mention: Mention) {
  try {
    const url = new URL(mention.sourceUrl);
    return url.protocol === 'https:' && !url.username && !url.password &&
      sourceHosts[mention.sourceId]?.includes(url.host);
  } catch { return false; }
}

function validSnapshot(data: Snapshot): boolean {
  return data?.schemaVersion === 1 && data.pilot === 'birch-elfros' && date(data.checkedAt) &&
    Array.isArray(data.sources) && data.sources.length > 0 && data.sources.every(source =>
      source && Object.hasOwn(sourceHosts, source.id) && typeof source.label === 'string' &&
      ['ok', 'unavailable'].includes(source.status) && (source.lastSuccessAt === null || date(source.lastSuccessAt))) &&
    Array.isArray(data.reports) && data.reports.every(report => report && typeof report.id === 'string' &&
      typeof report.location === 'string' && typeof report.hazard === 'string' &&
      date(report.publishedAt) && date(report.firstSeenAt) && (report.observedAt === null || date(report.observedAt)) &&
      Array.isArray(report.mentions) && report.mentions.length > 0 && report.mentions.every(mention => mention &&
        validLink(mention) && date(mention.publishedAt) && date(mention.firstSeenAt) &&
        data.sources.some(source => source.id === mention.sourceId)));
}

export default function LocalReports() {
  const [data, setData] = useState<Snapshot | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      const response = await fetch(import.meta.env.BASE_URL + 'data/local-reports.json', {signal: controller.signal});
      if (!response.ok) throw Error('Reports unavailable');
      const snapshot: Snapshot = await response.json();
      if (!validSnapshot(snapshot)) throw Error('Invalid report feed');
      if (!controller.signal.aborted) setData(snapshot);
    }
    void load().catch(() => { if (!controller.signal.aborted) setFailed(true); });
    return () => controller.abort();
  }, []);

  const discovery = readDiscovery(data?.discovery);
  const available = data?.sources.filter(source => source.status === 'ok').length ?? 0;
  const reports = data?.reports.filter(report => {
    const age = Date.now() - Date.parse(report.publishedAt);
    return age >= 0 && age <= 7 * 86_400_000;
  }) ?? [];
  return <section className="selection-section" aria-label="Birch Creek local reports">
    <h3>Local reports · Birch Creek near Elfros</h3>
    {failed && <p>Local reports unavailable.</p>}
    {!data && !failed && <p>Loading local reports…</p>}
    {data && <>
      <p className="selection-context">Last checked {timeLabel(data.checkedAt)} CST
        {Date.now() - Date.parse(data.checkedAt) > 6 * 3_600_000 ? ' · update overdue' : ''}</p>
      {available < data.sources.length && <p className="selection-source-line needs-refresh">
        {available === 0 ? 'All report sources unavailable.' : 'Some report sources unavailable.'}
        {reports.length > 0 && ' Previously seen items may still appear.'}
      </p>}
      {available > 0 && reports.length === 0 && <p>No matching reports from the past seven days in the last available scan.</p>}
      {reports.map(report => <article key={report.id}>
        <strong>{report.location} · {report.hazard} mentioned</strong>
        <p className="selection-context">Event time {report.observedAt ? timeLabel(report.observedAt) + ' CST' : 'unknown'} ·
          Published {timeLabel(report.publishedAt)} CST · First seen {timeLabel(report.firstSeenAt)} CST</p>
        {report.mentions.filter((m, i, all) => all.findIndex(other => other.sourceUrl === m.sourceUrl) === i).map(mention => <p key={mention.sourceUrl}>
          <a href={mention.sourceUrl} target="_blank" rel="noreferrer">
            {data.sources.find(source => source.id === mention.sourceId)?.label} · View original
          </a>
        </p>)}
      </article>)}
      {discovery && <SearchCoverage data={discovery}/>}
      <details className="selection-details"><summary>Report sources and coverage</summary>
        <p>These are public mentions of a place and a water hazard. Their location, timing and connection to the railway need verification.</p>
        {data.sources.map(source => <p key={source.id}><strong>{source.label}</strong><br/>
          {source.status === 'ok' ? `${source.candidatesChecked ?? 0} recent items scanned` : 'Source unavailable'} ·
          Last successful check {source.lastSuccessAt ? timeLabel(source.lastSuccessAt) + ' CST' : 'unknown'}
        </p>)}
      </details>
    </>}
  </section>;
}
