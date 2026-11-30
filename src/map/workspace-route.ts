export type MapTarget =
  | {kind:'observation';id:string}
  | {kind:'gauge';id:string}
  | {kind:'track';id:string}
  | {kind:'subdivision';id:string};

export function mapHref(kind:MapTarget['kind'], id:string) {
  return '#map/'+kind+'/'+encodeURIComponent(id);
}

export function readMapTarget(hash:string):MapTarget|null {
  const parts=hash.split('/');
  if(parts.length!==3 || parts[0]!=='#map' || !parts[2])return null;
  const kind=parts[1];
  if(kind!=='observation' && kind!=='gauge' && kind!=='track' && kind!=='subdivision')return null;
  try {
    return {kind,id:decodeURIComponent(parts[2])};
  } catch {
    return null;
  }
}


const savedSubdivisionKey='rwp-map-subdivision-v1';
export function savedSubdivision():string|null {
  try {return window.localStorage.getItem(savedSubdivisionKey);} catch {return null;}
}

export function rememberSubdivision(subdivision:string) {
  try {window.localStorage.setItem(savedSubdivisionKey,subdivision);} catch { /* Available for this visit. */ }
}
