import {useEffect, useRef, type RefObject} from 'react';
import L from 'leaflet';
import type {CommunityForecast} from '../components/OfficialForecast';
import {timeLabel} from '../lib/presentation';
import {containsLocation} from './locations';
import {activeWarnings, originalBulletin, warningIntervalMs, type OfficialAlert, type WarningSnapshot} from './warnings';
import './official-weather-layers.css';

export interface OfficialWeatherMapOptions {
  forecasts?:CommunityForecast[]|null;
  warnings?:WarningSnapshot|null;
  warningCheckFailed?:boolean;
  showForecasts?:boolean;
  showWarnings?:boolean;
  now:Date;
  onInspectMapItem?:()=>void;
}

function text<K extends keyof HTMLElementTagNameMap>(tag:K, value:string) {
  const element=document.createElement(tag);
  element.textContent=value;
  return element;
}

function link(label:string, url:string) {
  const a=text('a',label);
  a.href=url;
  a.target='_blank';
  a.rel='noreferrer';
  return a;
}

export function forecastAvailable(f:CommunityForecast, now:Date) {
  return f && typeof f.name==='string' && typeof f.sourceUrl==='string'
    && f.sourceUrl.startsWith('https://weather.gc.ca/')
    && Number.isFinite(f.lat) && Math.abs(f.lat)<=90 && Number.isFinite(f.lon) && Math.abs(f.lon)<=180
    && Date.parse(f.issuedAt)<=now.getTime() && Array.isArray(f.periods)
    && f.periods.some(p=>p && typeof p.name==='string' && typeof p.summary==='string' && p.summary.trim());
}

function datedForecast(f:CommunityForecast, now:Date) {
  return now.getTime()-Date.parse(f.issuedAt)>18*3_600_000;
}

function forecastPopup(f:CommunityForecast, now:Date) {
  const article=document.createElement('article');
  const h=text('h3',f.name+' forecast');h.tabIndex=-1;
  const dated=datedForecast(f,now);
  article.append(h,text('p',(dated?'Dated forecast':'Community forecast')+' · Environment Canada'),
    text('small','Issued '+timeLabel(f.issuedAt)+' CST'));
  for(const period of f.periods.filter(p=>p && typeof p.name==='string' && typeof p.summary==='string' && p.summary.trim()).slice(0,2)){
    const paragraph=document.createElement('p');
    paragraph.append(text('strong',period.name+' · '),document.createTextNode(period.summary));
    article.append(paragraph);
  }
  article.append(link('Environment Canada forecast',f.sourceUrl));
  return article;
}

function warningPopup(alerts:OfficialAlert[], checkedAt:string, uncertain:boolean) {
  const items=document.createElement('div');
  for (const {id,properties:p} of alerts) {
    const article=document.createElement('article');
    const h=text('h3',p.alert_name_en);h.tabIndex=-1;
    article.append(h,text('p',p.feature_name_en),text('small','Issued '+timeLabel(p.publication_datetime)+' CST'),
      text('small','Expires '+timeLabel(p.expiration_datetime)+' CST'));
    if(typeof p.alert_text_en==='string' && p.alert_text_en.trim()){
      const summary=p.alert_text_en.trim().replace(/\s+/g,' ');
      article.append(text('p',summary.length>235?summary.slice(0,232)+'…':summary));
    }
    article.append(link('Original Environment Canada bulletin',originalBulletin(id)));
    items.append(article);
  }
  items.append(text('small',(uncertain?'Latest status unconfirmed. ':'')+'Source checked '+timeLabel(checkedAt)+' CST'));
  return items;
}

function enableKeyboard(layer:L.Marker|L.Path, label:string, open:()=>void) {
  const node=layer.getElement();
  if(!node)return;
  node.setAttribute('tabindex','0');
  node.setAttribute('role','button');
  node.setAttribute('aria-label',label);
  node.addEventListener('keydown',event=>{
    const key=(event as KeyboardEvent).key;
    if(key==='Enter'||key===' '){event.preventDefault();event.stopPropagation();open();}
  });
}

function ensurePane(map:L.Map,name:string,z:number) {
  if(!map.getPane(name))map.createPane(name).style.zIndex=String(z);
}

function popupOptions(map:L.Map):L.PopupOptions {
  const height=map.getSize().y;
  const top=height>=450 ? 145 : 48;
  return {className:'rwp-official-popup',minWidth:180,maxWidth:295,maxHeight:Math.max(80,Math.min(235,height-top-80)),
    autoPanPaddingTopLeft:L.point(12,top),autoPanPaddingBottomRight:L.point(12,35)};
}

export function useOfficialWeatherLayers(mapRef:RefObject<L.Map|null>, options?:OfficialWeatherMapOptions, individualForecasts=true) {
  const current=useRef(options);
  current.current=options;
  const forecasts=options?.forecasts;
  const warnings=options?.warnings;
  const now=options?.now;
  // Advance time-sensitive eligibility without closing an open popup every clock tick.
  const available=now && options?.showForecasts!==false && individualForecasts ? forecasts?.filter(f=>forecastAvailable(f,now)) : [];
  const forecastKey=available?.map(f=>f.id+(datedForecast(f,now!)?'-dated':'')).join('|');
  const active=now && warnings && options?.showWarnings!==false ? activeWarnings(warnings,now) : [];
  const warningKey=active.map(w=>w.id).join('|');
  const checkedAge=now && warnings ? now.getTime()-Date.parse(warnings.fetchedAt) : Infinity;
  const uncertain=!!options?.warningCheckFailed || checkedAge<0 || checkedAge>warningIntervalMs;

  useEffect(()=>{
    const map=mapRef.current;
    if(!map || !available?.length)return;
    ensurePane(map,'communityForecasts',615);
    const group=L.layerGroup().addTo(map);
    for(const f of available){
      const symbol=text('span','☁︎');
      symbol.setAttribute('aria-hidden','true');
      const marker=L.marker([f.lat,f.lon],{pane:'communityForecasts',keyboard:true,riseOnHover:true,
        icon:L.divIcon({className:'rwp-community-forecast-marker',html:symbol,iconSize:[32,32],iconAnchor:[-20,42],popupAnchor:[36,-42]})}).addTo(group);
      const label='Community forecast · '+f.name;
      marker.bindTooltip(text('span',label),{direction:'top',offset:[36,-42]});
      marker.bindPopup(()=>forecastPopup(f,current.current!.now),popupOptions(map));
      marker.on('popupopen',()=>{
        current.current?.onInspectMapItem?.();
        marker.getPopup()?.getElement()?.querySelector('h3')?.focus({preventScroll:true});
      });
      enableKeyboard(marker,label,()=>marker.openPopup());
    }
    return ()=>{group.remove();};
  },[mapRef,forecasts,forecastKey]);

  useEffect(()=>{
    const map=mapRef.current;
    if(!map || !warnings || !active.length)return;
    ensurePane(map,'officialWarningAreas',320);
    const group=L.layerGroup().addTo(map);
    let popup:L.Popup|undefined;
    const open=(selected:OfficialAlert, at:L.LatLng)=>{
      const others=active.filter(a=>a!==selected && containsLocation(a.geometry,{lat:at.lat,lon:at.lng}));
      current.current?.onInspectMapItem?.();
      popup=L.popup(popupOptions(map)).setLatLng(at).setContent(warningPopup([selected,...others],warnings.fetchedAt,uncertain)).openOn(map);
      popup.getElement()?.querySelector('h3')?.focus({preventScroll:true});
    };
    for(const alert of active){
      const p=alert.properties;
      const label='Weather alert · '+p.alert_name_en+' · '+p.feature_name_en;
      L.geoJSON(alert,{pane:'officialWarningAreas',bubblingMouseEvents:false,
        style:{className:'rwp-warning-area',color:uncertain?'#866646':'#ad5b09',weight:2.5,dashArray:'7 4',
          fillColor:'#df902f',fillOpacity:uncertain?.025:.08},
        onEachFeature:(_,layer)=>{
          const shape=layer as L.Polygon;
          shape.bindTooltip(text('span',label),{sticky:true});
          shape.on('click',(e:L.LeafletMouseEvent)=>open(alert,e.latlng));
          shape.on('add',()=>enableKeyboard(shape,label,()=>{
            const rings=alert.geometry.type==='Polygon' ? [alert.geometry.coordinates[0]] : alert.geometry.coordinates.map(poly=>poly[0]);
            const bounds=map.getBounds();
            let point=rings[0][0];
            for(const ring of rings){
              const visible=ring.find(([lon,lat])=>bounds.contains([lat,lon]));
              if(visible){point=visible;break;}
            }
            open(alert,L.latLng(point[1],point[0]));
          }));
        },
      }).addTo(group);
    }
    return ()=>{popup?.remove();group.remove();};
  },[mapRef,warnings,warningKey,uncertain]);
}
