
const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type"
};

const RMV_API_BASE = "https://www.rmv.de/hapi";

const TOMTOM_API_BASE = "https://api.tomtom.com";

const VERSION = "0.7.4"; // Legacy wire protocol
const BACKEND_RELEASE = "0.7.7";
const UPSTREAM_TIMEOUT_MS = 6000;
async function upstream(url, stage, timeoutMs = UPSTREAM_TIMEOUT_MS) {
  const signal = AbortSignal.timeout(timeoutMs);
  try {
    const response = await fetch(url, {signal});
    const data = response.ok ? await response.json() : null;
    return {ok:response.ok,status:response.status,json:async()=>data};
  } catch (error) {
    const e = new Error(signal.aborted || error.name === "TimeoutError" ? "UPSTREAM_TIMEOUT" : "UPSTREAM_FAILURE");
    e.stage = stage;
    throw e;
  }
}
function upstreamError(error, provider) {
  const timeout = error.message === "UPSTREAM_TIMEOUT";
  return json({status:provider+"-Abfrage fehlgeschlagen",code:timeout?"UPSTREAM_TIMEOUT":"UPSTREAM_FAILURE",stage:error.stage || "processing",version:VERSION},timeout?504:502);
}
const encoder = new TextEncoder();
const b64 = bytes => btoa(String.fromCharCode(...bytes)).replace(/\+/g,"-").replace(/\//g,"_").replace(/=+$/,"");
const unb64 = value => Uint8Array.from(atob(value.replace(/-/g,"+").replace(/_/g,"/")),c=>c.charCodeAt(0));
async function tokenKey(secret) {
  return crypto.subtle.importKey("raw",encoder.encode("journey-token-v1:"+secret),{name:"HMAC",hash:"SHA-256"},false,["sign","verify"]);
}
function getDepartureLine(item) {
  return (
    item.ProductAtStop?.name ||
    item.ProductAtStop?.product?.name ||
    item.product?.name ||
    item.line?.name ||
    ""
  ).toUpperCase().replace(/\s/g, "");
}

async function issueJourneyToken(item,key,travelDirection="outbound",boardStation="3006998") {
  if(typeof item.JourneyDetailRef?.ref !== "string" || item.JourneyDetailRef.ref.length>4096 || !validDate(item.date) || !/^([01]\d|2[0-3]):[0-5]\d:00$/.test(item.time)) return null;
  const payload=b64(encoder.encode(JSON.stringify({expires:Date.now()+600000,item:{
    travelDirection,boardStation,JourneyDetailRef:item.JourneyDetailRef,ProductAtStop:item.ProductAtStop,product:item.product,line:item.line,
    date:item.date,time:item.time,rtDate:item.rtDate,rtTime:item.rtTime,rtTrack:item.rtTrack,
    cancelled:item.cancelled,partCancelled:item.partCancelled,direction:item.direction,JourneyStatus:item.JourneyStatus,prognosisType:item.prognosisType
  }})));
  if(payload.length>12000) return null;
  return payload+"."+b64(new Uint8Array(await crypto.subtle.sign("HMAC",key,encoder.encode(payload))));
}
async function readJourneyToken(token,secret) {
  if(typeof token!=="string" || token.length>12100 || !/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(token)) return null;
  try {
    const [payload,signature]=token.split(".");
    if(!await crypto.subtle.verify("HMAC",await tokenKey(secret),unb64(signature),encoder.encode(payload))) return null;
    const parsed=JSON.parse(new TextDecoder().decode(unb64(payload)));
    return parsed.expires>Date.now()?parsed.item:null;
  } catch {return null;}
}

const STATIONS = {
  hochheim: "8002872",
  hochheimRMV: "3006998",
  frankfurt: ["8000105", "8098105"]
};

// ==================================================
// Zeichencodierung
// ==================================================

function repairWholeString(value) {
  if (typeof value !== "string") return value;
  if (!/[ÃÂâ]/.test(value)) return value;

  try {
    const bytes = [];

    const cp1252 = {
      "€": 0x80, "‚": 0x82, "ƒ": 0x83, "„": 0x84,
      "…": 0x85, "†": 0x86, "‡": 0x87, "ˆ": 0x88,
      "‰": 0x89, "Š": 0x8A, "‹": 0x8B, "Œ": 0x9C,
      "œ": 0x9C, "Ž": 0x8E, "‘": 0x91, "’": 0x92,
      "“": 0x93, "”": 0x94, "•": 0x95, "–": 0x96,
      "—": 0x97, "˜": 0x98, "™": 0x99, "š": 0x9A,
      "›": 0x9B, "ž": 0x9E, "Ÿ": 0x9F
    };

    const chars = Array.from(value);

    for (let i = 0; i < chars.length; i++) {
      const char = chars[i];
      const code = char.codePointAt(0);

      if (
        chars[i - 1] === "Ã" &&
        (char === "Ü" || char === "Œ" || char === "œ")
      ) {
        bytes.push(0x9C);
        continue;
      }

      if (code <= 0xFF) {
        bytes.push(code);
      } else if (Object.prototype.hasOwnProperty.call(cp1252, char)) {
        bytes.push(cp1252[char]);
      } else {
        return value;
      }
    }

    const repaired = new TextDecoder("utf-8", {
      fatal: true
    }).decode(new Uint8Array(bytes));

    const oldMarkers = (value.match(/[ÃÂâ]/g) || []).length;
    const newMarkers = (repaired.match(/[ÃÂâ]/g) || []).length;

    return newMarkers < oldMarkers ? repaired : value;
  } catch {
    return value;
  }
}

function fixMojibake(value) {
  if (typeof value !== "string") return value;
  // Repair individual UTF-8 byte sequences without touching valid adjacent Unicode.
  return value.replace(/[ÃÂ][\u0080-\u00bf€‚ƒ„…†‡ˆ‰Š‹ŒœŽ‘’“”•–—˜™š›žŸÜ]|â[\u0080-\u00bf€‚ƒ„…†‡ˆ‰Š‹ŒœŽ‘’“”•–—˜™š›žŸ]{2}/g, repairWholeString);
}

function repairObjectStrings(value) {
  if (typeof value === "string") return fixMojibake(value);

  if (Array.isArray(value)) {
    return value.map(repairObjectStrings);
  }

  if (value && typeof value === "object") {
    const result = {};
    for (const [key, item] of Object.entries(value)) {
      result[key] = repairObjectStrings(item);
    }
    return result;
  }

  return value;
}

function json(data, status = 200) {
  return Response.json(data, {
    status,
    headers: {...corsHeaders,"Content-Type":"application/json; charset=utf-8"}
  });
}

// Preserve provider dates; never infer a missing date across midnight.
function validDate(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const ms = Date.parse(value + "T00:00:00Z");
  return Number.isFinite(ms) && new Date(ms).toISOString().slice(0,10) === value;
}

// Resolve Berlin wall time only if exactly one instant matches (DST ambiguity stays unknown).
function berlinInstant(date, time) {
  if (!validDate(date) || typeof time !== "string" || !/^([01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?$/.test(time)) return null;
  const full = time.length === 5 ? time + ":00" : time;
  const nominal = Date.parse(date + "T" + full + "Z");
  const fmt = new Intl.DateTimeFormat("sv-SE", {timeZone:"Europe/Berlin",year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",second:"2-digit",hourCycle:"h23"});
  const matches = [60,120].map(offset => nominal-offset*60000).filter(ms => fmt.format(new Date(ms)).replace(" ","T") === date+"T"+full);
  return matches.length === 1 ? matches[0] : null;
}
function datedMinutes(aDate,aTime,bDate,bTime) {
  const a=berlinInstant(aDate,aTime), b=berlinInstant(bDate,bTime);
  return a===null || b===null ? null : (b-a)/60000;
}
function eventDates(scheduledDate, realtimeDate, realtimeTime) {
  scheduledDate = validDate(scheduledDate) ? scheduledDate : null;
  realtimeDate = validDate(realtimeDate) ? realtimeDate : null;
  return {
    scheduledDate: scheduledDate || null,
    realtimeDate: realtimeTime ? realtimeDate || null : null,
    actualDate: realtimeTime ? realtimeDate || null : scheduledDate || null
  };
}

function explicitFlag(...values) {
  if (values.some(v => v === true || v === "true")) return true;
  if (values.some(v => v === false || v === "false")) return false;
  return null;
}

function formatTime(value) {
  return value ? String(value).slice(0, 5) : null;
}

function timeMinutes(value) {
  if (!value || !/^\d{2}:\d{2}/.test(value)) return null;
  const [hours, minutes] = value.split(":").map(Number);
  return hours * 60 + minutes;
}

function differenceMinutes(start, end) {
  const a = timeMinutes(start);
  const b = timeMinutes(end);

  if (a === null || b === null) return null;

  let difference = b - a;
  if (difference < 0) difference += 1440;

  return difference;
}

function calculateDelay(scheduled, realtime) {
  const a = timeMinutes(scheduled);
  const b = timeMinutes(realtime);

  if (a === null || b === null) return null;

  let difference = b - a;
  if (difference < -720) difference += 1440;
  if (difference > 720) difference -= 1440;

  return difference;
}

// ==================================================
// Haupt-Worker
// ==================================================

const PRODUCTION_HOST = "zug-verkehr-api.77versichert-drehung.workers.dev";

async function previewAuthorized(request, env) {
  const user = env.PREVIEW_AUTH_USER;
  const password = env.PREVIEW_AUTH_PASSWORD;
  if (typeof user !== "string" || !user || user.includes(":") ||
      typeof password !== "string" || password.length < 24) return false;
  const match = /^Basic ([A-Za-z0-9+/]+={0,2})$/i.exec(request.headers.get("Authorization") || "");
  if (!match || match[1].length > 4096) return false;
  try {
    const supplied = Uint8Array.from(atob(match[1]), c => c.charCodeAt(0));
    const expected = new TextEncoder().encode(user + ":" + password);
    const key = await crypto.subtle.importKey("raw", crypto.getRandomValues(new Uint8Array(32)), {name:"HMAC",hash:"SHA-256"}, false, ["sign","verify"]);
    const signature = await crypto.subtle.sign("HMAC", key, expected);
    return await crypto.subtle.verify("HMAC", key, signature, supplied);
  } catch {
    return false;
  }
}

function previewDenied(status) {
  const headers = {"Cache-Control":"no-store", "Content-Type":"text/plain; charset=utf-8"};
  if (status === 401) headers["WWW-Authenticate"] = 'Basic realm="Zug und Verkehr Preview", charset="UTF-8"';
  return new Response("Preview access denied", {status, headers});
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.hostname === PRODUCTION_HOST) return application.fetch(request, env);
    if (url.protocol !== "https:") return previewDenied(403);
    if (!await previewAuthorized(request, env)) return previewDenied(401);

    if(request.method==="GET"&&url.pathname==="/diagnostics-f57")return new Response("<!doctype html><html lang=\"de\"><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width,initial-scale=1\"><title>RMV Diagnose F57.10</title><h1>RMV Diagnose F57.10</h1><p>Eine Sitzung: maximal 20 RMV-Aufrufe, keine automatischen Wiederholungen. Produktfilter noch nicht verifiziert.</p><label>Datum <input id=\"date\" type=\"date\"></label> <label>Uhrzeit (Berlin) <input id=\"time\" type=\"time\"></label> <button id=\"run\">Diagnose starten</button><pre id=\"result\" style=\"white-space:pre-wrap;overflow-wrap:anywhere\"></pre><script>const d=document.getElementById(\"date\"),t=document.getElementById(\"time\"),b=document.getElementById(\"run\"),o=document.getElementById(\"result\");const p=Object.fromEntries(new Intl.DateTimeFormat(\"en-GB\",{timeZone:\"Europe/Berlin\",year:\"numeric\",month:\"2-digit\",day:\"2-digit\",hour:\"2-digit\",minute:\"2-digit\",hourCycle:\"h23\"}).formatToParts(new Date()).map(x=>[x.type,x.value]));d.value=p.year+\"-\"+p.month+\"-\"+p.day;t.value=p.hour+\":\"+p.minute;b.onclick=async()=>{if(b.disabled||!d.value||!t.value)return;b.disabled=true;o.textContent=\"Diagnose läuft …\";try{const r=await fetch(\"/rmv-subway-diagnostics?\"+new URLSearchParams({date:d.value,time:t.value}),{method:\"POST\",headers:{\"X-RMV-Diagnostic\":\"session-v1\"},cache:\"no-store\"});o.textContent=JSON.stringify(await r.json(),null,2);}catch{o.textContent=\"Diagnose fehlgeschlagen. Keine automatische Wiederholung.\";}finally{b.disabled=false;}};</script></html>",{headers:{"Content-Type":"text/html; charset=utf-8","Cache-Control":"no-store","X-Content-Type-Options":"nosniff","Referrer-Policy":"no-referrer","Content-Security-Policy":"default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'"}});
    // F57.10: one authenticated POST is one bounded diagnostic session.
    if (url.pathname === "/rmv-subway-diagnostics") {
      const reply=(data,status=200)=>new Response(JSON.stringify(data),{status,headers:{"Content-Type":"application/json; charset=utf-8","Cache-Control":"no-store","X-Content-Type-Options":"nosniff","Referrer-Policy":"no-referrer"}});
      if(request.method!=="POST"||request.headers.get("X-RMV-Diagnostic")!=="session-v1"||request.headers.get("Origin")!==url.origin)return reply({code:"DIAGNOSTIC_REQUEST_DENIED"},403);
      const date=url.searchParams.get("date"),time=url.searchParams.get("time"),start=berlinInstant(date,time);
      if(start===null||url.searchParams.getAll("date").length!==1||url.searchParams.getAll("time").length!==1||[...url.searchParams.keys()].some(k=>!["date","time"].includes(k)))return reply({code:"INVALID_INPUT"},400);
      if(!env.RMV_ACCESS_ID)return reply({code:"RMV_ACCESS_MISSING"},500);
      const deadline=Date.now()+30000, budget=20, windows=[], details=[], aliases=new Map(), samples=new Map();
      let requests=0, responsesReceived=0, stopped=null, failure=null, stage="REQUEST_SETUP", operation=null;
      const call=async(path,params)=>{
        if(requests>=budget||Date.now()+UPSTREAM_TIMEOUT_MS>deadline){stopped="BUDGET_OR_DEADLINE";throw Error(stopped);}
        operation=path; stage="REQUEST_SETUP";
        const target=new URL(RMV_API_BASE+"/"+path);
        for(const [k,v] of Object.entries({accessId:env.RMV_ACCESS_ID,...params,format:"json"}))target.searchParams.set(k,v);
        const signal=AbortSignal.timeout(Math.min(UPSTREAM_TIMEOUT_MS,Math.max(1,deadline-Date.now())));
        stage="FETCH"; requests++;
        let result;
        try{result=await fetch(target,{signal,redirect:"manual"});}catch(e){stopped=signal.aborted||e?.name==="TimeoutError"?"UPSTREAM_TIMEOUT":"FETCH_REJECTED";throw Error(stopped);}
        responsesReceived++; stage="HTTP_VALIDATION";
        if(result.status>=300&&result.status<400){stopped="REDIRECT_BLOCKED";failure={stage,operation,httpStatus:result.status};throw Error(stopped);}
        if(!result.ok){stopped="HTTP_"+result.status;failure={stage,operation,httpStatus:result.status};throw Error(stopped);}
        stage="JSON_PARSE";
        try{const data=await result.json();stage="SCHEMA_VALIDATION";return data;}catch{stopped=signal.aborted?"UPSTREAM_TIMEOUT":"INVALID_JSON";throw Error(stopped);}
      };
      const safeDate=v=>validDate(v)?v:null;
      const safeTime=v=>typeof v==="string"&&/^\d{2}:\d{2}(:\d{2})?$/.test(v)?v:null;
      const event=(x,prefix)=>({date:safeDate(x[prefix+"Date"]),time:safeTime(x[prefix+"Time"])});
      const local=t=>{
        const parts=Object.fromEntries(new Intl.DateTimeFormat("en-GB",{timeZone:"Europe/Berlin",year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",hourCycle:"h23"}).formatToParts(new Date(t)).map(x=>[x.type,x.value]));
        return {date:parts.year+"-"+parts.month+"-"+parts.day,time:parts.hour+":"+parts.minute};
      };
      try{
        for(const offset of [0,15,30,0]){
          const at=local(start+offset*60000);
          const data=await call("departureBoard",{id:"3000004",...at,duration:"30",maxJourneys:"50",rtMode:"SERVER_DEFAULT"});
          if(!Array.isArray(data.Departure)){stopped="INVALID_BOARD";break;}
          const rows=[];
          for(const item of data.Departure.slice(0,50)){
            if(!item||typeof item!=="object"){stopped="INVALID_BOARD_ROW";break;}
            const line=getDepartureLine(item);if(!["U4","U5"].includes(line))continue;
            const ref=item.JourneyDetailRef?.ref,day=safeDate(item.date);
            let alias=null;
            if(typeof ref==="string"&&ref.length>0&&ref.length<=4096&&day){
              const key=JSON.stringify([ref,day]);
              if(!aliases.has(key)){aliases.set(key,"F"+(aliases.size+1));samples.set(key,{ref,day});}
              alias=aliases.get(key);
            }
            rows.push({alias,line,date:day,time:safeTime(item.time),rtDate:safeDate(item.rtDate),rtTime:safeTime(item.rtTime),cancelled:explicitFlag(item.cancelled)});
          }
          windows.push({offset,...at,rawCount:data.Departure.length,capped:data.Departure.length>=50,rows});
          if(data.Departure.length>=50){stopped="BOARD_CAP";break;}
          if(stopped)break;
        }
        if(!stopped){
          const selected=[...samples.entries()].sort((a,b)=>windows.filter(w=>w.rows.some(r=>r.alias===aliases.get(b[0]))).length-windows.filter(w=>w.rows.some(r=>r.alias===aliases.get(a[0]))).length).slice(0,8);
          for(const [key,{ref,day}] of selected){
            const d=await call("journeyDetail",{id:ref,date:day});
            const stops=d.Stops?.Stop;
            if(!Array.isArray(stops)){stopped="INVALID_STOPS";break;}
            const a=stops.findIndex(x=>String(x.extId)==="3000004"),b=stops.findIndex((x,i)=>i>a&&String(x.extId)==="3000010");
            const from=a>=0?stops[a]:null,to=b>=0?stops[b]:null;
            details.push({alias:aliases.get(key),originFound:!!from,targetAfterOrigin:!!from&&!!to,cancelled:explicitFlag(d.cancelled,from?.cancelled,to?.cancelled),partCancelled:explicitFlag(d.partCancelled),boarding:explicitFlag(from?.boarding),alighting:explicitFlag(to?.alighting),departure:from?event(from,"dep"):null,rtDeparture:from?event(from,"rtDep"):null,arrival:to?event(to,"arr"):null,rtArrival:to?event(to,"rtArr"):null});
          }
        }
      }catch{stopped ||= stage==="REQUEST_SETUP"?"REQUEST_SETUP_FAILED":"PROCESSING_FAILURE";}
      if(stopped&&!failure)failure={stage,operation};
      return reply({diagnosticVersion:"F57.10-v3",requests,responsesReceived,budget,stopped,failure,windows,details,productFilter:{status:"SKIPPED",reason:"RMV_FILTER_NOT_VERIFIED"},complete:!stopped,validationComplete:false,detailSampleLimited:samples.size>details.length,elapsedMs:30000-(deadline-Date.now())});
    }

    // F55-dev1: authenticated preview only; production routing remains untouched.
    if (request.method === "GET" && url.pathname === "/rmv-subway") {
      const reply=(data,status=200)=>new Response(JSON.stringify(data),{status,headers:{"Content-Type":"application/json; charset=utf-8","Cache-Control":"no-store"}});
      const date=url.searchParams.get("date"),time=url.searchParams.get("time");
      const earliest=berlinInstant(date,time);
      if(earliest===null)return reply({code:"INVALID_DATE_TIME"},400);
      if(!env.RMV_ACCESS_ID)return reply({code:"RMV_ACCESS_MISSING"},500);
      try {
        const board=new URL(RMV_API_BASE+"/departureBoard");
        for(const [k,v] of Object.entries({accessId:env.RMV_ACCESS_ID,id:"3000004",date,time,duration:"30",maxJourneys:"50",rtMode:"SERVER_DEFAULT",format:"json"}))board.searchParams.set(k,v);
        const response=await upstream(board,"rmv.subway.board",10000);
        if(!response.ok)throw Error("BOARD_HTTP");
        const data=await response.json();
        if(!Array.isArray(data.Departure))throw Error("INVALID_BOARD");
        const rows=data.Departure.filter(x=>["U4","U5"].includes(getDepartureLine(x))&&explicitFlag(x.cancelled)!==true);
        const limit=24, connections=[], detailCache=new Map();
        let errors=0;
        // Capped boards are partial, but individually validated journeys remain usable.
        for(let i=0;i<Math.min(rows.length,limit);i+=4){
          await Promise.all(rows.slice(i,Math.min(i+4,limit)).map(async item=>{
            try {
              const ref=item.JourneyDetailRef?.ref;
              if(typeof ref!=="string"||!ref||ref.length>4096||!validDate(item.date))throw Error("INVALID_REFERENCE");
              const detail=new URL(RMV_API_BASE+"/journeyDetail");
              for(const [k,v] of Object.entries({accessId:env.RMV_ACCESS_ID,id:ref,date:item.date,format:"json"}))detail.searchParams.set(k,v);
              const key=JSON.stringify([ref,item.date]);
              if(!detailCache.has(key))detailCache.set(key,(async()=>{
                const dr=await upstream(detail,"rmv.subway.detail");
                if(!dr.ok)throw Error("DETAIL_HTTP");
                return dr.json();
              })());
              const d=await detailCache.get(key),stops=d.Stops?.Stop;
              if(!Array.isArray(stops))throw Error("INVALID_STOPS");
              const a=stops.findIndex(x=>String(x.extId)==="3000004");
              const b=stops.findIndex((x,j)=>j>a&&String(x.extId)==="3000010");
              if(a<0)throw Error("ORIGIN_MISSING");
              if(b<0)return;
              const from=stops[a],to=stops[b];
              if(explicitFlag(d.cancelled,item.cancelled,from.cancelled,to.cancelled)===true||explicitFlag(from.boarding)===false||explicitFlag(to.alighting)===false)return;
              if(explicitFlag(item.partCancelled,d.partCancelled)===true){errors++;return;}
              const event=(sd,st,rd,rt)=>{
                const scheduled=berlinInstant(sd,st),actual=rt?berlinInstant(rd,rt):scheduled;
                if(scheduled===null||actual===null)throw Error("INVALID_EVENT");
                return {scheduledDate:sd,scheduled:st,actualDate:rt?rd:sd,actual:rt||st,source:rt?"realtime":"schedule",scheduledMs:scheduled,actualMs:actual};
              };
              const departure=event(from.depDate,from.depTime,from.rtDepDate,from.rtDepTime);
              const arrival=event(to.arrDate,to.arrTime,to.rtArrDate,to.rtArrTime);
              if(Math.min(departure.scheduledMs,departure.actualMs)<earliest)return;
              if(arrival.actualMs<=departure.actualMs)throw Error("INVALID_ORDER");
              connections.push({line:getDepartureLine(item),departure,arrival});
            }catch{errors++;}
          }));
        }
        connections.sort((a,b)=>a.arrival.actualMs-b.arrival.actualMs||a.departure.actualMs-b.departure.actualMs||a.line.localeCompare(b.line));
        return reply({version:"0.7.8-f55-dev1",connections,rawCount:data.Departure.length,relevantCount:rows.length,detailLimit:limit,detailRequests:detailCache.size,detailErrors:errors,incomplete:errors>0||rows.length>limit||data.Departure.length>=50});
      }catch(error){const timeout=error.message==="UPSTREAM_TIMEOUT";return reply({code:timeout?"UPSTREAM_TIMEOUT":"SUBWAY_QUERY_FAILED"},timeout?504:502);}
    }

    if (request.method === "GET" && ["/app","/tests","/app-f55"].includes(url.pathname)) {
      return new Response(url.pathname === "/tests" ? INTEGRATION_HTML : url.pathname === "/app-f55" ? F55_HTML : PREVIEW_HTML, {headers:{
        "Content-Type":"text/html; charset=utf-8",
        "Cache-Control":"no-store",
        "X-Content-Type-Options":"nosniff",
        "Referrer-Policy":"no-referrer",
        "Content-Security-Policy":"default-src 'none'; script-src 'unsafe-inline' https://unpkg.com/leaflet@1.9.4/dist/leaflet.js; style-src 'unsafe-inline' https://unpkg.com/leaflet@1.9.4/dist/leaflet.css; img-src https://tile.openstreetmap.org https://unpkg.com/leaflet@1.9.4/dist/images/ data:; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'"
      }});
    }
    const response = await application.fetch(request, env);
    const headers = new Headers(response.headers);
    for (const name of ["Access-Control-Allow-Origin","Access-Control-Allow-Methods","Access-Control-Allow-Headers"]) headers.delete(name);
    headers.set("Cache-Control", "no-store");
    return new Response(response.body, {status:response.status, statusText:response.statusText, headers});
  }
};

const application = {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (request.method === "OPTIONS") {
      return new Response(null, { headers: corsHeaders });
    }

    const allowed = [
      "/health",
      "/rmv-test",
      "/rmv-departures",
      "/rmv-journey",
      "/tomtom-route"
    ];

    if (
      request.method !== "GET" ||
      !allowed.includes(url.pathname)
    ) {
      return json({
        error: "Endpoint nicht gefunden",
        version: VERSION
      }, 404);
    }

    if (url.pathname === "/health") {
      return json({
        status: "online",
        service: "zug-verkehr-api",
        backendRelease: BACKEND_RELEASE,
        version: VERSION
      });
    }

    // ==================================================
    // TomTom Routing API
    // ==================================================

    if (url.pathname === "/tomtom-route") {
      const arriveAt=url.searchParams.get("arriveAt");
      const departAt=url.searchParams.get("departAt");
      const direction=url.searchParams.get("direction") ?? "outbound";
      if(!["outbound","return"].includes(direction)||url.searchParams.getAll("direction").length>1||(arriveAt!==null&&departAt!==null)||(direction==="return"&&arriveAt!==null)||(direction==="outbound"&&departAt!==null)) return json({code:"INVALID_ROUTING_MODE",version:VERSION,backendRelease:BACKEND_RELEASE},400);
      const forecast=arriveAt??departAt;
      const timeParam=direction==="return"?"departAt":"arriveAt";
      const requested=Date.parse(forecast||"");
      const calendar=forecast?.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})/);
      const validCalendar=calendar&&Number(calendar[2])>=1&&Number(calendar[2])<=12&&Number(calendar[3])>=1&&Number(calendar[3])<=new Date(Date.UTC(Number(calendar[1]),Number(calendar[2]),0)).getUTCDate()&&Number(calendar[4])<24&&Number(calendar[5])<60&&Number(calendar[6])<60;
      if(url.searchParams.has(timeParam) && (!validCalendar||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:Z|[+-]\d{2}:\d{2})$/.test(forecast)||!Number.isFinite(requested)||requested<=Date.now()||requested>Date.now()+8*86400000||url.searchParams.getAll(timeParam).length!==1)) return json({code:direction==="return"?"INVALID_DEPART_AT":"INVALID_ARRIVE_AT",version:VERSION,backendRelease:BACKEND_RELEASE},400);
      if (!env.TOMTOM_API_KEY) {
        return json({
          status: "TomTom-Zugangsdaten fehlen",
          expectedSecret: "TOMTOM_API_KEY",
          version: VERSION
        }, 500);
      }

      try {
        const originQuery =
          url.searchParams.get("origin") ||
          "Mommenheim, Rheinland-Pfalz, Germany";

        // Startort über TomTom geocodieren
        const originUrl = new URL(
          `${TOMTOM_API_BASE}/search/2/geocode/` +
          encodeURIComponent(originQuery) + ".json"
        );

        originUrl.searchParams.set("key", env.TOMTOM_API_KEY);
        originUrl.searchParams.set("countrySet", "DE");
        originUrl.searchParams.set("limit", "1");
        originUrl.searchParams.set("language", "de-DE");

        const originResponse = await upstream(originUrl, "tomtom.geocode");

        if (!originResponse.ok) {
          return json({
            status: "TomTom-Ortssuche fehlgeschlagen",
            httpStatus: originResponse.status,
            version: VERSION
          }, 502);
        }

        const originData = await originResponse.json();
        const origin = originData.results?.[0];

        if (
          !origin ||
          !Number.isFinite(origin.position?.lat) ||
          !Number.isFinite(origin.position?.lon)
        ) {
          return json({
            status: "Startort konnte nicht gefunden werden",
            originQuery,
            version: VERSION
          }, 404);
        }

        // Bahnhof Hochheim (Main)
        const destination = {
          name: "Bahnhof Hochheim (Main)",
          address: "Bahnhof Hochheim am Main, Deutschland",
          lat: 50.00435,
          lon: 8.34953
        };

        const homePoint=origin.position.lat + "," + origin.position.lon;
        const stationPoint=destination.lat + "," + destination.lon;
        const locations=direction==="return"?stationPoint+":"+homePoint:homePoint+":"+stationPoint;

        const routeUrl = new URL(
          `${TOMTOM_API_BASE}/routing/1/calculateRoute/` +
          locations + "/json"
        );

        routeUrl.searchParams.set("key", env.TOMTOM_API_KEY);
        routeUrl.searchParams.set("traffic", "true");
        routeUrl.searchParams.set("routeType", "fastest");
        routeUrl.searchParams.set("travelMode", "car");
        routeUrl.searchParams.set("routeRepresentation", "polyline");
        routeUrl.searchParams.set("sectionType", "traffic");
        routeUrl.searchParams.set("computeTravelTimeFor", "all");
        routeUrl.searchParams.set("language", "de-DE");
        if(forecast) routeUrl.searchParams.set(timeParam,new Date(requested).toISOString().replace(".000Z","Z"));

        const routeResponse = await upstream(routeUrl, "tomtom.route");

        if (!routeResponse.ok) {
          return json({
            status: "TomTom-Routenberechnung fehlgeschlagen",
            httpStatus: routeResponse.status,
            version: VERSION
          }, 502);
        }

        const routeData = await routeResponse.json();
        const route = routeData.routes?.[0];

        if (!route?.summary) {
          return json({
            status: "TomTom hat keine Route geliefert",
            version: VERSION
          }, 502);
        }

        if(forecast){
          const s=route.summary, dep=Date.parse(s.departureTime), arr=Date.parse(s.arrivalTime);
          const reason=!Number.isFinite(dep)||!Number.isFinite(arr)?"INVALID_TIMESTAMPS":!Number.isFinite(s.travelTimeInSeconds)||s.travelTimeInSeconds<=0||arr<=dep?"INVALID_DURATION":Math.abs((direction==="return"?dep:arr)-requested)>60000?(direction==="return"?"DEPARTURE_OFFSET":"ARRIVAL_OFFSET"):Math.abs((arr-dep)/1000-s.travelTimeInSeconds)>60?"DURATION_MISMATCH":null;
          if(reason) return json({code:"INVALID_FORECAST_RESPONSE",reason,...(direction==="return"?{requestedDeparture:new Date(requested).toISOString()}:{requestedArrival:new Date(requested).toISOString()}),departureTime:s.departureTime??null,arrivalTime:s.arrivalTime??null,travelTimeSeconds:s.travelTimeInSeconds??null,version:VERSION,backendRelease:BACKEND_RELEASE},502);
        }
        const points = (route.legs || []).flatMap(leg =>
          (leg.points || []).map(point => ({
            lat: point.latitude,
            lon: point.longitude
          }))
        );

        return json({
          status: "TomTom-Routenberechnung erfolgreich",
          service: "calculateRoute",
          backendRelease: direction==="outbound" && arriveAt && url.searchParams.get("forecastContract")!=="0.7.7" ? "0.7.6" : BACKEND_RELEASE,
          implementationRelease: BACKEND_RELEASE,
          routingMode: forecast?timeParam:"current",
          ...(direction==="return"?{direction,requestedDeparture:departAt?new Date(requested).toISOString():null}:{}),
          requestedArrival: arriveAt?new Date(requested).toISOString():null,
          version: VERSION,
          trafficEnabled: true,

          origin: direction==="return"?{query:destination.name,address:destination.address,position:{lat:destination.lat,lon:destination.lon}}:{
            query: originQuery,
            address: origin.address?.freeformAddress || originQuery,
            position: origin.position
          },

          destination: direction==="return"?{name:originQuery,address:origin.address?.freeformAddress||originQuery,position:origin.position}:{
            name: destination.name,
            address: destination.address,
            position: {
              lat: destination.lat,
              lon: destination.lon
            }
          },

          route: {
            distanceMeters: route.summary.lengthInMeters ?? null,
            travelTimeSeconds: route.summary.travelTimeInSeconds ?? null,
            trafficDelaySeconds: route.summary.trafficDelayInSeconds ?? null,
            noTrafficTravelTimeSeconds:
              route.summary.noTrafficTravelTimeInSeconds ?? null,
            historicTrafficTravelTimeSeconds:
              route.summary.historicTrafficTravelTimeSeconds ?? null,
            liveTrafficTravelTimeSeconds:
              route.summary.liveTrafficIncidentsTravelTimeSeconds ?? null,
            departureTime: route.summary.departureTime ?? null,
            arrivalTime: route.summary.arrivalTime ?? null,
            points,
            trafficSections: route.sections || []
          }
        });
      } catch (error) {
        return upstreamError(error, "TomTom");
      }
    }

    // ==================================================
    // RMV API
    // ==================================================

    if (url.pathname.startsWith("/rmv-")) {
      if (!env.RMV_ACCESS_ID) {
        return json({
          error: "RMV-Zugangsdaten fehlen",
          expectedSecret: "RMV_ACCESS_ID",
          version: VERSION
        }, 500);
      }

      try {
        // ----------------------------------------------
        // RMV Haltestellensuche
        // ----------------------------------------------

        if (url.pathname === "/rmv-test") {
          const input =
            url.searchParams.get("input") || "Hochheim";

          const rmvUrl = new URL(`${RMV_API_BASE}/location.name`);

          rmvUrl.searchParams.set("accessId", env.RMV_ACCESS_ID);
          rmvUrl.searchParams.set("input", input);
          rmvUrl.searchParams.set("format", "json");

          const response = await upstream(rmvUrl, "rmv.location");

          if (!response.ok) {
            return json({
              status: "RMV-Fehler",
              httpStatus: response.status,
              version: VERSION
            }, 502);
          }

          const original = await response.json();

          return json({
            status: "RMV-Verbindung erfolgreich",
            service: "location.name",
            searchInput: input,
            version: VERSION,
            result: repairObjectStrings(original)
          });
        }

        // ----------------------------------------------
        // RMV Abfahrten Hochheim
        // ----------------------------------------------

        if (url.pathname === "/rmv-departures") {
          const travelDirection=url.searchParams.get("direction")??"outbound";
          const station=url.searchParams.get("station")??(travelDirection==="return"?"3000010":"3006998");
          if(url.searchParams.getAll("direction").length>1||url.searchParams.getAll("station").length>1||!(travelDirection==="outbound"?station==="3006998":travelDirection==="return"&&["3000010","3007010"].includes(station))) return json({code:"INVALID_RAIL_DIRECTION",version:VERSION},400);
          const date = url.searchParams.get("date");
          const time = url.searchParams.get("time");

          const berlinNow = new Intl.DateTimeFormat("en-GB", {
            timeZone: "Europe/Berlin",
            year: "numeric",
            month: "2-digit",
            day: "2-digit",
            hour: "2-digit",
            minute: "2-digit",
            hourCycle: "h23"
          }).formatToParts(new Date());

          const parts = {};
          for (const part of berlinNow) {
            parts[part.type] = part.value;
          }

          const requestedDate =
            date || `${parts.year}-${parts.month}-${parts.day}`;

          const requestedTime =
            time || `${parts.hour}:${parts.minute}`;

          const duration = Number(
            url.searchParams.get("duration") || 180
          );

          if (!validDate(requestedDate)) {
            return json({
              error: "Ungültiges Datum",
              version: VERSION
            }, 400);
          }

          if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(requestedTime)) {
            return json({
              error: "Ungültige Uhrzeit",
              version: VERSION
            }, 400);
          }

          if (
            !Number.isInteger(duration) ||
            duration < 1 ||
            duration > 1439
          ) {
            return json({
              error: "Ungültige Dauer",
              version: VERSION
            }, 400);
          }

          const rmvUrl = new URL(`${RMV_API_BASE}/departureBoard`);

          rmvUrl.searchParams.set("accessId", env.RMV_ACCESS_ID);
          rmvUrl.searchParams.set("id", station);
          rmvUrl.searchParams.set("date", requestedDate);
          rmvUrl.searchParams.set("time", requestedTime);
          rmvUrl.searchParams.set("duration", String(duration));
          rmvUrl.searchParams.set("maxJourneys", "100");
          rmvUrl.searchParams.set("rtMode", "SERVER_DEFAULT");
          rmvUrl.searchParams.set("format", "json");

          const response = await upstream(rmvUrl, "rmv.departureBoard");

          if (!response.ok) {
            return json({
              status: "RMV-Abfrage fehlgeschlagen",
              httpStatus: response.status,
              version: VERSION
            }, 502);
          }

          const original = await response.json();
          const result = repairObjectStrings(original);
          if(url.searchParams.get("summary")==="true"){
            const rows=Array.isArray(original.Departure)?original.Departure:null;
            if(!rows)return json({code:"INVALID_DEPARTURE_BOARD",version:VERSION},502);
            const relevant=rows.filter(item=>["S1","RE4","RE14"].includes(getDepartureLine(item)));
            return json({status:"success",direction:travelDirection,stationId:station,departures:rows.length,relevantDepartures:relevant.length,limitReached:rows.length>=100,lines:[...new Set(relevant.map(getDepartureLine))],connections:relevant.map(item=>({line:getDepartureLine(item),stationId:item.stopExtId,date:item.date,time:item.time,rtDate:item.rtDate,rtTime:item.rtTime}))});
          }
          const compact=travelDirection==="return"&&url.searchParams.get("compact")==="true";
          if(compact){
            if(!Array.isArray(original.Departure))return json({code:"INVALID_DEPARTURE_BOARD",version:VERSION},502);
            const rows=original.Departure, relevant=rows.filter(item=>["S1","RE4","RE14"].includes(getDepartureLine(item)));
            const key=await tokenKey(env.RMV_ACCESS_ID);
            const Departure=await Promise.all(relevant.map(async item=>{
              const stationId=String(item.stopExtId??"");
              const token=["3000010","3007010"].includes(stationId)?await issueJourneyToken(item,key,travelDirection,stationId):null;
              return {ProductAtStop:{name:getDepartureLine(item)},stopExtId:stationId,JourneyDetailRef:{ref:item.JourneyDetailRef?.ref},date:item.date,time:item.time,rtDate:item.rtDate,rtTime:item.rtTime,cancelled:item.cancelled,journeyToken:token};
            }));
            return json({status:"success",version:VERSION,backendRelease:BACKEND_RELEASE,stationId:station,rawCount:rows.length,limitReached:rows.length>=100,result:{Departure}});
          }
          const key = await tokenKey(env.RMV_ACCESS_ID);
          if (Array.isArray(original.Departure)) {
            await Promise.all(original.Departure.map(async (item,i)=>{
              const actualStation=travelDirection==="return"?String(item.stopExtId??""):station;
              if(travelDirection==="return"&&!["3000010","3007010"].includes(actualStation)) return;
              const token=await issueJourneyToken(item,key,travelDirection,actualStation);
              if(token) result.Departure[i].journeyToken=token;
            }));
          }

          return json({
            status: "RMV-Abfahrtsabfrage erfolgreich",
            service: "departureBoard",
            station: travelDirection==="outbound"?"Hochheim (Main) Bf":station==="3007010"?"Frankfurt Hbf tief":"Frankfurt Hbf",
            stationId: station,
            ...(travelDirection==="return"?{travelDirection}:{}),
            requestedDate,
            requestedTime,
            durationMinutes: duration,
            realtimeMode: "SERVER_DEFAULT",
            version: VERSION,
            result
          });
        }

        // ----------------------------------------------
        // RMV Fahrtdetail
        // ----------------------------------------------

        if (url.pathname === "/rmv-journey") {
          const travelDirection=url.searchParams.get("direction")??"outbound";
          const station=url.searchParams.get("station")??(travelDirection==="return"?"3000010":"3006998");
          if(url.searchParams.getAll("direction").length>1||url.searchParams.getAll("station").length>1||!(travelDirection==="outbound"?station==="3006998":travelDirection==="return"&&["3000010","3007010"].includes(station))) return json({code:"INVALID_RAIL_DIRECTION",version:VERSION},400);
          const date = url.searchParams.get("date");
          const time = url.searchParams.get("time");
          const line = url.searchParams.get("line");

          if (!validDate(date)) {
            return json({
              error: "Datum fehlt oder ist ungültig",
              version: VERSION
            }, 400);
          }

          if (
            !time ||
            !/^([01]\d|2[0-3]):[0-5]\d$/.test(time)
          ) {
            return json({
              error: "Uhrzeit fehlt oder ist ungültig",
              version: VERSION
            }, 400);
          }

          if (!line || !/^[A-Za-z0-9 ]{1,15}$/.test(line)) {
            return json({
              error: "Linie fehlt oder ist ungültig",
              version: VERSION
            }, 400);
          }


          let selected;
          const token = url.searchParams.get("journeyToken");
          if (token !== null) {
            selected = await readJourneyToken(token,env.RMV_ACCESS_ID);
            if (!selected || (selected.travelDirection??"outbound")!==travelDirection || (selected.boardStation??"3006998")!==station || selected.date !== date || selected.time !== time+":00" || getDepartureLine(selected)!==line.toUpperCase().replace(/\s/g,"")) {
              return json({error:"Ungültige oder abgelaufene Fahrtreferenz",code:"INVALID_JOURNEY_TOKEN",version:VERSION},400);
            }
          } else {
          const departureUrl =
            new URL(`${RMV_API_BASE}/departureBoard`);

          departureUrl.searchParams.set("accessId", env.RMV_ACCESS_ID);
          departureUrl.searchParams.set("id", station);
          departureUrl.searchParams.set("date", date);
          departureUrl.searchParams.set("time", time);
          departureUrl.searchParams.set("duration", "30");
          departureUrl.searchParams.set("maxJourneys", "100");
          departureUrl.searchParams.set("rtMode", "SERVER_DEFAULT");
          departureUrl.searchParams.set("format", "json");

          const departureResponse = await upstream(departureUrl, "rmv.departureBoard");

          if (!departureResponse.ok) {
            return json({
              status: "RMV-Abfahrtsabfrage fehlgeschlagen",
              httpStatus: departureResponse.status,
              version: VERSION
            }, 502);
          }

          const departureOriginal =
            await departureResponse.json();

          const departures = departureOriginal.Departure || [];
          const requestedLine = line.toUpperCase().replace(/\s/g, "");
          const requestedTime = `${time}:00`;

          const matches = departures.filter(item =>
            getDepartureLine(item) === requestedLine &&
            item.time === requestedTime &&
            item.date === date &&
            item.JourneyDetailRef?.ref
          );

          if (matches.length === 0) {
            return json({
              status: "Keine passende Abfahrt gefunden",
              station: travelDirection==="outbound"?"Hochheim (Main) Bf":"Frankfurt Hbf",
              requestedDate: date,
              requestedTime: time,
              requestedLine: line,
              availableDepartures: departures
                .filter(item =>
                  getDepartureLine(item) === requestedLine
                )
                .map(item => ({
                  time: item.time || null,
                  realtime: item.rtTime || null,
                  line: getDepartureLine(item),
                  direction: fixMojibake(item.direction || null)
                })),
              version: VERSION
            }, 404);
          }

          if (matches.length > 1) {
            return json({
              status: "Mehrere passende Abfahrten gefunden",
              requestedDate: date,
              requestedTime: time,
              requestedLine: line,
              matches: matches.map(item => ({
                time: item.time || null,
                realtime: item.rtTime || null,
                direction: fixMojibake(item.direction || null)
              })),
              version: VERSION
            }, 409);
          }

          selected = matches[0];
          }
          const journeyRef = selected.JourneyDetailRef.ref;

          const journeyUrl =
            new URL(`${RMV_API_BASE}/journeyDetail`);

          journeyUrl.searchParams.set("accessId", env.RMV_ACCESS_ID);
          journeyUrl.searchParams.set("id", journeyRef);
          journeyUrl.searchParams.set("date", date);
          journeyUrl.searchParams.set("format", "json");

          const journeyResponse = await upstream(journeyUrl, "rmv.journeyDetail");

          if (!journeyResponse.ok) {
            return json({
              status: "RMV-Fahrtdetail fehlgeschlagen",
              httpStatus: journeyResponse.status,
              version: VERSION
            }, 502);
          }

          const journeyOriginal = await journeyResponse.json();
          const journeyData = repairObjectStrings(journeyOriginal);
          const stops = journeyData.Stops?.Stop || [];

          const departureIndex=stops.findIndex(stop=>String(stop.extId)===station && (travelDirection==="outbound" || (stop.depTime===selected.time && stop.depDate===selected.date)));
          const arrivalIndex=stops.findIndex((stop,index)=>departureIndex!==-1&&index>departureIndex&&(travelDirection==="return"?String(stop.extId)===STATIONS.hochheimRMV:["3000010","3007010"].includes(String(stop.extId))));
          const hochheimIndex=travelDirection==="return"?arrivalIndex:departureIndex;
          const frankfurtIndex=travelDirection==="return"?departureIndex:arrivalIndex;
          if(departureIndex===-1||arrivalIndex===-1) return json({
            status:"Fahrtverlauf erhalten, Zielhalt nicht eindeutig gefunden",requestedDate:date,requestedTime:time,requestedLine:line,stopsFound:stops.length,hochheimFound:hochheimIndex!==-1,frankfurtFound:frankfurtIndex!==-1,rawJourneyOriginal:journeyOriginal,version:VERSION
          });
          const departureStop=stops[departureIndex];
          const arrivalStop=stops[arrivalIndex];

          // HAFAS boarding/alighting restrictions are distinct from cancellations.
          const boardingAllowed = explicitFlag(departureStop.rtBoarding) ?? explicitFlag(departureStop.boarding);
          const alightingAllowed = explicitFlag(arrivalStop.rtAlighting) ?? explicitFlag(arrivalStop.alighting);
          const cancellation = {
            journeyCancelled: explicitFlag(selected.cancelled, journeyData.cancelled),
            departureCancelled: explicitFlag(departureStop.depCancelled, departureStop.cancelled),
            arrivalCancelled: explicitFlag(arrivalStop.arrCancelled, arrivalStop.cancelled),
            partCancelled: explicitFlag(selected.partCancelled, journeyData.partCancelled)
          };

          const departureScheduled =
            departureStop.depTime || selected.time || null;

          const departureRealtime =
            departureStop.rtDepTime || selected.rtTime || null;

          const arrivalScheduled = arrivalStop.arrTime || null;
          const arrivalRealtime = arrivalStop.rtArrTime || null;

          const depDates = eventDates(departureStop.depDate || selected.date, departureStop.rtDepTime ? departureStop.rtDepDate : selected.rtDate, departureRealtime);
          const arrDates = eventDates(arrivalStop.arrDate, arrivalStop.rtArrDate, arrivalRealtime);
          const departureDelay = datedMinutes(depDates.scheduledDate, departureScheduled, depDates.realtimeDate, departureRealtime);

          const arrivalDelay = datedMinutes(arrDates.scheduledDate, arrivalScheduled, arrDates.realtimeDate, arrivalRealtime);

          const departureActual =
            departureRealtime || departureScheduled;

          const arrivalActual =
            arrivalRealtime || arrivalScheduled;

          const nonnegative = n => n !== null && n >= 0 ? n : null;
          const scheduledDuration = nonnegative(datedMinutes(depDates.scheduledDate, departureScheduled, arrDates.scheduledDate, arrivalScheduled));

          const realtimeDuration =
            departureRealtime && arrivalRealtime
              ? nonnegative(datedMinutes(depDates.realtimeDate, departureRealtime, arrDates.realtimeDate, arrivalRealtime))
              : null;

          const actualDuration =
            nonnegative(datedMinutes(depDates.actualDate, departureActual, arrDates.actualDate, arrivalActual));

          const departurePlatformRealtime =
            departureStop.rtDepTrack || selected.rtTrack || null;

          const departurePlatform =
            departurePlatformRealtime || departureStop.depTrack || null;

          const arrivalPlatformRealtime =
            arrivalStop.rtArrTrack || null;

          const arrivalPlatform =
            arrivalPlatformRealtime || arrivalStop.arrTrack || null;

          const departurePlatformChanged =
            !!departurePlatformRealtime &&
            !!departureStop.depTrack &&
            departurePlatformRealtime !== departureStop.depTrack;

          const arrivalPlatformChanged =
            !!arrivalPlatformRealtime &&
            !!arrivalStop.arrTrack &&
            arrivalPlatformRealtime !== arrivalStop.arrTrack;

          const routeStops = stops
            .slice(departureIndex, arrivalIndex + 1)
            .map(stop => ({
              name: stop.name || null,
              stationId: stop.extId || null,

              arrival: formatTime(stop.rtArrTime || stop.arrTime),
              departure: formatTime(stop.rtDepTime || stop.depTime),

              arrivalScheduled: formatTime(stop.arrTime),
              departureScheduled: formatTime(stop.depTime),

              arrivalRealtime: formatTime(stop.rtArrTime),
              departureRealtime: formatTime(stop.rtDepTime),

              arrivalPlatform:
                stop.rtArrTrack || stop.arrTrack || null,

              departurePlatform:
                stop.rtDepTrack || stop.depTrack || null
            }));

          const rawMessages = journeyData.Messages?.Message || [];

          const disruptions = rawMessages.map(message => ({
            id: message.id || null,

            category:
              message.messageCategory?.[0]?.name ||
              message.type ||
              null,

            headline: message.head || null,
            description: message.lead || null,
            details: message.text || null,

            active:
              message.act === true ||
              message.act === "true" ||
              null,

            validFromDate: message.sDate || null,
            validFromTime: message.sTime || null,
            validUntilDate: message.eDate || null,
            validUntilTime: message.eTime || null,

            affectedStops:
              (message.affectedStops?.StopLocation || []).map(stop => ({
                name: stop.name || null,
                id: stop.extId || null
              })),

            routeIndexFrom: message.routeIdxFrom ?? null,
            routeIndexTo: message.routeIdxTo ?? null,

            links: (message.channel || []).flatMap(channel =>
              (channel.url || []).map(link => ({
                name: link.name || null,
                url: link.url || null
              }))
            )
          }));

          const product =
            journeyData.Product?.[0] ||
            journeyData.Names?.Name?.[0]?.Product ||
            null;

          const operator =
            product?.operatorInfo?.name ||
            product?.operator ||
            null;

          const arrivalStationName =
            arrivalStop.name || (travelDirection==="return"?"Hochheim (Main) Bf":"Frankfurt (Main) Hbf");

          const isDeepStation =
            String(arrivalStop.extId) === "3007010";

          return json({
            status: "success",
            service: "journeyDetail",
            version: VERSION,

            journey: {
              line: getDepartureLine(selected),
              productNumber: product?.num || null,

              displayNumber:
                product?.displayNumber ||
                product?.name ||
                getDepartureLine(selected),

              rmvMatchId: product?.matchId || null,
              operator,

              routeValidation: {
                hochheimFound: true,
                frankfurtFoundAfterHochheim: travelDirection==="outbound",
                ...(travelDirection==="return"?{travelDirection,hochheimFoundAfterFrankfurt:true,departureIndex,arrivalIndex}:{}),
                hochheimIndex,
                frankfurtIndex,
                destinationStationId: arrivalStop.extId || null
              },

              direction: fixMojibake(selected.direction || null),
              journeyStatus: selected.JourneyStatus || null,
              cancellation,
              boardingAllowed,
              alightingAllowed,
              explicitlyUnavailable: Object.values(cancellation).slice(0,3).includes(true) || boardingAllowed === false || alightingAllowed === false,
              prognosisType: selected.prognosisType || null,

              departure: {
                station: departureStop.name || (travelDirection==="return"?"Frankfurt Hbf":"Hochheim (Main) Bf"),
                ...depDates,
                scheduled: formatTime(departureScheduled),
                realtime: formatTime(departureRealtime),
                actual: formatTime(departureActual),
                delayMinutes: departureDelay,
                platformScheduled: departureStop.depTrack || null,
                platformRealtime: departurePlatformRealtime,
                platform: departurePlatform,
                platformChanged: departurePlatformChanged,
                realtimeAvailable: !!departureRealtime
              },

              arrival: {
                station: arrivalStationName,
                ...arrDates,
                stationId: arrivalStop.extId || null,
                stationType: travelDirection==="return"?"Hochheim":isDeepStation
                  ? "Frankfurt Hbf tief"
                  : "Frankfurt Hbf",

                scheduled: formatTime(arrivalScheduled),
                realtime: formatTime(arrivalRealtime),
                actual: formatTime(arrivalActual),
                delayMinutes: arrivalDelay,

                platformScheduled: arrivalStop.arrTrack || null,
                platformRealtime: arrivalPlatformRealtime,
                platform: arrivalPlatform,
                platformChanged: arrivalPlatformChanged,
                realtimeAvailable: !!arrivalRealtime
              },

              durationMinutes: actualDuration,
              scheduledDurationMinutes: scheduledDuration,
              realtimeDurationMinutes: realtimeDuration,
              stops: routeStops,
              disruptionCount: disruptions.length,
              disruptions
            },

            rawJourney: journeyData,
            rawJourneyOriginal: journeyOriginal
          });
        }

      } catch (error) {
        return upstreamError(error, "RMV");
      }
    }

    return json({ error: "Endpoint nicht gefunden", version: VERSION }, 404);
  }
};

// Preview-only snapshot of index.html at frontend commit 597660b.
const PREVIEW_HTML = "\n<!DOCTYPE html>\n<html lang=\"de\">\n<head>\n<meta charset=\"UTF-8\">\n<meta name=\"viewport\" content=\"width=device-width, initial-scale=1\">\n<meta name=\"theme-color\" content=\"#10243a\">\n<title>Georgs Pendel-Check</title>\n<style>\n:root {\n  --navy:#10243a; --blue:#1769aa; --blue-light:#eaf2f9;\n  --background:#f3f6f9; --surface:#fff; --text:#17283a;\n  --muted:#607184; --border:#dce4eb; --green:#23834a;\n  --green-bg:#edf8f0; --yellow-bg:#fff4dc;\n  --yellow-text:#805600; --red-bg:#fff0f0; --radius:18px;\n}\n* { box-sizing:border-box; }\nbody {\n  margin:0; padding:20px;\n  font-family:-apple-system,BlinkMacSystemFont,\"Segoe UI\",sans-serif;\n  background:var(--background); color:var(--text); line-height:1.45;\n}\nmain {\n  width:100%; max-width:760px; margin:12px auto;\n  padding:clamp(18px,3vw,30px); background:var(--surface);\n  border:1px solid #e8edf2; border-radius:24px;\n  box-shadow:0 8px 30px rgba(16,36,58,.07);\n}\n.header { margin-bottom:22px; }\n.header h1 { margin:0; font-size:clamp(25px,4vw,32px); letter-spacing:-.6px; }\n.header p { margin:5px 0 0; color:var(--muted); font-size:14px; }\n.header .personal { margin-top:3px; color:var(--blue); font-size:17px; font-weight:700; }\n.route {\n  display:grid; grid-template-columns:1fr; gap:9px;\n  padding:17px 19px; background:var(--blue-light); border-radius:var(--radius);\n}\n.route-stop { display:flex; align-items:center; gap:12px; font-size:16px; font-weight:650; }\n.route-icon { width:27px; text-align:center; font-size:20px; flex-shrink:0; }\n.route-connector {\n  margin-left:8px; padding-left:19px; border-left:2px solid #b9cddd;\n  min-height:17px; color:var(--muted); font-size:12px;\n  display:flex; align-items:center;\n}\n.settings {\n  margin-top:17px; padding:18px; background:#f5f8fa;\n  border:1px solid #edf1f4; border-radius:var(--radius);\n}\n.settings label { display:block; margin-bottom:10px; font-size:16px; font-weight:700; }\n.time-wrap {\n  display:flex; align-items:center; justify-content:center;\n  min-height:62px; padding:5px 12px; background:white;\n  border:1px solid #cbd6df; border-radius:12px;\n}\ninput[type=\"time\"] {\n  width:100%; max-width:190px; padding:5px; border:0; outline:none;\n  background:transparent; color:var(--text); font-family:inherit;\n  font-size:28px; font-weight:650; text-align:center;\n}\n.days { margin-top:10px; color:var(--muted); font-size:13px; }\n.buffer-settings { flex:1; }\n.buffer-settings label { font-weight:700; }\n.buffer-settings input { display:block; width:100%; min-height:44px; accent-color:var(--blue); }\n.reserve {\n  display:flex; align-items:center; gap:8px; margin:15px 2px;\n  color:var(--muted); font-size:13px;\n}\nbutton {\n  width:100%; min-height:54px; padding:14px 18px; border:0;\n  border-radius:13px; background:var(--blue); color:white;\n  font-family:inherit; font-size:16px; font-weight:700; cursor:pointer;\n  transition:background .15s,transform .15s;\n}\nbutton:active { transform:scale(.99); }\nbutton:hover { background:#12588f; }\nbutton:disabled { opacity:.6; cursor:wait; }\n.results { margin-top:25px; }\n.results h2 { margin:0 0 12px; font-size:21px; letter-spacing:-.3px; }\n.result-meta { margin-bottom:16px; color:var(--muted); font-size:13px; line-height:1.65; }\n.result-count { margin:12px 0; color:var(--green); font-weight:750; }\n.card {\n  margin-top:12px; padding:17px; border:1px solid var(--border);\n  border-radius:var(--radius); background:#f5f8fa;\n}\n.journey-select { margin-top:12px; min-height:44px; }\n.journey-select[aria-pressed=\"true\"] { background:var(--green); }\n.card.best { border:2px solid var(--green); background:var(--green-bg); }\n.tag {\n  display:inline-block; margin-bottom:8px; padding:4px 9px;\n  border-radius:7px; background:#e1eee5; color:#23643a;\n  font-size:12px; font-weight:700;\n}\n.line { font-size:19px; font-weight:800; }\n.operator { color:var(--muted); font-size:13px; font-weight:600; }\n.times { display:grid; grid-template-columns:1fr 1fr; gap:12px; margin:15px 0; }\n.times > div:last-child { text-align:right; }\n.station { color:var(--muted); font-size:13px; }\n.time { margin:2px 0; font-size:25px; font-weight:800; font-variant-numeric:tabular-nums; }\n.platform { color:var(--muted); font-size:12px; }\n.detail { color:var(--muted); font-size:12px; line-height:1.6; }\n.good { color:#23643a; }\n.warn {\n  margin-top:11px; padding:12px; border-radius:11px;\n  background:var(--yellow-bg); color:var(--yellow-text);\n  font-size:13px; line-height:1.5;\n}\n.bad {\n  margin-top:12px; padding:13px; border-radius:11px;\n  background:var(--red-bg); color:#8a2525; font-size:14px;\n}\n.small { color:var(--muted); font-size:12px; line-height:1.6; }\n.section { margin-top:20px; }\n@media (min-width:650px) {\n  .route { grid-template-columns:1fr 1fr 1fr; align-items:center; gap:10px; }\n  .route-connector { display:none; }\n  .route-stop { font-size:14px; }\n}\n@media (max-width:480px) {\n  body { padding:10px; }\n  main { margin:4px auto; padding:17px; border-radius:19px; }\n  .route { padding:14px; }\n  .settings { padding:15px; }\n  .time { font-size:23px; }\n}\n#route-map { height:clamp(280px,48vh,480px); max-height:60vh; margin-top:12px; border-radius:12px; }\n.map-panel summary { cursor:pointer; font-weight:700; }\n.map-panel button { width:auto; min-height:44px; margin-top:8px; }\n.leaflet-container { z-index:0; }\n.cockpit {background:#143e38;color:white;padding:22px;border-radius:18px;text-align:center;margin:12px 0;}\n.cockpit .time {font-size:clamp(44px,10vw,64px);line-height:1.15;}\n.cockpit .detail {color:#d4e9df;}\n.timeline {list-style:none;padding:0;margin:16px 0;text-align:left;}\n.timeline li {display:grid;grid-template-columns:65px 1fr;gap:12px;padding:12px 0;border-bottom:1px solid var(--border);}\n.timeline small {display:block;color:var(--muted);}\n.cockpit-countdown {font-weight:700;margin-top:12px;}\n.cockpit-countdown[data-state=\"soon\"] {color:#ffdc91;}\n.cockpit-countdown[data-state=\"urgent\"],.cockpit-countdown[data-state=\"expired\"] {color:#ffb4b4;}\n.alternatives summary {cursor:pointer;font-weight:700;padding:10px 0;}\n.rail-highlight {background:#e8f1fb;border:1px solid #c5d9ec;border-radius:14px;padding:14px;margin:12px 0;}\n.rail-highlight .line {color:#1769aa;font-size:24px;}\n.rail-highlight .times {margin:10px 0;}\n.rail-highlight .time {font-size:clamp(23px,6vw,32px);}\n.cockpit-metrics {display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px;margin-top:14px;}\n.cockpit-metrics>div {background:white;border:1px solid var(--border);border-radius:12px;padding:12px 6px;text-align:center;}\n.cockpit-metrics span {display:block;font-size:12px;color:var(--muted);}\n.cockpit-metrics strong {display:block;font-size:clamp(20px,5vw,28px);font-variant-numeric:tabular-nums;}\n.cockpit-metrics>div:last-child strong {color:#23643a;}\n.direction-tabs{display:flex;gap:8px;margin-bottom:16px}.direction-tabs button{flex:1;margin:0}.direction-tabs button[aria-pressed=false]{background:#e2e8ee;color:#10243a}#returnSettings input,#returnSettings select{display:block;width:100%;margin:8px 0 16px;padding:10px;font:inherit} [hidden]{display:none!important}\n</style>\n</head>\n<body>\n<main>\n  <header class=\"header\">\n    <h1>🚆 Zug & Verkehr</h1>\n    <p class=\"personal\">Georgs Pendel-Check</p>\n    <p>Dein persönlicher Weg von Mommenheim nach Frankfurt</p>\n  </header>\n\n  <div class=\"direction-tabs\"><button type=\"button\" id=\"outboundTab\" aria-pressed=\"true\">Hinfahrt</button><button type=\"button\" id=\"returnTab\" aria-pressed=\"false\">Rückfahrt</button></div>\n  <div id=\"outboundSettings\"><section class=\"route\">\n    <div class=\"route-stop\"><span class=\"route-icon\">🏠</span><span>Mommenheim</span></div>\n    <div class=\"route-connector\">↓ Anfahrt zum Bahnhof</div>\n    <div class=\"route-stop\"><span class=\"route-icon\">🚉</span><span>Hochheim (Main)</span></div>\n    <div class=\"route-connector\">↓ Zugverbindung</div>\n    <div class=\"route-stop\"><span class=\"route-icon\">🏙️</span><span>Frankfurt Hbf</span></div>\n  </section>\n\n  <section class=\"settings\">\n    <label for=\"arrival\">Gewünschte Ankunft in Frankfurt</label>\n    <div class=\"time-wrap\">\n      <input type=\"time\" id=\"arrival\" value=\"08:30\">\n    </div>\n    <div class=\"days\">📅 Reisetage: Montag bis Freitag</div>\n  </section>\n\n  <div class=\"reserve\">\n    <span>⏱️</span>\n    <div class=\"buffer-settings\"><label for=\"stationBuffer\">Gesamtpuffer in Hochheim: <output id=\"bufferValue\">5</output> Minuten</label><input id=\"stationBuffer\" type=\"range\" min=\"5\" max=\"30\" step=\"1\" value=\"5\"><div>Parkplatzsuche, Fußweg zum Bahnsteig und Reserve</div></div>\n  </div>\n\n  <button id=\"checkButton\" type=\"button\">Verbindung jetzt prüfen</button>\n\n  </div><section id=\"returnSettings\" hidden><div class=\"route\">Frankfurt Hbf → Hochheim → Mommenheim</div><div class=\"settings\"><label for=\"returnMode\">Rückfahrt</label><select id=\"returnMode\"><option value=\"now\">Ich möchte jetzt nach Hause</option><option value=\"plan\">Rückfahrt für später planen</option></select><div id=\"returnPlan\" hidden><label for=\"returnTime\">Früheste Zugabfahrt</label><input type=\"time\" id=\"returnTime\" value=\"17:00\"></div><label for=\"accessBuffer\">Minuten bis zum Frankfurter Bahnsteig</label><input type=\"number\" id=\"accessBuffer\" min=\"0\" max=\"60\" value=\"10\"><label for=\"returnBuffer\">Minuten bis zur Autoabfahrt in Hochheim</label><input type=\"number\" id=\"returnBuffer\" min=\"5\" max=\"30\" value=\"5\"></div><button type=\"button\" id=\"returnCheck\">Jetzt nach Hause</button></section>\n  <section id=\"status\" class=\"results\">\n    <h2>🚉 Deine Zugverbindungen</h2>\n    <p class=\"small\">Bereit für deinen Pendel-Check.</p>\n  </section>\n</main>\n\n<script>\n(() => {\n\"use strict\";\n\nconst API_BASE = location.origin;\n// Production endpoint retained; v0.7.3 integration requires a separate authenticated test harness.\nconst APP_VERSION = \"0.9.4\";\nconst FORECAST_LIMIT=5;\nconst BACKEND_VERSION = \"0.7.4\";\nconst TOTAL_TIMEOUT_MS = 30000;\nconst HOCHHEIM_BUFFER_MINUTES = 5;\nconst SEARCH_WINDOW_MINUTES = 180;\nconst LINES = new Set([\"S1\",\"RE4\",\"RE14\"]);\nconst MAX_DETAIL_REQUESTS = 24;\n\nconst arrivalInput = document.getElementById(\"arrival\");\nconst statusBox = document.getElementById(\"status\");\nconst checkButton = document.getElementById(\"checkButton\");\n\nconst bufferInput=document.getElementById(\"stationBuffer\");\nconst bufferValue=document.getElementById(\"bufferValue\");\nfunction normalizeBuffer(value){const n=Number(value);return Number.isInteger(n)&&n>=5&&n<=30?n:5;}\nlet savedBuffer=5;\ntry { savedBuffer=normalizeBuffer(localStorage.getItem(\"stationBuffer\")); } catch (_) {}\nbufferInput.value=String(savedBuffer);\nbufferValue.textContent=String(savedBuffer);\nbufferInput.addEventListener(\"input\",()=>{bufferValue.textContent=String(normalizeBuffer(bufferInput.value));});\nbufferInput.addEventListener(\"change\",()=>{\n  const value=normalizeBuffer(bufferInput.value);\n  try {localStorage.setItem(\"stationBuffer\",String(value));} catch (_) {}\n  clearRouteMap();\n  statusBox.innerHTML='<p class=\"small\">Bahnhofspuffer geändert. Bitte Verbindungen erneut prüfen.</p>';\n  checkConnection();\n});\nlet countdownTimer=null;\nfunction stopCountdown(){if(countdownTimer!==null){clearInterval(countdownTimer);countdownTimer=null;}}\nconst savedTime = localStorage.getItem(\"arrivalTime\");\nif (savedTime) arrivalInput.value = savedTime;\n\narrivalInput.addEventListener(\"change\", () => {\n  localStorage.setItem(\"arrivalTime\",arrivalInput.value);\n  stopCountdown();clearRouteMap();statusBox.innerHTML='<p class=\"small\">Ankunftszeit geändert. Bitte erneut prüfen.</p>';\n});\n\nfunction esc(value) {\n  return String(value ?? \"\").replace(/[&<>\"']/g,c => ({\n    \"&\":\"&amp;\",\"<\":\"&lt;\",\">\":\"&gt;\",'\"':\"&quot;\",\"'\":\"&#039;\"\n  })[c]);\n}\n\nfunction berlinParts(date) {\n  const parts = new Intl.DateTimeFormat(\"en-GB\",{\n    timeZone:\"Europe/Berlin\",\n    year:\"numeric\",month:\"2-digit\",day:\"2-digit\",\n    hour:\"2-digit\",minute:\"2-digit\",hourCycle:\"h23\"\n  }).formatToParts(date);\n  return Object.fromEntries(parts.map(p => [p.type,p.value]));\n}\n\nfunction berlinStamp(day,time) {\n  if (!/^\\d{4}-\\d{2}-\\d{2}$/.test(day || \"\") || !/^\\d{2}:\\d{2}$/.test(time || \"\")) return NaN;\n  const guess = Date.parse(day+\"T\"+time+\":00Z\");\n  const matches = [1,2].map(offset=>guess-offset*3600000).filter(ms=>{\n    if (!Number.isFinite(ms)) return false;\n    const p=dateAndTime(new Date(ms));\n    return p.date===day && p.time===time;\n  });\n  return matches.length===1 ? matches[0] : NaN;\n}\nfunction targetDateFor(timeValue) {\n  const now=Date.now();\n  const day=dateAndTime(new Date(now)).date;\n  const calendar=new Date(day+\"T12:00:00Z\");\n  for(let i=0;i<8;i++){\n    const weekday=calendar.getUTCDay();\n    const stamp=berlinStamp(calendar.toISOString().slice(0,10),timeValue);\n    if(weekday>=1 && weekday<=5 && stamp>now) return new Date(stamp);\n    calendar.setUTCDate(calendar.getUTCDate()+1);\n  }\n  throw new Error(\"Ungültige Ankunftszeit\");\n}\nfunction assessJourney(j,target,now,driveMinutes,buffer=HOCHHEIM_BUFFER_MINUTES) {\n  if (!j?.routeValidation?.hochheimFound || !j.routeValidation.frankfurtFoundAfterHochheim ||\n      j.explicitlyUnavailable===true || j.boardingAllowed===false || j.alightingAllowed===false ||\n      j.cancellation?.journeyCancelled===true || j.cancellation?.departureCancelled===true ||\n      j.cancellation?.arrivalCancelled===true) return null;\n  const d=j.departure || {}, a=j.arrival || {};\n  const plan=berlinStamp(d.scheduledDate,d.scheduled);\n  const dep=berlinStamp(d.actualDate,d.actual);\n  const arr=berlinStamp(a.actualDate,a.actual);\n  if (![plan,dep,arr].every(Number.isFinite) || dep<=now || arr<dep || arr>target) return null;\n  const leave=Number.isFinite(driveMinutes) ? Math.min(plan,dep)-(driveMinutes+normalizeBuffer(buffer))*60000 : null;\n  if (leave!==null && leave<now) return null;\n  return {...j,_leave:leave,_dep:dep,_arr:arr};\n}\nfunction dateAndTime(date) {\n  const p = berlinParts(date);\n  return {\n    date:`${p.year}-${p.month}-${p.day}`,\n    time:`${p.hour}:${p.minute}`\n  };\n}\n\nfunction addMinutes(date,minutes) {\n  return new Date(date.getTime()+minutes*60000);\n}\n\nfunction delayText(value) {\n  if (value === null || value === undefined) return \"Keine Echtzeitprognose\";\n  if (value > 0) return `+${value} Min. Verspätung`;\n  if (value < 0) return `${value} Min.`;\n  return \"Pünktlich\";\n}\n\nfunction getLine(item) {\n  const raw = item.ProductAtStop?.name ||\n    item.ProductAtStop?.product?.name ||\n    item.product?.name ||\n    item.line?.name || \"\";\n  return String(raw).toUpperCase().replace(/\\s/g,\"\");\n}\n\nfunction germanDate(value){return /^\\d{4}-\\d{2}-\\d{2}$/.test(value||\"\")?value.split(\"-\").reverse().join(\".\"):\"–\";}\nfunction selectCandidates(departures,target,now,driveMinutes,buffer=HOCHHEIM_BUFFER_MINUTES){\n const eligible=[];let missing=0;\n for(const item of departures){\n  if(!LINES.has(getLine(item))||item.cancelled===true||item.cancelled===\"true\")continue;\n  const plan=berlinStamp(item.date,String(item.time||\"\").slice(0,5));\n  const actual=item.rtTime?berlinStamp(item.rtDate,String(item.rtTime).slice(0,5)):plan;\n  if(!Number.isFinite(plan)||!Number.isFinite(actual)){missing++;continue;}\n  if(actual<=now||actual>target)continue;\n  if(Number.isFinite(driveMinutes)&&Math.min(plan,actual)-(driveMinutes+normalizeBuffer(buffer))*60000<now)continue;\n  if(typeof item.journeyToken!==\"string\"||!item.journeyToken){missing++;continue;}\n  eligible.push({item,actual});\n }\n eligible.sort((a,b)=>b.actual-a.actual);\n return {candidates:eligible.slice(0,MAX_DETAIL_REQUESTS).map(x=>x.item),missing,truncated:Math.max(0,eligible.length-MAX_DETAIL_REQUESTS)};\n}\nasync function getJson(path,params,deadline=Date.now()+TOTAL_TIMEOUT_MS) {\n  const url = new URL(API_BASE+path);\n  Object.entries(params).forEach(([k,v]) =>\n    url.searchParams.set(k,String(v))\n  );\n  const remaining=Math.min(15000,deadline-Date.now());\n  if(remaining<=0)throw new Error(\"Gesamtzeitlimit erreicht\");\n  const controller=new AbortController();\n  const timer=setTimeout(()=>controller.abort(),remaining);\n  try{\n   const response=await fetch(url.toString(),{signal:controller.signal,cache:\"no-store\",credentials:\"same-origin\"});\n   const data=await response.json();\n   if(!response.ok)throw new Error(data.code===\"INVALID_FORECAST_RESPONSE\"?\"Ungültige Verkehrsprognose: \"+(data.reason||\"Zeitvalidierung\"):data.code===\"UPSTREAM_TIMEOUT\"?\"Zeitlimit beim Datenanbieter\":data.code===\"INVALID_JOURNEY_TOKEN\"?\"Fahrtreferenz ungültig oder abgelaufen\":\"HTTP \"+response.status);\n   if(data.version!==BACKEND_VERSION)throw new Error(\"Backend-Version nicht kompatibel\");\n   return data;\n  }catch(error){\n   if(controller.signal.aborted)throw new Error(\"Zeitlimit der Abfrage erreicht\");\n   if(error.name===\"AbortError\"||error instanceof TypeError)throw new Error(\"Netzwerkabfrage unterbrochen\");\n   throw error;\n  }finally{clearTimeout(timer);}\n}\n\nfunction classifyDetail(result){\n  if(result?.status===\"success\" && result.journey?.routeValidation?.hochheimFound===true && result.journey.routeValidation.frankfurtFoundAfterHochheim===true) return result.journey;\n  if(result?.status===\"Fahrtverlauf erhalten, Zielhalt nicht eindeutig gefunden\" && result.hochheimFound===true && result.frankfurtFound===false && Number.isInteger(result.stopsFound) && result.stopsFound>0) return {_excluded:\"NO_FRANKFURT_STOP\"};\n  throw new Error(\"Fahrtdetails nicht bestätigt\");\n}\nfunction searchStats(journeys,selection,valid,unique){\n  const failed=journeys.filter(j=>j?._error).length;\n  const excluded=journeys.filter(j=>j?._excluded).length;\n  const assessed=journeys.length-failed-excluded;\n  return {checked:journeys.length,failed,excluded,assessed,unsuitable:assessed-valid.length,duplicates:valid.length-unique.length,confirmed:unique.length,missing:selection.missing,truncated:selection.truncated,incomplete:failed+selection.missing+selection.truncated>0};\n}\nasync function mapWithLimit(items,limit,mapper) {\n  const results = new Array(items.length);\n  let next = 0;\n  async function worker() {\n    while (true) {\n      const index = next++;\n      if (index >= items.length) return;\n      try {\n        results[index] = await mapper(items[index]);\n      } catch(error) {\n        results[index] = {_error:error.message};\n      }\n    }\n  }\n  await Promise.all(\n    Array.from({length:Math.min(limit,items.length)},worker)\n  );\n  return results;\n}\n\nfunction forecastArrival(j,buffer){\n return Math.min(j._dep,berlinStamp(j.departure.scheduledDate,j.departure.scheduled))-normalizeBuffer(buffer)*60000;\n}\nfunction applyForecast(j,data,arrival,now){\n const route=data?.route;\n const leave=Date.parse(route?.departureTime);\n const end=Date.parse(route?.arrivalTime);\n if(![\"0.7.6\",\"0.7.7\"].includes(data?.backendRelease)||data.routingMode!==\"arriveAt\"||Date.parse(data.requestedArrival)!==arrival||\n !Number.isFinite(leave)||!Number.isFinite(end)||end<=leave||Math.abs(end-arrival)>60000||\n !Number.isFinite(route.travelTimeSeconds)||route.travelTimeSeconds<=0||Math.abs(end-leave-route.travelTimeSeconds*1000)>60000)throw new Error(\"Ungültige Verkehrsprognose\");\n const safeLeave=Math.floor(Math.min(leave,arrival-route.travelTimeSeconds*1000,arrival-(end-leave))/60000)*60000;\n return {...j,_leave:safeLeave,_route:route,_forecast:true,_reachable:safeLeave>=now};\n}\nfunction forecastChoice(items,incomplete,now){\n return incomplete?-1:items.findIndex(j=>j._forecast&&!j._forecastFailed&&selectableJourney(j,now));\n}\nasync function forecastRequest(load,deadline,now=Date.now){\n try{return await load();}catch(e){\n  if(!/^(Zeitlimit beim Datenanbieter|Zeitlimit der Abfrage erreicht|Netzwerkabfrage unterbrochen|HTTP (429|502|503|504))$/.test(e.message)||deadline-now()<1500)throw e;\n  return load();\n }\n}\nfunction selectableJourney(j,now){\n  return Number.isFinite(j?._leave) && j._leave>=now;\n}\nfunction countdownState(leave,now,checked){\n if(leave<=now)return {state:\"expired\",label:\"Abfahrtszeit überschritten – bitte erneut prüfen.\"};\n if(dateAndTime(new Date(leave)).date!==dateAndTime(new Date(now)).date)return {state:\"future\",label:\"Countdown am Reisetag verfügbar.\"};\n const minutes=Math.floor((leave-now)/60000);\n const state=leave-now<=300000?\"urgent\":leave-now<=900000?\"soon\":\"normal\";\n return {state,label:(minutes===0?\"Jetzt losfahren\": \"Noch \"+minutes+\" Min. bis zur Abfahrt\")+(now-checked>300000?\" · Prognose älter als 5 Min., bitte aktualisieren.\":\"\")};\n}\nfunction startCountdown(leave,checked){\n stopCountdown();\n const tick=()=>{const el=document.getElementById(\"cockpit-countdown\");if(!el){stopCountdown();return;}const c=countdownState(leave,Date.now(),checked);el.dataset.state=c.state;el.textContent=c.label;if(c.state===\"expired\"){const t=document.getElementById(\"cockpit-time\");if(t)t.textContent=\"Erneut prüfen\";stopCountdown();}};\n tick();if(leave>Date.now())countdownTimer=setInterval(tick,1000);\n}\nfunction renderDeparture(best,route,driveMinutes,now=Date.now(),buffer=HOCHHEIM_BUFFER_MINUTES,target=best._arr,checked=now){\n  if(!selectableJourney(best,now))return '<div class=\"warn\">Abfahrt nicht mehr erreichbar. Bitte Verbindungen erneut prüfen.</div>';\n  const trainDeparture=best.departure?.actual || best.departure?.scheduled;\n        const leaveHome = new Date(best._leave);\n        const trafficDelay = route.trafficDelaySeconds == null ? \"nicht verfügbar\" : Math.round(Number(route.trafficDelaySeconds)/60)+\" Minuten\";\n\n        const trafficNote = best._forecast ? \"Zeitabhängige TomTom-Prognose; keine Garantie für die tatsächliche Verkehrslage.\" : route.liveTrafficTravelTimeSeconds == null\n          ? \"TomTom lieferte keine separate Live-Verkehrszeit; verwendet wird die berechnete Routenfahrzeit.\"\n          : \"TomTom-Verkehrsdaten wurden bei der Routenberechnung berücksichtigt.\";\n\n        return `\n          <section class=\"cockpit\">\n            <div>🚗 Spätestens zu Hause losfahren</div>\n            <div class=\"time\" id=\"cockpit-time\">\n              ${esc(dateAndTime(leaveHome).time)} Uhr\n            </div>\n            <div>${esc(germanDate(dateAndTime(leaveHome).date))}</div><div id=\"cockpit-countdown\" class=\"cockpit-countdown\"></div>\n            <div class=\"detail\">\n              Für ${esc(best.displayNumber || best.line)} ab Hochheim um\n              ${esc(trainDeparture)} Uhr.<br>\n              Autofahrt: ca. ${driveMinutes} Minuten · Gesamtpuffer in Hochheim:\n              ${normalizeBuffer(buffer)} Minuten.<br>\n              Strecke: ${(Number(route.distanceMeters || 0)/1000).toFixed(1).replace(\".\",\",\")} km\n              · TomTom-Verkehrsverzögerung: ${esc(trafficDelay)}.<br>\n              ${esc(trafficNote)}\n            </div>\n          </section><section class=\"card\"><h2>Dein Reiseablauf</h2><ol class=\"timeline\">${[[best._leave,\"Mommenheim\",\"Abfahrt zu Hause\"],[forecastArrival(best,buffer),\"Bahnhof Hochheim\",\"Späteste geplante Ankunft am Bahnhof\"]].map(([ms,name,note])=>`<li><strong>${esc(dateAndTime(new Date(ms)).time)}</strong><div>${esc(name)}<small>${esc(note)}${dateAndTime(new Date(ms)).date!==dateAndTime(leaveHome).date?\" · \"+esc(germanDate(dateAndTime(new Date(ms)).date)):\"\"}</small></div></li>`).join(\"\")}</ol><section class=\"rail-highlight\" aria-label=\"Ausgewählte Zugverbindung\"><div class=\"line\">🚆 ${esc(best.displayNumber||best.line||\"Zug\")}</div><div class=\"detail\">${Math.round((best._arr-best._dep)/60000)} Min. Zugfahrt</div><div class=\"times\">${[[best._dep,\"Hochheim\",best.departure],[best._arr,\"Frankfurt Hbf\",best.arrival]].map(([ms,name,event])=>`<div><div class=\"time\">${esc(dateAndTime(new Date(ms)).time)}</div><strong>${esc(name)}</strong><div class=\"platform\">Gleis ${esc(event?.platform||\"–\")}${event?.platformChanged?\" · ⚠ Gleisänderung\":\"\"}</div><div class=\"detail\">${event?.realtimeAvailable?\"Prognose\":\"Fahrplan\"} · ${esc(delayText(event?.delayMinutes))}${dateAndTime(new Date(ms)).date!==dateAndTime(leaveHome).date?\" · \"+esc(germanDate(dateAndTime(new Date(ms)).date)):\"\"}</div></div>`).join(\"\")}</div></section><div class=\"cockpit-metrics\"><div><span>Gesamtreisezeit</span><strong aria-label=\"Gesamtreisezeit: ${Math.ceil((best._arr-best._leave)/60000)} Min.\">${Math.ceil((best._arr-best._leave)/60000)} Min.</strong></div><div><span>Ankunftsreserve</span><strong aria-label=\"Ankunftsreserve: ${Math.floor((target-best._arr)/60000)} Min.\">${Math.floor((target-best._arr)/60000)} Min.</strong></div></div><p class=\"small\">Datenstand: ${esc(dateAndTime(new Date(checked)).time)} Uhr · ${esc(germanDate(dateAndTime(new Date(checked)).date))}</p></section>`;\n\n}\nfunction renderJourney(journey,isBest,index=null,selected=isBest) {\n  const dep = journey.departure || {};\n  const arr = journey.arrival || {};\n  const disruptions = journey.disruptions || [];\n\n  const disruptionHtml = disruptions.map(d =>\n    `<div class=\"warn\">\n      <strong>${esc(d.headline || d.category || \"Hinweis\")}</strong><br>\n      ${esc((d.description || d.details) === d.headline ? \"\" : (d.description || d.details || \"\"))}\n    </div>`\n  ).join(\"\");\n\n  return `\n    <article class=\"card ${selected ? \"best\" : \"\"}\">\n      ${isBest ? '<span class=\"tag\">Späteste passende Verbindung</span>' : \"\"}\n      <div class=\"line\">\n        ${esc(journey.displayNumber || journey.line || \"Zug\")}\n        <span class=\"operator\">· ${esc(journey.operator || \"\")}</span>\n      </div>\n      <div class=\"times\">\n        <div>\n          <div class=\"station\">Hochheim</div>\n          <div class=\"time\">${esc(dep.actual || dep.scheduled || \"–\")}</div><div class=\"detail\">${esc(germanDate(dep.actualDate))} · ${dep.realtimeAvailable ? \"Prognose\" : \"Fahrplan\"}</div>\n          <div class=\"platform\">Gleis ${esc(dep.platform || \"–\")}${dep.platformChanged ? \" · ⚠ Gleisänderung\" : \"\"}</div>\n        </div>\n        <div>\n          <div class=\"station\">Frankfurt Hbf</div>\n          <div class=\"time\">${esc(arr.actual || arr.scheduled || \"–\")}</div><div class=\"detail\">${esc(germanDate(arr.actualDate))} · ${arr.realtimeAvailable ? \"Prognose\" : \"Fahrplan\"}</div>\n          <div class=\"platform\">Gleis ${esc(arr.platform || \"–\")}${arr.platformChanged ? \" · ⚠ Gleisänderung\" : \"\"}</div>\n        </div>\n      </div>\n      <div class=\"detail\">\n        Fahrzeit ${esc(journey.durationMinutes ?? \"–\")} Min.\n        · Abfahrt: ${esc(delayText(dep.delayMinutes))}\n        · Ankunft: ${esc(delayText(arr.delayMinutes))}\n      </div>\n      ${journey.routeValidation?.frankfurtFoundAfterHochheim\n        ? '<div class=\"detail good\">✓ Fahrtverlauf über Hochheim nach Frankfurt bestätigt</div>'\n        : \"\"}\n      ${disruptionHtml}\n      ${journey._forecast&&Number.isFinite(journey._leave)?`<div class=\"detail\">Zu Hause los: ${esc(dateAndTime(new Date(journey._leave)).time)} Uhr</div>`:\"\"}\n      ${journey._forecastFailed?`<div class=\"warn\">Verkehrsprognose fehlgeschlagen: ${esc(journey._forecastReason||\"Unbekannter Fehler\")}</div>`:\"\"}\n      ${index===null?\"\":`<button type=\"button\" class=\"journey-select\" data-journey-index=\"${index}\" aria-pressed=\"${selected}\">${selected?\"Ausgewählt\":\"Verbindung auswählen\"}</button>`}\n    </article>`;\n}\n\nlet activeMap=null;\nlet mapGeneration=0;\nlet leafletPromise=null;\nfunction routeCoordinates(points) {\n  if(!Array.isArray(points)||points.length<2||points.length>100000)return null;\n  if(!points.every(p=>p && Number.isFinite(p.lat)&&Number.isFinite(p.lon)&&Math.abs(p.lat)<=90&&Math.abs(p.lon)<=180))return null;\n  return points.map(p=>[p.lat,p.lon]);\n}\nfunction trafficSegments(sections,count){\n  if(!Array.isArray(sections))return [];\n  return sections.filter(s=>s && s.sectionType===\"TRAFFIC\" && Number.isInteger(s.startPointIndex) && Number.isInteger(s.endPointIndex) && s.startPointIndex>=0 && s.endPointIndex<count && s.endPointIndex>s.startPointIndex && [0,1,2,3,4].includes(s.magnitudeOfDelay)).map(s=>({start:s.startPointIndex,end:s.endPointIndex,severity:s.magnitudeOfDelay}));\n}\nfunction trafficDelayLabel(seconds){\n  if(!Number.isFinite(seconds)||seconds<0)return \"Verzögerungsdauer unbekannt\";\n  return seconds===0?\"0 Min. Verzögerung\":seconds<60?\"Unter 1 Min. Verzögerung\":Math.ceil(seconds/60)+\" Min. Verzögerung (aufgerundet)\";\n}\nfunction clearRouteMap(){\n  mapGeneration++;\n  if(activeMap){activeMap.remove();activeMap=null;}\n}\nfunction loadLeaflet(){\n  if(!leafletPromise)leafletPromise=new Promise((resolve,reject)=>{\n    const css=document.createElement(\"link\");\n    css.rel=\"stylesheet\";css.href=\"https://unpkg.com/leaflet@1.9.4/dist/leaflet.css\";\n    css.integrity=\"sha256-p4NxAoJBhIIN+hmNHrzRCf9tD/miZyoHS5obTRR9BMY=\";\n    css.crossOrigin=\"anonymous\";\n    const script=document.createElement(\"script\");\n    script.src=\"https://unpkg.com/leaflet@1.9.4/dist/leaflet.js\";\n    script.integrity=\"sha256-20nQCchB9co0qIjJZRGuk2/Z9VM+kNiyxNV1lvTlZBo=\";\n    script.crossOrigin=\"anonymous\";\n    let cssReady=false,jsReady=false;\n    const fail=()=>{clearTimeout(timer);css.remove();script.remove();reject(new Error(\"Kartenbibliothek oder Stylesheet nicht verfügbar\"));};\n    const ready=()=>{if(cssReady&&jsReady){clearTimeout(timer);window.L?resolve(window.L):fail();}};\n    const timer=setTimeout(fail,10000);\n    css.onload=()=>{cssReady=true;ready();};\n    script.onload=()=>{jsReady=true;ready();};\n    css.onerror=script.onerror=fail;\n    document.head.append(css,script);\n  });\n  return leafletPromise;\n}\nfunction routeDriveMinutes(route){return Math.ceil(route.travelTimeSeconds/60);}\nfunction attachRouteMap(route,returning=false){\n  const panel=document.getElementById(\"route-map-panel\");\n  if(!panel)return;\n  const coords=routeCoordinates(route.points);\n  const note=document.getElementById(\"route-map-note\");\n  const generation=mapGeneration;\n  const summary=document.getElementById(\"route-map-summary\");\n  const parts=[];\n  if(Number.isFinite(route.distanceMeters)&&route.distanceMeters>=0)parts.push((route.distanceMeters/1000).toLocaleString(\"de-DE\",{maximumFractionDigits:1})+\" km\");\n  if(Number.isFinite(route.travelTimeSeconds)&&route.travelTimeSeconds>=0)parts.push(routeDriveMinutes(route)+\" Min.\");\n  summary.textContent=parts.join(\" · \");\n  const reset=document.getElementById(\"route-map-reset\");\n  reset.disabled=true;reset.onclick=null;note.textContent=\"Routendaten: TomTom. Beim Öffnen werden externe Kartendienste geladen.\";document.getElementById(\"route-map-traffic\").textContent=\"\";\n  if(!coords){note.textContent=\"Keine gültige Routengeometrie verfügbar.\";return;}\n  panel.ontoggle=async()=>{\n    if(!panel.open)return;\n    if(activeMap){activeMap.invalidateSize();return;}\n    try{\n      const L=await loadLeaflet();\n      if(generation!==mapGeneration||!panel.open||activeMap)return;\n      activeMap=L.map(\"route-map\",{scrollWheelZoom:false});\n      const tiles=L.tileLayer(\"https://tile.openstreetmap.org/{z}/{x}/{y}.png\",{maxZoom:19,attribution:'&copy; <a href=\"https://www.openstreetmap.org/copyright\">OpenStreetMap</a> contributors'});\n      tiles.on(\"tileerror\",()=>{if(generation!==mapGeneration)return;note.textContent=\"Basiskarte teilweise nicht verfügbar. Routendaten: TomTom.\";});\n      tiles.addTo(activeMap);\n      const line=L.polyline(coords,{color:\"#1769aa\",weight:5}).addTo(activeMap);\n      const sections=route.trafficSections;\n      const segments=trafficSegments(sections,coords.length);\n      for(const s of segments){\n        const source=sections.find(x=>x && x.sectionType===\"TRAFFIC\" && x.startPointIndex===s.start && x.endPointIndex===s.end && x.magnitudeOfDelay===s.severity);\n        L.polyline(coords.slice(s.start,s.end+1),{color:(s.severity===4||s.severity===0)?\"#8055a0\":s.severity===3?\"#b91c1c\":\"#d97706\",weight:6}).addTo(activeMap).bindTooltip(trafficDelayLabel(source?.delayInSeconds),{sticky:true});\n      }\n      document.getElementById(\"route-map-traffic\").textContent=(segments.length?\"Blau: Route · Orange: Verzögerung · Rot: schwere Verzögerung · Violett: unbekannter Schweregrad oder unbestimmte Verzögerung\":\"Blau: Route. Keine darstellbaren Verkehrsstörungen; keine Aussage über freie Fahrt.\");\n      L.circleMarker(coords[0],{radius:8,color:\"#1769aa\",fillOpacity:1}).addTo(activeMap).bindTooltip(returning?\"Hochheim\":\"Start\",{permanent:true,direction:\"top\"});\n      L.circleMarker(coords[coords.length-1],{radius:8,color:\"#23834a\",fillOpacity:1}).addTo(activeMap).bindTooltip(returning?\"Mommenheim\":\"Hochheim\",{permanent:true,direction:\"top\"});\n      const fit=()=>activeMap?.fitBounds(line.getBounds(),{padding:[24,24],maxZoom:16});\n      fit(); reset.disabled=false; reset.onclick=fit;\n    }catch(error){if(generation===mapGeneration){if(activeMap){activeMap.remove();activeMap=null;}note.textContent=\"Karte nicht verfügbar. Die bereits berechneten Verbindungsergebnisse bleiben unverändert.\";}}\n  };\n  if(panel.open)panel.ontoggle();\n}\nasync function checkConnection() {\n  if(checkButton.disabled)return;\n  stopCountdown();\n  clearRouteMap();\n  const buffer=normalizeBuffer(bufferInput.value);\n  const requestedArrival = arrivalInput.value;\n\n  if (!requestedArrival) {\n    statusBox.innerHTML =\n      '<div class=\"bad\">Bitte zuerst eine Ankunftszeit auswählen.</div>';\n    return;\n  }\n\n  checkButton.disabled = true;\n  bufferInput.disabled = true;\n  arrivalInput.disabled = true;\n  statusBox.innerHTML =\n    '<p>⏳ RMV-Abfahrten und TomTom-Fahrzeit werden geprüft …</p>';\n\n  try {\n    const deadline=Date.now()+TOTAL_TIMEOUT_MS;\n    const target = targetDateFor(requestedArrival);\n    const searchStart = addMinutes(target,-SEARCH_WINDOW_MINUTES);\n    const start = dateAndTime(searchStart);\n\n    const [board,routeData] = await Promise.all([\n      getJson(\"/rmv-departures\",{\n        date:start.date,\n        time:start.time,\n        duration:SEARCH_WINDOW_MINUTES\n      },deadline),\n      getJson(\"/tomtom-route\",{},deadline).catch(()=>null)\n    ]);\n\n    const route = routeData?.route || {};\n    const driveSeconds = Number(route.travelTimeSeconds);\n\n    const driveMinutes = Number.isFinite(driveSeconds) && driveSeconds > 0 ? Math.ceil(driveSeconds / 60) : null;\n    if(!Array.isArray(board.result?.Departure))throw new Error(\"Ungültige RMV-Abfahrtsdaten\");\n    const selection=selectCandidates(board.result.Departure,target.getTime(),Date.now(),null,buffer);\n    const candidates=selection.candidates;\n\n    statusBox.innerHTML =\n      `<p>⏳ ${candidates.length} mögliche Zugfahrten werden geprüft …</p>`;\n\n    const journeys = await mapWithLimit(candidates,4,async item => {\n      const line = getLine(item);\n      const time = String(item.time).slice(0,5);\n      const journeyDate = item.date || start.date;\n\n      const result = await getJson(\"/rmv-journey\",{\n        date:journeyDate,\n        time,\n        line,\n        journeyToken:item.journeyToken\n      },deadline);\n\n      return classifyDetail(result);\n    });\n\n    const failed=journeys.filter(j=>j && j._error).length;\n    let incomplete=failed+selection.missing+selection.truncated>0;\n    const valid = journeys.filter(j=>j && !j._error && !j._excluded)\n      .map(j=>assessJourney(j,target.getTime(),Date.now(),null,buffer))\n      .filter(Boolean).sort((a,b)=>b._dep-a._dep);\n\n    const unique = [];\n    const seen = new Set();\n\n    for (const j of valid) {\n      const key =\n        `${j.line}|${j.departure?.scheduledDate}|${j.departure?.scheduled}|${j.arrival?.scheduledDate}|${j.arrival?.scheduled}`;\n      if (!seen.has(key)) {\n        seen.add(key);\n        unique.push(j);\n      }\n    }\n\n    const stats=searchStats(journeys,selection,valid,unique);\n    const forecastCache=new Map();\n    const planned=await mapWithLimit(unique.slice(0,FORECAST_LIMIT),2,async j=>{\n      const arrival=forecastArrival(j,buffer);\n      if(arrival<=Date.now())return {...j,_reachable:false};\n      try{\n        if(!forecastCache.has(arrival))forecastCache.set(arrival,forecastRequest(()=>getJson(\"/tomtom-route\",{forecastContract:\"0.7.7\",arriveAt:new Date(arrival).toISOString().replace(\".000Z\",\"Z\")},deadline),deadline));\n        return applyForecast(j,await forecastCache.get(arrival),arrival,Date.now());\n      }catch(e){return {...j,_forecastFailed:true,_forecastReason:e.message,_leave:null};}\n    });\n    const forecastFailed=planned.some(j=>j._forecastFailed||j._error);\n    const confirmedCount=unique.length;\n    const untested=Math.max(0,confirmedCount-FORECAST_LIMIT);\n    const displayed=planned.filter(j=>!j._error&&j._reachable!==false);\n    const recommendationAllowed=!incomplete;\n    unique.splice(0,unique.length,...displayed);\n    const bestIndex=forecastChoice(unique,incomplete,Date.now());\n    const checked=Date.now();\n    let html = `\n      <h2>Dein Pendel-Ergebnis</h2>\n      <div class=\"result-meta\">\n        Reisetag: ${esc(target.toLocaleDateString(\"de-DE\",{\n          timeZone:\"Europe/Berlin\",weekday:\"long\",day:\"2-digit\",month:\"2-digit\",year:\"numeric\"\n        }))}<br>\n        Wunsch-Ankunft: ${esc(requestedArrival)} Uhr<br>\n        Geprüft: S1, RE4 und RE14 · ${buffer} Minuten Gesamtpuffer in Hochheim\n      </div>`;\n\n    html += `<div class=\"result-meta\">Suchstatistik: ${stats.checked} Detailprüfungen · ${stats.excluded} ohne Frankfurt-Halt · ${stats.unsuitable} sonstige fachliche Ausschlüsse · ${stats.duplicates} Duplikate · ${stats.confirmed} bestätigt · ${stats.failed} technische Fehler · ${stats.missing} fehlende Fahrtdaten · ${stats.truncated} nicht geprüft.</div>`;\n    if(forecastFailed) html += '<div class=\"warn\">Verkehrsprognose teilweise fehlgeschlagen. Empfehlungen nur für erfolgreich prognostizierte Verbindungen; späteste erreichbare Verbindung möglicherweise nicht ermittelt.</div>';\n    if(untested) html += `<p class=\"small\">${untested} frühere Verbindungen ohne individuelle Prognose.</p>`;\n    if(incomplete) html += `<div class=\"warn\">Verbindungsprüfung unvollständig: ${failed} fehlgeschlagene Detailabfragen, ${selection.missing} fehlende Fahrtdaten, ${selection.truncated} nicht geprüfte Kandidaten. Keine Abfahrtsempfehlung.</div>`;\n    if (!unique.length) {\n      html += `\n        <div class=\"warn\">\n          ${incomplete ? \"Keine Verbindung konnte abschließend bestätigt werden. Bitte erneut prüfen.\" : \"Keine erreichbare Verbindung unter den geprüften Kandidaten gefunden. Weitere Kandidaten können ungeprüft sein.\"}\n        </div>`;\n    } else {\n      html += `\n        <div class=\"result-count\">\n          ${confirmedCount} bestätigte Zugverbindungen; ${unique.length} nach individueller Prognoseprüfung angezeigt.\n        </div>`;\n\n      let journeyHtml=\"\";\n      unique.slice(0,5).forEach((j,i) => {\n        journeyHtml += renderJourney(j,i===bestIndex && !forecastFailed,recommendationAllowed && j._forecast && selectableJourney(j,Date.now())?i:null,i===bestIndex);\n      });\n\n      const best = unique[bestIndex];\n      const trainDeparture = best?.departure?.actual || best?.departure?.scheduled;\n\n      if (trainDeparture && best._forecast && recommendationAllowed) {\n        html = `<div id=\"departure-recommendation\" aria-live=\"polite\">${renderDeparture(best,best._route,Math.ceil(best._route.travelTimeSeconds/60),Date.now(),buffer,target.getTime(),checked)}</div>` + html;\n        html += `<details class=\"card map-panel\" id=\"route-map-panel\"><summary>Autoroute auf der Karte anzeigen</summary><p class=\"small\" id=\"route-map-note\">Routendaten: TomTom. Beim Öffnen werden externe Kartendienste geladen.</p><p id=\"route-map-summary\"></p><div id=\"route-map\" aria-label=\"Autoroute nach Hochheim\"></div><p class=\"small\" id=\"route-map-traffic\"></p><button type=\"button\" id=\"route-map-reset\" disabled>Kartenausschnitt zurücksetzen</button></details>`;\n      }\n      html += `<details class=\"alternatives card\"${bestIndex<0?\" open\":\"\"}><summary>Zugverbindungen und Alternativen (${unique.length})</summary>${journeyHtml}</details>`;\n    }\n\n    if (driveMinutes===null && !unique.some(j=>j._forecast)) html += '<div class=\"warn\">Keine gültige Autofahrzeit. Zugliste ohne bestätigte Erreichbarkeit; keine Abfahrtsempfehlung.</div>';\n    html += `\n      <p class=\"small section\">\n        Version ${APP_VERSION} · Datenquelle: RMV · Abruf:\n        ${esc(new Date().toLocaleTimeString(\"de-DE\"))}<br>\n        Aktuelle TomTom-Referenzfahrzeit: ${driveMinutes===null ? \"nicht verfügbar\" : driveMinutes+\" Minuten\"}.\n        Die Verkehrslage kann sich bis zur Abfahrt ändern.\n      </p>`;\n\n    statusBox.innerHTML = html;\n    const recommendation=document.getElementById(\"departure-recommendation\");\n    if(recommendation){\n      startCountdown(unique[bestIndex]._leave,checked);\n      const buttons=Array.from(statusBox.querySelectorAll(\".journey-select\"));\n      buttons.forEach(button=>button.addEventListener(\"click\",()=>{\n        const index=Number(button.dataset.journeyIndex);\n        const chosen=unique.slice(0,5)[index];\n        if(!chosen||!chosen._forecast)return;\n        if(!selectableJourney(chosen,Date.now())){button.textContent=\"Abfahrtszeit überschritten – erneut prüfen\";button.disabled=true;return;}\n        buttons.forEach(b=>{const active=b===button;b.setAttribute(\"aria-pressed\",String(active));b.textContent=active?\"Ausgewählt\":\"Verbindung auswählen\";b.closest(\"article\").classList.toggle(\"best\",active);});\n        recommendation.innerHTML=renderDeparture(chosen,chosen._route,Math.ceil(chosen._route.travelTimeSeconds/60),Date.now(),buffer,target.getTime(),checked);\n        startCountdown(chosen._leave,checked);\n        clearRouteMap();\n        attachRouteMap(chosen._route);\n      }));\n    }\n    try { if(unique[bestIndex]?._route)attachRouteMap(unique[bestIndex]._route); } catch (_) { /* Karte ist optional. */ }\n\n  } catch(error) {\n    statusBox.innerHTML = `\n      <div class=\"bad\">\n        ❌ Die Verbindungen konnten nicht geladen werden.<br>\n        ${esc(error.message)}\n      </div>`;\n  } finally {\n    checkButton.disabled = false;\n    bufferInput.disabled = false;\n    arrivalInput.disabled = false;\n  }\n}\n\n\nconst byId=id=>document.getElementById(id);\nconst returnControls=[\"returnMode\",\"returnTime\",\"accessBuffer\",\"returnBuffer\"].map(byId);\nfunction bounded(value,min,max,fallback){const n=Number(value);return value!==\"\"&&Number.isInteger(n)&&n>=min&&n<=max?n:fallback;}\nfor(const el of returnControls){try{const v=localStorage.getItem(\"return.\"+el.id);if(v!==null)el.value=v;}catch(_){}}\nfunction returnModeChanged(){byId(\"returnPlan\").hidden=byId(\"returnMode\").value!==\"plan\";byId(\"returnCheck\").textContent=byId(\"returnPlan\").hidden?\"Jetzt nach Hause\":\"Rückfahrt prüfen\";}\nreturnModeChanged();\nfor(const el of returnControls)el.addEventListener(\"change\",()=>{try{localStorage.setItem(\"return.\"+el.id,el.value);}catch(_){}returnModeChanged();stopCountdown();clearRouteMap();statusBox.textContent=\"Einstellungen geändert. Bitte erneut prüfen.\";});\nfunction switchDirection(back){\n if(checkButton.disabled||byId(\"returnCheck\").disabled)return;\n stopCountdown();clearRouteMap();byId(\"outboundSettings\").hidden=back;byId(\"returnSettings\").hidden=!back;\n byId(\"outboundTab\").setAttribute(\"aria-pressed\",String(!back));byId(\"returnTab\").setAttribute(\"aria-pressed\",String(back));statusBox.textContent=\"Bereit für deinen Pendel-Check.\";\n}\nbyId(\"outboundTab\").onclick=()=>switchDirection(false);byId(\"returnTab\").onclick=()=>switchDirection(true);\nfunction assessReturn(j,earliest,now){\n if(!j?.routeValidation?.hochheimFoundAfterFrankfurt||j.explicitlyUnavailable||j.boardingAllowed===false||j.alightingAllowed===false||Object.entries(j.cancellation||{}).some(([k,v])=>k!==\"partCancelled\"&&v===true))return null;\n const dep=berlinStamp(j.departure.actualDate,j.departure.actual),plan=berlinStamp(j.departure.scheduledDate,j.departure.scheduled),arr=berlinStamp(j.arrival.actualDate,j.arrival.actual);\n if(![dep,plan,arr].every(Number.isFinite)||Math.min(dep,plan)<earliest||Math.min(dep,plan)<=now||arr<=dep)return null;\n return {...j,_dep:dep,_arr:arr,_cutoff:Math.min(dep,plan)};\n}\nfunction applyReturnForecast(j,data,start){\n const route=data?.route,dep=Date.parse(route?.departureTime),arr=Date.parse(route?.arrivalTime),duration=route?.travelTimeSeconds;\n if(data?.backendRelease!==\"0.7.7\"||data.direction!==\"return\"||data.routingMode!==\"departAt\"||Date.parse(data.requestedDeparture)!==start||![dep,arr,duration].every(Number.isFinite)||duration<=0||arr<=dep||Math.abs(dep-start)>60000||Math.abs(arr-dep-duration*1000)>60000)throw Error(\"Ungültige Rückfahrtprognose\");\n return {...j,_carStart:start,_home:Math.ceil(Math.max(arr,start+duration*1000,start+arr-dep)/60000)*60000,_route:route};\n}\nfunction returnTime(ms){const p=dateAndTime(new Date(ms));return germanDate(p.date)+\" · \"+p.time+\" Uhr\";}\nfunction returnCountdownState(j,access,nowMode,checked,now){\n const cutoff=j._cutoff-access*60000,left=cutoff-now;\n if(left<=0)return {state:\"expired\",label:\"Nicht mehr sicher erreichbar – erneut prüfen\"};\n if(dateAndTime(new Date(j._dep)).date!==dateAndTime(new Date(now)).date)return {state:\"future\",label:\"Countdown am Reisetag verfügbar.\"};\n return {state:\"active\",label:(left<60000?\"Jetzt aufbrechen\":\"Aufbruch in \"+Math.floor(left/60000)+\" Min.\")+(now-checked>300000?\" · Daten älter als 5 Min., bitte aktualisieren.\":\"\")};\n}\nfunction returnSelection(j){return {html:renderReturn(j),route:j._route};}\nfunction renderReturn(j,access,nowMode,checked){\n return '<section class=\"cockpit\"><div>Voraussichtlich zu Hause</div><div class=\"time\" id=\"returnHome\">'+esc(dateAndTime(new Date(j._home)).time)+' Uhr</div><div>'+esc(germanDate(dateAndTime(new Date(j._home)).date))+'</div><div id=\"returnCountdown\"></div></section><section class=\"card\"><h2>Dein Heimweg</h2><section class=\"rail-highlight\"><div class=\"line\">🚆 '+esc(j.line)+'</div><div class=\"times\"><div>'+esc(returnTime(j._dep))+'<br>Frankfurt Hbf · Gleis '+esc(j.departure.platform||\"–\")+'</div><div>'+esc(returnTime(j._arr))+'<br>Hochheim · Gleis '+esc(j.arrival.platform||\"–\")+'</div></div><div>'+esc(delayText(j.departure.delayMinutes))+' · Ankunft: '+esc(delayText(j.arrival.delayMinutes))+'</div></section><p>🚗 Autoabfahrt: '+esc(returnTime(j._carStart))+'</p><p>🏠 Ankunft: '+esc(returnTime(j._home))+'</p><p>Autofahrt ca. '+routeDriveMinutes(j._route)+' Min. · Gesamt ab Zugabfahrt '+Math.ceil((j._home-j._dep)/60000)+' Min.</p></section>';\n}\nfunction returnWindows(earliest){\n const start=Math.floor(earliest/60000)*60000;\n return [\"3000010\",\"3007010\"].flatMap(station=>[0,30,60].map(offset=>({station,start:start+offset*60000,duration:30})));\n}\nasync function loadReturnBoard(w,deadline,load=getJson){\n try{\n const data=await load(\"/rmv-departures\",{...dateAndTime(new Date(w.start)),duration:w.duration,direction:\"return\",station:w.station,compact:true},deadline);\n if(data.backendRelease!==\"0.7.7\"||!Array.isArray(data.result?.Departure)||!Number.isInteger(data.rawCount)||data.rawCount<data.result.Departure.length||data.limitReached!==(data.rawCount>=100))throw Error(\"Ungültige kompakte Stationsantwort\");\n if(data.limitReached&&w.duration>10){\n const first=Math.floor(w.duration/2);\n const a=await loadReturnBoard({...w,duration:first},deadline,load);\n const b=await loadReturnBoard({...w,start:w.start+first*60000,duration:w.duration-first},deadline,load);\n return [...a,...b];\n }\n return [{...w,data}];\n }catch(e){return [{...w,_error:e.message}];}\n}\nfunction returnBoardStats(boards){\n return boards.map(b=>b.station+\" \"+dateAndTime(new Date(b.start)).time+\": \"+(b._error|| (b.data.rawCount+\" roh / \"+b.data.result.Departure.length+\" relevant\"+(b.data.limitReached?\" (Limit)\":\"\")))).join(\", \");\n}\nfunction selectReturnCandidates(boards,earliest){\n let incomplete=boards.some(b=>b._error||!Array.isArray(b.data?.result?.Departure)||b.data.limitReached===true||b.data.result.Departure.length>=100),candidates=[];\n const boardSeen=new Set();let duplicates=0;\n for(const b of boards){const rows=b.data?.result?.Departure;if(!Array.isArray(rows))continue;for(const item of rows){if(!LINES.has(getLine(item))||item.cancelled===true||item.cancelled===\"true\")continue;\n const station=String(item.stopExtId??\"\"),ref=item.JourneyDetailRef?.ref;\n const dep=berlinStamp(item.date,String(item.time||\"\").slice(0,5));if(!Number.isFinite(dep)||!item.journeyToken||!ref||![\"3000010\",\"3007010\"].includes(station)){incomplete=true;continue;}const actual=item.rtTime?berlinStamp(item.rtDate,String(item.rtTime).slice(0,5)):dep;if(!Number.isFinite(actual)){incomplete=true;continue;}if(Math.min(dep,actual)<earliest)continue;\n const key=JSON.stringify([ref,station,item.date,item.time,item.rtDate,item.rtTime]);if(boardSeen.has(key)){duplicates++;continue;}boardSeen.add(key);candidates.push({item,station,dep});}}\n candidates.sort((a,b)=>a.dep-b.dep);if(candidates.length>MAX_DETAIL_REQUESTS)incomplete=true;\n return {incomplete,candidates,duplicates};\n}\nasync function checkReturn(){\n const button=byId(\"returnCheck\");if(button.disabled)return;button.disabled=true;returnControls.forEach(e=>e.disabled=true);stopCountdown();clearRouteMap();\n const nowMode=byId(\"returnMode\").value===\"now\",access=bounded(byId(\"accessBuffer\").value,0,60,10),buffer=bounded(byId(\"returnBuffer\").value,5,30,5);\n byId(\"accessBuffer\").value=access;byId(\"returnBuffer\").value=buffer;\n statusBox.textContent=\"Rückfahrt wird geprüft …\";\n try{\n const now=Date.now(),earliest=nowMode?now+access*60000:targetDateFor(byId(\"returnTime\").value).getTime(),start=dateAndTime(new Date(earliest)),deadline=now+TOTAL_TIMEOUT_MS;\n const windows=returnWindows(earliest);\n const boards=(await mapWithLimit(windows,2,async w=>loadReturnBoard(w,deadline))).flat();\n let {incomplete,candidates,duplicates}=selectReturnCandidates(boards,earliest);\n const details=await mapWithLimit(candidates.slice(0,MAX_DETAIL_REQUESTS),4,async ({item,station})=>{\n const d=await getJson(\"/rmv-journey\",{date:item.date,time:item.time.slice(0,5),line:getLine(item),journeyToken:item.journeyToken,direction:\"return\",station},deadline);\n if(d.status===\"success\"&&d.journey?.routeValidation?.hochheimFoundAfterFrankfurt)return assessReturn(d.journey,earliest,Date.now());\n if(d.status===\"Fahrtverlauf erhalten, Zielhalt nicht eindeutig gefunden\"&&d.frankfurtFound===true&&d.hochheimFound===false&&Number.isInteger(d.stopsFound)&&d.stopsFound>0)return null;throw Error(\"Fahrtdetails nicht bestätigt\");\n });\n incomplete ||=details.some(d=>d?._error);\n const seen=new Set(),valid=details.filter(d=>d&&!d._error).sort((a,b)=>a._arr-b._arr).filter(j=>{const key=[j.line,j._dep,j._arr].join(\"|\");if(seen.has(key))return false;seen.add(key);return true;});\n const forecasts=await mapWithLimit(valid.slice(0,FORECAST_LIMIT),2,async j=>{const start=j._arr+buffer*60000;return applyReturnForecast(j,await forecastRequest(()=>getJson(\"/tomtom-route\",{direction:\"return\",departAt:new Date(start).toISOString().replace(\".000Z\",\"Z\")},deadline),deadline),start);});\n const checked=Date.now(),choices=forecasts.filter(j=>!j._error&&j._cutoff>checked+access*60000).sort((a,b)=>a._home-b._home);\n const partial=incomplete||forecasts.some(j=>j._error)||valid.length>FORECAST_LIMIT;\n if(!choices.length||incomplete){statusBox.textContent=\"Keine verlässliche Rückfahrtempfehlung. \"+(incomplete?\"Zugdaten unvollständig. \":\"\")+\"Abfragen: \"+returnBoardStats(boards)+\" · Kandidaten: \"+candidates.length+\" · Duplikate: \"+duplicates+\" · Detailfehler: \"+details.filter(d=>d?._error).length+\" · Prognosefehler: \"+forecasts.filter(j=>j._error).length+\". Bitte erneut prüfen.\";return;}\n statusBox.innerHTML='<div id=\"returnRecommendation\"></div>'+(partial?'<div class=\"warn\">Nur unter erfolgreich geprüften Verbindungen bewertet; weitere Verbindungen oder Prognosen fehlen.</div>':'')+'<details class=\"card\"><summary>Alternative Zugverbindungen</summary>'+choices.map((j,i)=>'<button type=\"button\" data-return-index=\"'+i+'\">'+esc(j.line+\" · \"+returnTime(j._dep)+\" → \"+returnTime(j._home))+'</button>').join(\"\")+'</details><details class=\"card map-panel\" id=\"route-map-panel\"><summary>Autoroute nach Hause</summary><p id=\"route-map-note\">Routendaten: TomTom</p><p id=\"route-map-summary\"></p><div id=\"route-map\"></div><p id=\"route-map-traffic\"></p><button id=\"route-map-reset\" disabled>Kartenausschnitt zurücksetzen</button></details><p class=\"small\">Version '+APP_VERSION+' · Abruf '+esc(returnTime(checked))+'</p><p class=\"small\">'+esc(returnBoardStats(boards)+' · Kandidaten: '+candidates.length+' · Duplikate: '+duplicates)+'</p>';\n function choose(j){if(!j||j._cutoff<=Date.now()+access*60000){statusBox.textContent=\"Verbindung nicht mehr sicher erreichbar. Bitte erneut prüfen.\";stopCountdown();clearRouteMap();return;}stopCountdown();clearRouteMap();const selected=returnSelection(j);byId(\"returnRecommendation\").innerHTML=selected.html;statusBox.querySelectorAll(\"[data-return-index]\").forEach(b=>{const active=choices[Number(b.dataset.returnIndex)]===j;b.setAttribute(\"aria-pressed\",String(active));b.style.outline=active?\"3px solid #163f38\":\"\";});attachRouteMap(selected.route,true);\n const tick=()=>{const el=byId(\"returnCountdown\");if(!el){stopCountdown();return;}const c=returnCountdownState(j,access,nowMode,checked,Date.now());el.textContent=c.label;if(c.state===\"expired\"){byId(\"returnHome\").textContent=\"Erneut prüfen\";stopCountdown();}};countdownTimer=setInterval(tick,1000);tick();}\n statusBox.querySelectorAll(\"[data-return-index]\").forEach(b=>b.onclick=()=>choose(choices[Number(b.dataset.returnIndex)]));choose(choices[0]);\n }catch(e){statusBox.textContent=\"Rückfahrt konnte nicht geladen werden: \"+e.message;}finally{button.disabled=false;returnControls.forEach(e=>e.disabled=false);}\n}\nbyId(\"returnCheck\").onclick=checkReturn;\n\ncheckButton.addEventListener(\"click\",checkConnection);\n})();\n</script>\n</body>\n</html>\n";


const INTEGRATION_HTML = "<!doctype html><html lang=\"de\"><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width,initial-scale=1\"><title>Integrationstests 0.7.4</title><style>body{font:17px system-ui;margin:24px auto;padding:0 16px;max-width:760px}button{font:inherit;padding:12px;margin:8px 0}textarea{width:100%;height:420px;box-sizing:border-box;font:13px monospace}p{line-height:1.5}</style><h1>Backend-Integrationstests</h1><p>Preview 0.7.6 / Testwerkzeug 1.1.0. Ein Durchlauf: Health, RMV-Board, ungueltiger Token, direkte Fahrt, TomTom. Keine automatischen Wiederholungen.</p><button id=\"run\">Tests starten</button><button id=\"copy\">Protokoll kopieren</button><p id=\"status\" role=\"status\">Bereit</p><textarea id=\"log\" readonly aria-label=\"Testprotokoll\"></textarea><script>\n\"use strict\";\nconst EXPECTED_BACKEND_RELEASE=__EXPECTED_BACKEND_RELEASE__;\nconst run=document.getElementById(\"run\"), log=document.getElementById(\"log\"), status=document.getElementById(\"status\");\ndocument.getElementById(\"copy\").onclick=async()=>{try{await navigator.clipboard.writeText(log.value);status.textContent=\"Kopiert\";}catch{log.focus();log.select();status.textContent=\"Bitte markierten Text manuell kopieren\";}};\nrun.onclick=async()=>{\n run.disabled=true;log.value=\"\";const rows=[];const start=performance.now();\n function record(id,state,ms,details){rows.push({id,state,ms,...details});log.value=JSON.stringify({tool:\"1.1.1\",startedAt,results:rows},null,2);}\n const startedAt=new Date().toISOString();\n async function request(path){const t=performance.now();const controller=new AbortController();const timer=setTimeout(()=>controller.abort(),18000);try{const r=await fetch(path,{signal:controller.signal,cache:\"no-store\",credentials:\"same-origin\",redirect:\"error\"});const data=await r.json();return {http:r.status,data,ms:Math.round(performance.now()-t)};}catch(e){return {http:null,data:{},ms:Math.round(performance.now()-t),failure:controller.signal.aborted?\"CLIENT_TIMEOUT\":\"FETCH_OR_JSON_FAILURE\"};}finally{clearTimeout(timer);}}\n async function check(id,path,validate,details){const r=await request(path);let ok=false;try{ok=validate(r);}catch{}record(id,ok?\"PASS\":\"FAIL\",r.ms,{http:r.http,code:r.data.code||r.failure||null,version:r.data.version||null,backendRelease:r.data.backendRelease||null,...(ok&&details?details(r.data):{})});return ok?r.data:null;}\n try{\n const health=await check(\"B01\",\"/health\",r=>r.http===200&&r.data.version===\"0.7.4\"&&r.data.status===\"online\"&&r.data.backendRelease===EXPECTED_BACKEND_RELEASE);\n if(!health){record(\"B02-B07\",\"SKIP\",0,{reason:\"Health/version\"});return;}\n const board=await check(\"B02\",\"/rmv-departures?duration=60\",r=>r.http===200&&r.data.version===\"0.7.4\"&&Array.isArray(r.data.result?.Departure),d=>({departures:d.result.Departure.length,tokens:d.result.Departure.filter(x=>typeof x.journeyToken===\"string\").length}));\n const candidate=board?.result.Departure.find(x=>x.ProductAtStop?.line===\"S1\"&&/R.{0,3}dermark/i.test(x.direction||\"\")&&typeof x.journeyToken===\"string\"&&/^\\d{4}-\\d{2}-\\d{2}$/.test(x.date)&&/^\\d{2}:\\d{2}:00$/.test(x.time));\n const params=new URLSearchParams({date:candidate?.date||\"2026-12-25\",time:candidate?.time.slice(0,5)||\"11:17\",line:\"S1\",journeyToken:\"invalid\"});\n await check(\"B03\",\"/rmv-journey?\"+params,r=>r.http===400&&r.data.code===\"INVALID_JOURNEY_TOKEN\"&&r.data.version===\"0.7.4\");\n if(candidate){params.set(\"journeyToken\",candidate.journeyToken);await check(\"B04\",\"/rmv-journey?\"+params,r=>r.http===200&&r.data.version===\"0.7.4\"&&r.data.status===\"success\"&&r.data.journey?.routeValidation?.hochheimFound===true&&r.data.journey?.routeValidation?.frankfurtFoundAfterHochheim===true,d=>({line:d.journey.line,departure:d.journey.departure,arrival:d.journey.arrival,routeValidation:d.journey.routeValidation}));}else record(\"B04\",\"SKIP\",0,{reason:\"No matching S1 token\"});\n await check(\"B05\",\"/tomtom-route\",r=>r.http===200&&r.data.version===\"0.7.4\"&&Number.isFinite(r.data.route?.travelTimeSeconds)&&r.data.route.travelTimeSeconds>0,d=>({travelTimeSeconds:d.route.travelTimeSeconds}));\n const arrival=new Date(Math.floor(Date.now()/1000)*1000+86400000).toISOString().replace(\".000Z\",\"Z\");\n await check(\"B06\",\"/tomtom-route?arriveAt=\"+encodeURIComponent(arrival),r=>r.http===200&&r.data.backendRelease===\"0.7.6\"&&r.data.routingMode===\"arriveAt\"&&r.data.route?.points?.length>=2,d=>({requestedArrival:d.requestedArrival,departureTime:d.route.departureTime,arrivalTime:d.route.arrivalTime,travelTimeSeconds:d.route.travelTimeSeconds,historicTrafficTravelTimeSeconds:d.route.historicTrafficTravelTimeSeconds,points:d.route.points.length}));\n await check(\"B07\",\"/tomtom-route?arriveAt=invalid\",r=>r.http===400&&r.data.code===\"INVALID_ARRIVE_AT\");\n }catch{record(\"runner\",\"FAIL\",0,{reason:\"Unexpected runner error\"});}finally{record(\"total\",\"INFO\",Math.round(performance.now()-start),{passed:rows.filter(x=>x.state===\"PASS\").length,failed:rows.filter(x=>x.state===\"FAIL\").length,skipped:rows.filter(x=>x.state===\"SKIP\").length});status.textContent=\"Durchlauf beendet. PASS/FAIL/SKIP siehe Protokoll.\";run.disabled=false;}\n};\n</script></html>".replace('__EXPECTED_BACKEND_RELEASE__', JSON.stringify(BACKEND_RELEASE));

/** F55.4: pure return-chain ranking. All timestamps are epoch milliseconds.
 * Forecasts must already have passed the existing rail/road validation.
 * No network calls; missing or capped input must be reported by the caller.
 */
export function railIdentity(j){
  const clean=v=>typeof v==="string"||typeof v==="number"?String(v).trim():"";
  const number=clean(j.productNumber),match=clean(j.rmvMatchId),operator=clean(j.operator);
  return JSON.stringify([j.line,operator,number,match,j.departure?.scheduledDate??null,j.departure?.scheduled??j._dep,j.arrival?.scheduledDate??null,j.arrival?.scheduled??j._arr]);
}
export function subwayWindowStarts(start, latestCutoff, transferMinutes){
  if(![start,latestCutoff,transferMinutes].every(Number.isFinite))throw Error("INVALID_SUBWAY_HORIZON");
  const end=latestCutoff-transferMinutes*60000, starts=[];
  for(let t=start+29*60000;t<=end;t+=29*60000){
    if(starts.length>=4)throw Error("U-Bahn-Suchhorizont überschreitet Abfragelimit");
    starts.push(t);
  }
  return starts;
}

export function optimizeReturnChains(subways, rails, {earliest, now, accessMinutes=0, transferMinutes=10, incomplete=false}={}) {
  if(!Array.isArray(subways)||!Array.isArray(rails)||![earliest,now].every(Number.isFinite)||
     ![accessMinutes,transferMinutes].every(n=>Number.isInteger(n)&&n>=0&&n<=60))throw Error("INVALID_CHAIN_INPUT");
  const ready=Math.max(earliest,now+accessMinutes*60000), choices=[];
  let invalid=0;
  for(const u of subways){
    if(!["U4","U5"].includes(u?.line))continue;
    const plan=u.departure?.scheduledMs,dep=u.departure?.actualMs,arr=u.arrival?.actualMs;
    if(![plan,dep,arr].every(Number.isFinite)||arr<=dep){invalid++;continue;}
    const cutoff=Math.min(plan,dep);
    if(cutoff<ready)continue;
    for(const j of rails){
      if(!["S1","RE4","RE14"].includes(j?.line))continue;
      if(![j._dep,j._arr,j._cutoff,j._carStart,j._home].every(Number.isFinite)||
         j._cutoff>j._dep||j._arr<=j._dep||j._carStart<j._arr||j._home<=j._carStart){invalid++;continue;}
      if(arr+transferMinutes*60000>j._cutoff)continue;
      choices.push({...j,subway:u,_railCutoff:j._cutoff,_cutoff:cutoff,_start:dep,_transferMinutes:transferMinutes});
    }
  }
  choices.sort((a,b)=>a._home-b._home||b._cutoff-a._cutoff||a._arr-b._arr||a.subway.line.localeCompare(b.subway.line)||a.line.localeCompare(b.line));
  const seen=new Set();
  return {choices:choices.filter(j=>{const key=railIdentity(j);if(seen.has(key))return false;seen.add(key);return true;}),incomplete:incomplete||invalid>0,invalid};
}

const F55_HTML = "\n<!DOCTYPE html>\n<html lang=\"de\">\n<head>\n<meta charset=\"UTF-8\">\n<meta name=\"viewport\" content=\"width=device-width, initial-scale=1\">\n<meta name=\"theme-color\" content=\"#10243a\">\n<title>Georgs Pendel-Check</title>\n<style>\n:root {\n  --navy:#10243a; --blue:#1769aa; --blue-light:#eaf2f9;\n  --background:#f3f6f9; --surface:#fff; --text:#17283a;\n  --muted:#607184; --border:#dce4eb; --green:#23834a;\n  --green-bg:#edf8f0; --yellow-bg:#fff4dc;\n  --yellow-text:#805600; --red-bg:#fff0f0; --radius:18px;\n}\n* { box-sizing:border-box; }\nbody {\n  margin:0; padding:20px;\n  font-family:-apple-system,BlinkMacSystemFont,\"Segoe UI\",sans-serif;\n  background:var(--background); color:var(--text); line-height:1.45;\n}\nmain {\n  width:100%; max-width:760px; margin:12px auto;\n  padding:clamp(18px,3vw,30px); background:var(--surface);\n  border:1px solid #e8edf2; border-radius:24px;\n  box-shadow:0 8px 30px rgba(16,36,58,.07);\n}\n.header { margin-bottom:22px; }\n.header h1 { margin:0; font-size:clamp(25px,4vw,32px); letter-spacing:-.6px; }\n.header p { margin:5px 0 0; color:var(--muted); font-size:14px; }\n.header .personal { margin-top:3px; color:var(--blue); font-size:17px; font-weight:700; }\n.route {\n  display:grid; grid-template-columns:1fr; gap:9px;\n  padding:17px 19px; background:var(--blue-light); border-radius:var(--radius);\n}\n.route-stop { display:flex; align-items:center; gap:12px; font-size:16px; font-weight:650; }\n.route-icon { width:27px; text-align:center; font-size:20px; flex-shrink:0; }\n.route-connector {\n  margin-left:8px; padding-left:19px; border-left:2px solid #b9cddd;\n  min-height:17px; color:var(--muted); font-size:12px;\n  display:flex; align-items:center;\n}\n.settings {\n  margin-top:17px; padding:18px; background:#f5f8fa;\n  border:1px solid #edf1f4; border-radius:var(--radius);\n}\n.settings label { display:block; margin-bottom:10px; font-size:16px; font-weight:700; }\n.time-wrap {\n  display:flex; align-items:center; justify-content:center;\n  min-height:62px; padding:5px 12px; background:white;\n  border:1px solid #cbd6df; border-radius:12px;\n}\ninput[type=\"time\"] {\n  width:100%; max-width:190px; padding:5px; border:0; outline:none;\n  background:transparent; color:var(--text); font-family:inherit;\n  font-size:28px; font-weight:650; text-align:center;\n}\n.days { margin-top:10px; color:var(--muted); font-size:13px; }\n.buffer-settings { flex:1; }\n.buffer-settings label { font-weight:700; }\n.buffer-settings input { display:block; width:100%; min-height:44px; accent-color:var(--blue); }\n.reserve {\n  display:flex; align-items:center; gap:8px; margin:15px 2px;\n  color:var(--muted); font-size:13px;\n}\nbutton {\n  width:100%; min-height:54px; padding:14px 18px; border:0;\n  border-radius:13px; background:var(--blue); color:white;\n  font-family:inherit; font-size:16px; font-weight:700; cursor:pointer;\n  transition:background .15s,transform .15s;\n}\nbutton:active { transform:scale(.99); }\nbutton:hover { background:#12588f; }\nbutton:disabled { opacity:.6; cursor:wait; }\n.results { margin-top:25px; }\n.results h2 { margin:0 0 12px; font-size:21px; letter-spacing:-.3px; }\n.result-meta { margin-bottom:16px; color:var(--muted); font-size:13px; line-height:1.65; }\n.result-count { margin:12px 0; color:var(--green); font-weight:750; }\n.card {\n  margin-top:12px; padding:17px; border:1px solid var(--border);\n  border-radius:var(--radius); background:#f5f8fa;\n}\n.journey-select { margin-top:12px; min-height:44px; }\n.journey-select[aria-pressed=\"true\"] { background:var(--green); }\n.card.best { border:2px solid var(--green); background:var(--green-bg); }\n.tag {\n  display:inline-block; margin-bottom:8px; padding:4px 9px;\n  border-radius:7px; background:#e1eee5; color:#23643a;\n  font-size:12px; font-weight:700;\n}\n.line { font-size:19px; font-weight:800; }\n.operator { color:var(--muted); font-size:13px; font-weight:600; }\n.times { display:grid; grid-template-columns:1fr 1fr; gap:12px; margin:15px 0; }\n.times > div:last-child { text-align:right; }\n.station { color:var(--muted); font-size:13px; }\n.time { margin:2px 0; font-size:25px; font-weight:800; font-variant-numeric:tabular-nums; }\n.platform { color:var(--muted); font-size:12px; }\n.detail { color:var(--muted); font-size:12px; line-height:1.6; }\n.good { color:#23643a; }\n.warn {\n  margin-top:11px; padding:12px; border-radius:11px;\n  background:var(--yellow-bg); color:var(--yellow-text);\n  font-size:13px; line-height:1.5;\n}\n.bad {\n  margin-top:12px; padding:13px; border-radius:11px;\n  background:var(--red-bg); color:#8a2525; font-size:14px;\n}\n.small { color:var(--muted); font-size:12px; line-height:1.6; }\n.section { margin-top:20px; }\n@media (min-width:650px) {\n  .route { grid-template-columns:1fr 1fr 1fr; align-items:center; gap:10px; }\n  .route-connector { display:none; }\n  .route-stop { font-size:14px; }\n}\n@media (max-width:480px) {\n  body { padding:10px; }\n  main { margin:4px auto; padding:17px; border-radius:19px; }\n  .route { padding:14px; }\n  .settings { padding:15px; }\n  .time { font-size:23px; }\n}\n#route-map { height:clamp(280px,48vh,480px); max-height:60vh; margin-top:12px; border-radius:12px; }\n.map-panel summary { cursor:pointer; font-weight:700; }\n.map-panel button { width:auto; min-height:44px; margin-top:8px; }\n.leaflet-container { z-index:0; }\n.cockpit {background:#143e38;color:white;padding:22px;border-radius:18px;text-align:center;margin:12px 0;}\n.cockpit .time {font-size:clamp(44px,10vw,64px);line-height:1.15;}\n.cockpit .detail {color:#d4e9df;}\n.timeline {list-style:none;padding:0;margin:16px 0;text-align:left;}\n.timeline li {display:grid;grid-template-columns:65px 1fr;gap:12px;padding:12px 0;border-bottom:1px solid var(--border);}\n.timeline small {display:block;color:var(--muted);}\n.cockpit-countdown {font-weight:700;margin-top:12px;}\n.cockpit-countdown[data-state=\"soon\"] {color:#ffdc91;}\n.cockpit-countdown[data-state=\"urgent\"],.cockpit-countdown[data-state=\"expired\"] {color:#ffb4b4;}\n.alternatives summary {cursor:pointer;font-weight:700;padding:10px 0;}\n.rail-highlight {background:#e8f1fb;border:1px solid #c5d9ec;border-radius:14px;padding:14px;margin:12px 0;}\n.rail-highlight .line {color:#1769aa;font-size:24px;}\n.rail-highlight .times {margin:10px 0;}\n.rail-highlight .time {font-size:clamp(23px,6vw,32px);}\n.cockpit-metrics {display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px;margin-top:14px;}\n.cockpit-metrics>div {background:white;border:1px solid var(--border);border-radius:12px;padding:12px 6px;text-align:center;}\n.cockpit-metrics span {display:block;font-size:12px;color:var(--muted);}\n.cockpit-metrics strong {display:block;font-size:clamp(20px,5vw,28px);font-variant-numeric:tabular-nums;}\n.cockpit-metrics>div:last-child strong {color:#23643a;}\n.direction-tabs{display:flex;gap:8px;margin-bottom:16px}.direction-tabs button{flex:1;margin:0}.direction-tabs button[aria-pressed=false]{background:#e2e8ee;color:#10243a}#returnSettings input,#returnSettings select{display:block;width:100%;margin:8px 0 16px;padding:10px;font:inherit} [hidden]{display:none!important}\n.return-rail-head{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap}\n.return-rail-head small,.return-stop small,.return-leg small{color:var(--muted);font-size:12px}\n.return-rail-times{display:grid;grid-template-columns:minmax(0,1fr) auto minmax(0,1fr);gap:8px;align-items:start;margin:14px 0}\n.return-stop{display:flex;flex-direction:column;gap:4px;min-width:0;font-size:14px;font-weight:650;overflow-wrap:anywhere}\n.return-stop:last-child{text-align:right;align-items:flex-end}\n.return-clock{font-size:clamp(22px,5.5vw,32px);line-height:1.15;color:#174e83;font-variant-numeric:tabular-nums}\n.return-date{display:block;font-size:12px;font-weight:500}\n.return-arrow{color:#1769aa;font-size:20px;margin-top:20px}\n.return-platform{background:white;border-radius:8px;padding:5px 8px;font-size:15px;font-weight:800;display:inline-block}\n.return-status{border-top:1px solid #c5d9ec;padding-top:10px;font-size:13px}\n.return-leg{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:12px 0;border-bottom:1px solid var(--border)}\n.return-leg small{display:block}.return-leg strong{font-size:20px;text-align:right;font-variant-numeric:tabular-nums}\n.return-total{text-align:center;font-weight:700;background:#e1eaec;border-radius:10px;padding:10px;margin-top:12px;font-size:14px}\n.return-alternative{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr) minmax(0,1fr);gap:6px;align-items:center;margin-top:8px;padding:10px 8px;text-align:left;background:#e8f1fb;color:#174e83}\n.return-alternative:hover{background:#d6e5f5}.return-alternative[aria-pressed=true]{background:#143e36;color:white}\n.return-alternative small{display:block;font-size:11px;font-weight:500}.return-alternative strong{display:block;font-size:clamp(13px,3.8vw,18px)}\n@media(max-width:360px){.return-journey{padding:10px}.return-journey .rail-highlight{padding:9px}.return-rail-times{gap:4px}.return-clock{font-size:20px}.return-platform{font-size:13px}}\n</style>\n</head>\n<body>\n<main>\n  <header class=\"header\">\n    <h1>🚆 Zug & Verkehr</h1>\n    <p class=\"personal\">Georgs Pendel-Check</p>\n    <p>Dein persönlicher Weg von Mommenheim nach Frankfurt</p>\n  </header>\n\n  <div class=\"direction-tabs\"><button type=\"button\" id=\"outboundTab\" aria-pressed=\"true\">Hinfahrt</button><button type=\"button\" id=\"returnTab\" aria-pressed=\"false\">Rückfahrt</button></div>\n  <div id=\"outboundSettings\"><section class=\"route\">\n    <div class=\"route-stop\"><span class=\"route-icon\">🏠</span><span>Mommenheim</span></div>\n    <div class=\"route-connector\">↓ Anfahrt zum Bahnhof</div>\n    <div class=\"route-stop\"><span class=\"route-icon\">🚉</span><span>Hochheim (Main)</span></div>\n    <div class=\"route-connector\">↓ Zugverbindung</div>\n    <div class=\"route-stop\"><span class=\"route-icon\">🏙️</span><span>Frankfurt Hbf</span></div>\n  </section>\n\n  <section class=\"settings\">\n    <label for=\"arrival\">Gewünschte Ankunft in Frankfurt</label>\n    <div class=\"time-wrap\">\n      <input type=\"time\" id=\"arrival\" value=\"08:30\">\n    </div>\n    <div class=\"days\">📅 Reisetage: Montag bis Freitag</div>\n  </section>\n\n  <div class=\"reserve\">\n    <span>⏱️</span>\n    <div class=\"buffer-settings\"><label for=\"stationBuffer\">Gesamtpuffer in Hochheim: <output id=\"bufferValue\">5</output> Minuten</label><input id=\"stationBuffer\" type=\"range\" min=\"5\" max=\"30\" step=\"1\" value=\"5\"><div>Parkplatzsuche, Fußweg zum Bahnsteig und Reserve</div></div>\n  </div>\n\n  <button id=\"checkButton\" type=\"button\">Verbindung jetzt prüfen</button>\n\n  </div><section id=\"returnSettings\" hidden><div class=\"route\">Frankfurt Hbf → Hochheim → Mommenheim</div><div class=\"settings\"><label for=\"returnMode\">Rückfahrt</label><select id=\"returnMode\"><option value=\"now\">Ich möchte jetzt nach Hause</option><option value=\"plan\">Rückfahrt für später planen</option></select><div id=\"returnPlan\" hidden><label for=\"returnTime\">Früheste U-Bahn-Abfahrt</label><input type=\"time\" id=\"returnTime\" value=\"17:00\"></div><label for=\"accessBuffer\">Minuten bis Willy-Brandt-Platz</label><input type=\"number\" id=\"accessBuffer\" min=\"0\" max=\"60\" value=\"10\"><label for=\"transferBuffer\">Umsteigezeit Frankfurt Hbf (Min.)</label><input type=\"number\" id=\"transferBuffer\" min=\"0\" max=\"60\" value=\"10\"><label for=\"returnBuffer\">Minuten bis zur Autoabfahrt in Hochheim</label><input type=\"number\" id=\"returnBuffer\" min=\"5\" max=\"30\" value=\"5\"></div><button type=\"button\" id=\"returnCheck\">Jetzt nach Hause</button></section>\n  <section id=\"status\" class=\"results\">\n    <h2>🚉 Deine Zugverbindungen</h2>\n    <p class=\"small\">Bereit für deinen Pendel-Check.</p>\n  </section>\n</main>\n\n<script>\n(() => {\n\"use strict\";\n\nconst API_BASE = location.origin;\n// Production endpoint retained; v0.7.3 integration requires a separate authenticated test harness.\nconst APP_VERSION = \"0.9.6-dev8\";\nconst FORECAST_LIMIT=5;\nconst BACKEND_VERSION = \"0.7.4\";\nconst TOTAL_TIMEOUT_MS = 30000;\nconst HOCHHEIM_BUFFER_MINUTES = 5;\nconst SEARCH_WINDOW_MINUTES = 180;\nconst LINES = new Set([\"S1\",\"RE4\",\"RE14\"]);\nconst MAX_DETAIL_REQUESTS = 24;\n\nconst arrivalInput = document.getElementById(\"arrival\");\nconst statusBox = document.getElementById(\"status\");\nconst checkButton = document.getElementById(\"checkButton\");\n\nconst bufferInput=document.getElementById(\"stationBuffer\");\nconst bufferValue=document.getElementById(\"bufferValue\");\nfunction normalizeBuffer(value){const n=Number(value);return Number.isInteger(n)&&n>=5&&n<=30?n:5;}\nlet savedBuffer=5;\ntry { savedBuffer=normalizeBuffer(localStorage.getItem(\"stationBuffer\")); } catch (_) {}\nbufferInput.value=String(savedBuffer);\nbufferValue.textContent=String(savedBuffer);\nbufferInput.addEventListener(\"input\",()=>{bufferValue.textContent=String(normalizeBuffer(bufferInput.value));});\nbufferInput.addEventListener(\"change\",()=>{\n  const value=normalizeBuffer(bufferInput.value);\n  try {localStorage.setItem(\"stationBuffer\",String(value));} catch (_) {}\n  clearRouteMap();\n  statusBox.innerHTML='<p class=\"small\">Bahnhofspuffer geändert. Bitte Verbindungen erneut prüfen.</p>';\n  checkConnection();\n});\nlet countdownTimer=null;\nfunction stopCountdown(){if(countdownTimer!==null){clearInterval(countdownTimer);countdownTimer=null;}}\nconst savedTime = localStorage.getItem(\"arrivalTime\");\nif (savedTime) arrivalInput.value = savedTime;\n\narrivalInput.addEventListener(\"change\", () => {\n  localStorage.setItem(\"arrivalTime\",arrivalInput.value);\n  stopCountdown();clearRouteMap();statusBox.innerHTML='<p class=\"small\">Ankunftszeit geändert. Bitte erneut prüfen.</p>';\n});\n\nfunction esc(value) {\n  return String(value ?? \"\").replace(/[&<>\"']/g,c => ({\n    \"&\":\"&amp;\",\"<\":\"&lt;\",\">\":\"&gt;\",'\"':\"&quot;\",\"'\":\"&#039;\"\n  })[c]);\n}\n\nfunction berlinParts(date) {\n  const parts = new Intl.DateTimeFormat(\"en-GB\",{\n    timeZone:\"Europe/Berlin\",\n    year:\"numeric\",month:\"2-digit\",day:\"2-digit\",\n    hour:\"2-digit\",minute:\"2-digit\",hourCycle:\"h23\"\n  }).formatToParts(date);\n  return Object.fromEntries(parts.map(p => [p.type,p.value]));\n}\n\nfunction berlinStamp(day,time) {\n  if (!/^\\d{4}-\\d{2}-\\d{2}$/.test(day || \"\") || !/^\\d{2}:\\d{2}$/.test(time || \"\")) return NaN;\n  const guess = Date.parse(day+\"T\"+time+\":00Z\");\n  const matches = [1,2].map(offset=>guess-offset*3600000).filter(ms=>{\n    if (!Number.isFinite(ms)) return false;\n    const p=dateAndTime(new Date(ms));\n    return p.date===day && p.time===time;\n  });\n  return matches.length===1 ? matches[0] : NaN;\n}\nfunction targetDateFor(timeValue) {\n  const now=Date.now();\n  const day=dateAndTime(new Date(now)).date;\n  const calendar=new Date(day+\"T12:00:00Z\");\n  for(let i=0;i<8;i++){\n    const weekday=calendar.getUTCDay();\n    const stamp=berlinStamp(calendar.toISOString().slice(0,10),timeValue);\n    if(weekday>=1 && weekday<=5 && stamp>now) return new Date(stamp);\n    calendar.setUTCDate(calendar.getUTCDate()+1);\n  }\n  throw new Error(\"Ungültige Ankunftszeit\");\n}\nfunction assessJourney(j,target,now,driveMinutes,buffer=HOCHHEIM_BUFFER_MINUTES) {\n  if (!j?.routeValidation?.hochheimFound || !j.routeValidation.frankfurtFoundAfterHochheim ||\n      j.explicitlyUnavailable===true || j.boardingAllowed===false || j.alightingAllowed===false ||\n      j.cancellation?.journeyCancelled===true || j.cancellation?.departureCancelled===true ||\n      j.cancellation?.arrivalCancelled===true) return null;\n  const d=j.departure || {}, a=j.arrival || {};\n  const plan=berlinStamp(d.scheduledDate,d.scheduled);\n  const dep=berlinStamp(d.actualDate,d.actual);\n  const arr=berlinStamp(a.actualDate,a.actual);\n  if (![plan,dep,arr].every(Number.isFinite) || dep<=now || arr<dep || arr>target) return null;\n  const leave=Number.isFinite(driveMinutes) ? Math.min(plan,dep)-(driveMinutes+normalizeBuffer(buffer))*60000 : null;\n  if (leave!==null && leave<now) return null;\n  return {...j,_leave:leave,_dep:dep,_arr:arr};\n}\nfunction dateAndTime(date) {\n  const p = berlinParts(date);\n  return {\n    date:`${p.year}-${p.month}-${p.day}`,\n    time:`${p.hour}:${p.minute}`\n  };\n}\n\nfunction addMinutes(date,minutes) {\n  return new Date(date.getTime()+minutes*60000);\n}\n\nfunction delayText(value) {\n  if (value === null || value === undefined) return \"Keine Echtzeitprognose\";\n  if (value > 0) return `+${value} Min. Verspätung`;\n  if (value < 0) return `${value} Min.`;\n  return \"Pünktlich\";\n}\n\nfunction getLine(item) {\n  const raw = item.ProductAtStop?.name ||\n    item.ProductAtStop?.product?.name ||\n    item.product?.name ||\n    item.line?.name || \"\";\n  return String(raw).toUpperCase().replace(/\\s/g,\"\");\n}\n\nfunction germanDate(value){return /^\\d{4}-\\d{2}-\\d{2}$/.test(value||\"\")?value.split(\"-\").reverse().join(\".\"):\"–\";}\nfunction selectCandidates(departures,target,now,driveMinutes,buffer=HOCHHEIM_BUFFER_MINUTES){\n const eligible=[];let missing=0;\n for(const item of departures){\n  if(!LINES.has(getLine(item))||item.cancelled===true||item.cancelled===\"true\")continue;\n  const plan=berlinStamp(item.date,String(item.time||\"\").slice(0,5));\n  const actual=item.rtTime?berlinStamp(item.rtDate,String(item.rtTime).slice(0,5)):plan;\n  if(!Number.isFinite(plan)||!Number.isFinite(actual)){missing++;continue;}\n  if(actual<=now||actual>target)continue;\n  if(Number.isFinite(driveMinutes)&&Math.min(plan,actual)-(driveMinutes+normalizeBuffer(buffer))*60000<now)continue;\n  if(typeof item.journeyToken!==\"string\"||!item.journeyToken){missing++;continue;}\n  eligible.push({item,actual});\n }\n eligible.sort((a,b)=>b.actual-a.actual);\n return {candidates:eligible.slice(0,MAX_DETAIL_REQUESTS).map(x=>x.item),missing,truncated:Math.max(0,eligible.length-MAX_DETAIL_REQUESTS)};\n}\nasync function getJson(path,params,deadline=Date.now()+TOTAL_TIMEOUT_MS) {\n  const url = new URL(API_BASE+path);\n  Object.entries(params).forEach(([k,v]) =>\n    url.searchParams.set(k,String(v))\n  );\n  const remaining=Math.min(15000,deadline-Date.now());\n  if(remaining<=0)throw new Error(\"Gesamtzeitlimit erreicht\");\n  const controller=new AbortController();\n  const timer=setTimeout(()=>controller.abort(),remaining);\n  try{\n   const response=await fetch(url.toString(),{signal:controller.signal,cache:\"no-store\",credentials:\"same-origin\"});\n   const data=await response.json();\n   if(!response.ok)throw new Error(data.code===\"INVALID_FORECAST_RESPONSE\"?\"Ungültige Verkehrsprognose: \"+(data.reason||\"Zeitvalidierung\"):data.code===\"UPSTREAM_TIMEOUT\"?\"Zeitlimit beim Datenanbieter\":data.code===\"INVALID_JOURNEY_TOKEN\"?\"Fahrtreferenz ungültig oder abgelaufen\":\"HTTP \"+response.status);\n   if(data.version!==(path===\"/rmv-subway\"?\"0.7.8-f55-dev1\":BACKEND_VERSION))throw new Error(\"Backend-Version nicht kompatibel\");\n   return data;\n  }catch(error){\n   if(controller.signal.aborted)throw new Error(\"Zeitlimit der Abfrage erreicht\");\n   if(error.name===\"AbortError\"||error instanceof TypeError)throw new Error(\"Netzwerkabfrage unterbrochen\");\n   throw error;\n  }finally{clearTimeout(timer);}\n}\n\nfunction classifyDetail(result){\n  if(result?.status===\"success\" && result.journey?.routeValidation?.hochheimFound===true && result.journey.routeValidation.frankfurtFoundAfterHochheim===true) return result.journey;\n  if(result?.status===\"Fahrtverlauf erhalten, Zielhalt nicht eindeutig gefunden\" && result.hochheimFound===true && result.frankfurtFound===false && Number.isInteger(result.stopsFound) && result.stopsFound>0) return {_excluded:\"NO_FRANKFURT_STOP\"};\n  throw new Error(\"Fahrtdetails nicht bestätigt\");\n}\nfunction searchStats(journeys,selection,valid,unique){\n  const failed=journeys.filter(j=>j?._error).length;\n  const excluded=journeys.filter(j=>j?._excluded).length;\n  const assessed=journeys.length-failed-excluded;\n  return {checked:journeys.length,failed,excluded,assessed,unsuitable:assessed-valid.length,duplicates:valid.length-unique.length,confirmed:unique.length,missing:selection.missing,truncated:selection.truncated,incomplete:failed+selection.missing+selection.truncated>0};\n}\nasync function mapWithLimit(items,limit,mapper) {\n  const results = new Array(items.length);\n  let next = 0;\n  async function worker() {\n    while (true) {\n      const index = next++;\n      if (index >= items.length) return;\n      try {\n        results[index] = await mapper(items[index]);\n      } catch(error) {\n        results[index] = {_error:error.message};\n      }\n    }\n  }\n  await Promise.all(\n    Array.from({length:Math.min(limit,items.length)},worker)\n  );\n  return results;\n}\n\nfunction forecastArrival(j,buffer){\n return Math.min(j._dep,berlinStamp(j.departure.scheduledDate,j.departure.scheduled))-normalizeBuffer(buffer)*60000;\n}\nfunction applyForecast(j,data,arrival,now){\n const route=data?.route;\n const leave=Date.parse(route?.departureTime);\n const end=Date.parse(route?.arrivalTime);\n if(![\"0.7.6\",\"0.7.7\"].includes(data?.backendRelease)||data.routingMode!==\"arriveAt\"||Date.parse(data.requestedArrival)!==arrival||\n !Number.isFinite(leave)||!Number.isFinite(end)||end<=leave||Math.abs(end-arrival)>60000||\n !Number.isFinite(route.travelTimeSeconds)||route.travelTimeSeconds<=0||Math.abs(end-leave-route.travelTimeSeconds*1000)>60000)throw new Error(\"Ungültige Verkehrsprognose\");\n const safeLeave=Math.floor(Math.min(leave,arrival-route.travelTimeSeconds*1000,arrival-(end-leave))/60000)*60000;\n return {...j,_leave:safeLeave,_route:route,_forecast:true,_reachable:safeLeave>=now};\n}\nfunction forecastChoice(items,incomplete,now){\n return incomplete?-1:items.findIndex(j=>j._forecast&&!j._forecastFailed&&selectableJourney(j,now));\n}\nasync function forecastRequest(load,deadline,now=Date.now){\n try{return await load();}catch(e){\n  if(!/^(Zeitlimit beim Datenanbieter|Zeitlimit der Abfrage erreicht|Netzwerkabfrage unterbrochen|HTTP (429|502|503|504))$/.test(e.message)||deadline-now()<1500)throw e;\n  return load();\n }\n}\nfunction selectableJourney(j,now){\n  return Number.isFinite(j?._leave) && j._leave>=now;\n}\nfunction countdownState(leave,now,checked){\n if(leave<=now)return {state:\"expired\",label:\"Abfahrtszeit überschritten – bitte erneut prüfen.\"};\n if(dateAndTime(new Date(leave)).date!==dateAndTime(new Date(now)).date)return {state:\"future\",label:\"Countdown am Reisetag verfügbar.\"};\n const minutes=Math.floor((leave-now)/60000);\n const state=leave-now<=300000?\"urgent\":leave-now<=900000?\"soon\":\"normal\";\n return {state,label:(minutes===0?\"Jetzt losfahren\": \"Noch \"+minutes+\" Min. bis zur Abfahrt\")+(now-checked>300000?\" · Prognose älter als 5 Min., bitte aktualisieren.\":\"\")};\n}\nfunction startCountdown(leave,checked){\n stopCountdown();\n const tick=()=>{const el=document.getElementById(\"cockpit-countdown\");if(!el){stopCountdown();return;}const c=countdownState(leave,Date.now(),checked);el.dataset.state=c.state;el.textContent=c.label;if(c.state===\"expired\"){const t=document.getElementById(\"cockpit-time\");if(t)t.textContent=\"Erneut prüfen\";stopCountdown();}};\n tick();if(leave>Date.now())countdownTimer=setInterval(tick,1000);\n}\nfunction renderDeparture(best,route,driveMinutes,now=Date.now(),buffer=HOCHHEIM_BUFFER_MINUTES,target=best._arr,checked=now){\n  if(!selectableJourney(best,now))return '<div class=\"warn\">Abfahrt nicht mehr erreichbar. Bitte Verbindungen erneut prüfen.</div>';\n  const trainDeparture=best.departure?.actual || best.departure?.scheduled;\n        const leaveHome = new Date(best._leave);\n        const trafficDelay = route.trafficDelaySeconds == null ? \"nicht verfügbar\" : Math.round(Number(route.trafficDelaySeconds)/60)+\" Minuten\";\n\n        const trafficNote = best._forecast ? \"Zeitabhängige TomTom-Prognose; keine Garantie für die tatsächliche Verkehrslage.\" : route.liveTrafficTravelTimeSeconds == null\n          ? \"TomTom lieferte keine separate Live-Verkehrszeit; verwendet wird die berechnete Routenfahrzeit.\"\n          : \"TomTom-Verkehrsdaten wurden bei der Routenberechnung berücksichtigt.\";\n\n        return `\n          <section class=\"cockpit\">\n            <div>🚗 Spätestens zu Hause losfahren</div>\n            <div class=\"time\" id=\"cockpit-time\">\n              ${esc(dateAndTime(leaveHome).time)} Uhr\n            </div>\n            <div>${esc(germanDate(dateAndTime(leaveHome).date))}</div><div id=\"cockpit-countdown\" class=\"cockpit-countdown\"></div>\n            <div class=\"detail\">\n              Für ${esc(best.displayNumber || best.line)} ab Hochheim um\n              ${esc(trainDeparture)} Uhr.<br>\n              Autofahrt: ca. ${driveMinutes} Minuten · Gesamtpuffer in Hochheim:\n              ${normalizeBuffer(buffer)} Minuten.<br>\n              Strecke: ${(Number(route.distanceMeters || 0)/1000).toFixed(1).replace(\".\",\",\")} km\n              · TomTom-Verkehrsverzögerung: ${esc(trafficDelay)}.<br>\n              ${esc(trafficNote)}\n            </div>\n          </section><section class=\"card\"><h2>Dein Reiseablauf</h2><ol class=\"timeline\">${[[best._leave,\"Mommenheim\",\"Abfahrt zu Hause\"],[forecastArrival(best,buffer),\"Bahnhof Hochheim\",\"Späteste geplante Ankunft am Bahnhof\"]].map(([ms,name,note])=>`<li><strong>${esc(dateAndTime(new Date(ms)).time)}</strong><div>${esc(name)}<small>${esc(note)}${dateAndTime(new Date(ms)).date!==dateAndTime(leaveHome).date?\" · \"+esc(germanDate(dateAndTime(new Date(ms)).date)):\"\"}</small></div></li>`).join(\"\")}</ol><section class=\"rail-highlight\" aria-label=\"Ausgewählte Zugverbindung\"><div class=\"line\">🚆 ${esc(best.displayNumber||best.line||\"Zug\")}</div><div class=\"detail\">${Math.round((best._arr-best._dep)/60000)} Min. Zugfahrt</div><div class=\"times\">${[[best._dep,\"Hochheim\",best.departure],[best._arr,\"Frankfurt Hbf\",best.arrival]].map(([ms,name,event])=>`<div><div class=\"time\">${esc(dateAndTime(new Date(ms)).time)}</div><strong>${esc(name)}</strong><div class=\"platform\">Gleis ${esc(event?.platform||\"–\")}${event?.platformChanged?\" · ⚠ Gleisänderung\":\"\"}</div><div class=\"detail\">${event?.realtimeAvailable?\"Prognose\":\"Fahrplan\"} · ${esc(delayText(event?.delayMinutes))}${dateAndTime(new Date(ms)).date!==dateAndTime(leaveHome).date?\" · \"+esc(germanDate(dateAndTime(new Date(ms)).date)):\"\"}</div></div>`).join(\"\")}</div></section><div class=\"cockpit-metrics\"><div><span>Gesamtreisezeit</span><strong aria-label=\"Gesamtreisezeit: ${Math.ceil((best._arr-best._leave)/60000)} Min.\">${Math.ceil((best._arr-best._leave)/60000)} Min.</strong></div><div><span>Ankunftsreserve</span><strong aria-label=\"Ankunftsreserve: ${Math.floor((target-best._arr)/60000)} Min.\">${Math.floor((target-best._arr)/60000)} Min.</strong></div></div><p class=\"small\">Datenstand: ${esc(dateAndTime(new Date(checked)).time)} Uhr · ${esc(germanDate(dateAndTime(new Date(checked)).date))}</p></section>`;\n\n}\nfunction renderJourney(journey,isBest,index=null,selected=isBest) {\n  const dep = journey.departure || {};\n  const arr = journey.arrival || {};\n  const disruptions = journey.disruptions || [];\n\n  const disruptionHtml = disruptions.map(d =>\n    `<div class=\"warn\">\n      <strong>${esc(d.headline || d.category || \"Hinweis\")}</strong><br>\n      ${esc((d.description || d.details) === d.headline ? \"\" : (d.description || d.details || \"\"))}\n    </div>`\n  ).join(\"\");\n\n  return `\n    <article class=\"card ${selected ? \"best\" : \"\"}\">\n      ${isBest ? '<span class=\"tag\">Späteste passende Verbindung</span>' : \"\"}\n      <div class=\"line\">\n        ${esc(journey.displayNumber || journey.line || \"Zug\")}\n        <span class=\"operator\">· ${esc(journey.operator || \"\")}</span>\n      </div>\n      <div class=\"times\">\n        <div>\n          <div class=\"station\">Hochheim</div>\n          <div class=\"time\">${esc(dep.actual || dep.scheduled || \"–\")}</div><div class=\"detail\">${esc(germanDate(dep.actualDate))} · ${dep.realtimeAvailable ? \"Prognose\" : \"Fahrplan\"}</div>\n          <div class=\"platform\">Gleis ${esc(dep.platform || \"–\")}${dep.platformChanged ? \" · ⚠ Gleisänderung\" : \"\"}</div>\n        </div>\n        <div>\n          <div class=\"station\">Frankfurt Hbf</div>\n          <div class=\"time\">${esc(arr.actual || arr.scheduled || \"–\")}</div><div class=\"detail\">${esc(germanDate(arr.actualDate))} · ${arr.realtimeAvailable ? \"Prognose\" : \"Fahrplan\"}</div>\n          <div class=\"platform\">Gleis ${esc(arr.platform || \"–\")}${arr.platformChanged ? \" · ⚠ Gleisänderung\" : \"\"}</div>\n        </div>\n      </div>\n      <div class=\"detail\">\n        Fahrzeit ${esc(journey.durationMinutes ?? \"–\")} Min.\n        · Abfahrt: ${esc(delayText(dep.delayMinutes))}\n        · Ankunft: ${esc(delayText(arr.delayMinutes))}\n      </div>\n      ${journey.routeValidation?.frankfurtFoundAfterHochheim\n        ? '<div class=\"detail good\">✓ Fahrtverlauf über Hochheim nach Frankfurt bestätigt</div>'\n        : \"\"}\n      ${disruptionHtml}\n      ${journey._forecast&&Number.isFinite(journey._leave)?`<div class=\"detail\">Zu Hause los: ${esc(dateAndTime(new Date(journey._leave)).time)} Uhr</div>`:\"\"}\n      ${journey._forecastFailed?`<div class=\"warn\">Verkehrsprognose fehlgeschlagen: ${esc(journey._forecastReason||\"Unbekannter Fehler\")}</div>`:\"\"}\n      ${index===null?\"\":`<button type=\"button\" class=\"journey-select\" data-journey-index=\"${index}\" aria-pressed=\"${selected}\">${selected?\"Ausgewählt\":\"Verbindung auswählen\"}</button>`}\n    </article>`;\n}\n\nlet activeMap=null;\nlet mapGeneration=0;\nlet leafletPromise=null;\nfunction routeCoordinates(points) {\n  if(!Array.isArray(points)||points.length<2||points.length>100000)return null;\n  if(!points.every(p=>p && Number.isFinite(p.lat)&&Number.isFinite(p.lon)&&Math.abs(p.lat)<=90&&Math.abs(p.lon)<=180))return null;\n  return points.map(p=>[p.lat,p.lon]);\n}\nfunction trafficSegments(sections,count){\n  if(!Array.isArray(sections))return [];\n  return sections.filter(s=>s && s.sectionType===\"TRAFFIC\" && Number.isInteger(s.startPointIndex) && Number.isInteger(s.endPointIndex) && s.startPointIndex>=0 && s.endPointIndex<count && s.endPointIndex>s.startPointIndex && [0,1,2,3,4].includes(s.magnitudeOfDelay)).map(s=>({start:s.startPointIndex,end:s.endPointIndex,severity:s.magnitudeOfDelay}));\n}\nfunction trafficDelayLabel(seconds){\n  if(!Number.isFinite(seconds)||seconds<0)return \"Verzögerungsdauer unbekannt\";\n  return seconds===0?\"0 Min. Verzögerung\":seconds<60?\"Unter 1 Min. Verzögerung\":Math.ceil(seconds/60)+\" Min. Verzögerung (aufgerundet)\";\n}\nfunction clearRouteMap(){\n  mapGeneration++;\n  if(activeMap){activeMap.remove();activeMap=null;}\n}\nfunction loadLeaflet(){\n  if(!leafletPromise)leafletPromise=new Promise((resolve,reject)=>{\n    const css=document.createElement(\"link\");\n    css.rel=\"stylesheet\";css.href=\"https://unpkg.com/leaflet@1.9.4/dist/leaflet.css\";\n    css.integrity=\"sha256-p4NxAoJBhIIN+hmNHrzRCf9tD/miZyoHS5obTRR9BMY=\";\n    css.crossOrigin=\"anonymous\";\n    const script=document.createElement(\"script\");\n    script.src=\"https://unpkg.com/leaflet@1.9.4/dist/leaflet.js\";\n    script.integrity=\"sha256-20nQCchB9co0qIjJZRGuk2/Z9VM+kNiyxNV1lvTlZBo=\";\n    script.crossOrigin=\"anonymous\";\n    let cssReady=false,jsReady=false;\n    const fail=()=>{clearTimeout(timer);css.remove();script.remove();reject(new Error(\"Kartenbibliothek oder Stylesheet nicht verfügbar\"));};\n    const ready=()=>{if(cssReady&&jsReady){clearTimeout(timer);window.L?resolve(window.L):fail();}};\n    const timer=setTimeout(fail,10000);\n    css.onload=()=>{cssReady=true;ready();};\n    script.onload=()=>{jsReady=true;ready();};\n    css.onerror=script.onerror=fail;\n    document.head.append(css,script);\n  });\n  return leafletPromise;\n}\nfunction routeDriveMinutes(route){return Math.ceil(route.travelTimeSeconds/60);}\nfunction attachRouteMap(route,returning=false){\n  const panel=document.getElementById(\"route-map-panel\");\n  if(!panel)return;\n  const coords=routeCoordinates(route.points);\n  const note=document.getElementById(\"route-map-note\");\n  const generation=mapGeneration;\n  const summary=document.getElementById(\"route-map-summary\");\n  const parts=[];\n  if(Number.isFinite(route.distanceMeters)&&route.distanceMeters>=0)parts.push((route.distanceMeters/1000).toLocaleString(\"de-DE\",{maximumFractionDigits:1})+\" km\");\n  if(Number.isFinite(route.travelTimeSeconds)&&route.travelTimeSeconds>=0)parts.push(routeDriveMinutes(route)+\" Min.\");\n  summary.textContent=parts.join(\" · \");\n  const reset=document.getElementById(\"route-map-reset\");\n  reset.disabled=true;reset.onclick=null;note.textContent=\"Routendaten: TomTom. Beim Öffnen werden externe Kartendienste geladen.\";document.getElementById(\"route-map-traffic\").textContent=\"\";\n  if(!coords){note.textContent=\"Keine gültige Routengeometrie verfügbar.\";return;}\n  panel.ontoggle=async()=>{\n    if(!panel.open)return;\n    if(activeMap){activeMap.invalidateSize();return;}\n    try{\n      const L=await loadLeaflet();\n      if(generation!==mapGeneration||!panel.open||activeMap)return;\n      activeMap=L.map(\"route-map\",{scrollWheelZoom:false});\n      const tiles=L.tileLayer(\"https://tile.openstreetmap.org/{z}/{x}/{y}.png\",{maxZoom:19,attribution:'&copy; <a href=\"https://www.openstreetmap.org/copyright\">OpenStreetMap</a> contributors'});\n      tiles.on(\"tileerror\",()=>{if(generation!==mapGeneration)return;note.textContent=\"Basiskarte teilweise nicht verfügbar. Routendaten: TomTom.\";});\n      tiles.addTo(activeMap);\n      const line=L.polyline(coords,{color:\"#1769aa\",weight:5}).addTo(activeMap);\n      const sections=route.trafficSections;\n      const segments=trafficSegments(sections,coords.length);\n      for(const s of segments){\n        const source=sections.find(x=>x && x.sectionType===\"TRAFFIC\" && x.startPointIndex===s.start && x.endPointIndex===s.end && x.magnitudeOfDelay===s.severity);\n        L.polyline(coords.slice(s.start,s.end+1),{color:(s.severity===4||s.severity===0)?\"#8055a0\":s.severity===3?\"#b91c1c\":\"#d97706\",weight:6}).addTo(activeMap).bindTooltip(trafficDelayLabel(source?.delayInSeconds),{sticky:true});\n      }\n      document.getElementById(\"route-map-traffic\").textContent=(segments.length?\"Blau: Route · Orange: Verzögerung · Rot: schwere Verzögerung · Violett: unbekannter Schweregrad oder unbestimmte Verzögerung\":\"Blau: Route. Keine darstellbaren Verkehrsstörungen; keine Aussage über freie Fahrt.\");\n      L.circleMarker(coords[0],{radius:8,color:\"#1769aa\",fillOpacity:1}).addTo(activeMap).bindTooltip(returning?\"Hochheim\":\"Start\",{permanent:true,direction:\"top\"});\n      L.circleMarker(coords[coords.length-1],{radius:8,color:\"#23834a\",fillOpacity:1}).addTo(activeMap).bindTooltip(returning?\"Mommenheim\":\"Hochheim\",{permanent:true,direction:\"top\"});\n      const fit=()=>activeMap?.fitBounds(line.getBounds(),{padding:[24,24],maxZoom:16});\n      fit(); reset.disabled=false; reset.onclick=fit;\n    }catch(error){if(generation===mapGeneration){if(activeMap){activeMap.remove();activeMap=null;}note.textContent=\"Karte nicht verfügbar. Die bereits berechneten Verbindungsergebnisse bleiben unverändert.\";}}\n  };\n  if(panel.open)panel.ontoggle();\n}\nasync function checkConnection() {\n  if(checkButton.disabled)return;\n  stopCountdown();\n  clearRouteMap();\n  const buffer=normalizeBuffer(bufferInput.value);\n  const requestedArrival = arrivalInput.value;\n\n  if (!requestedArrival) {\n    statusBox.innerHTML =\n      '<div class=\"bad\">Bitte zuerst eine Ankunftszeit auswählen.</div>';\n    return;\n  }\n\n  checkButton.disabled = true;\n  bufferInput.disabled = true;\n  arrivalInput.disabled = true;\n  statusBox.innerHTML =\n    '<p>⏳ RMV-Abfahrten und TomTom-Fahrzeit werden geprüft …</p>';\n\n  try {\n    const deadline=Date.now()+TOTAL_TIMEOUT_MS;\n    const target = targetDateFor(requestedArrival);\n    const searchStart = addMinutes(target,-SEARCH_WINDOW_MINUTES);\n    const start = dateAndTime(searchStart);\n\n    const [board,routeData] = await Promise.all([\n      getJson(\"/rmv-departures\",{\n        date:start.date,\n        time:start.time,\n        duration:SEARCH_WINDOW_MINUTES\n      },deadline),\n      getJson(\"/tomtom-route\",{},deadline).catch(()=>null)\n    ]);\n\n    const route = routeData?.route || {};\n    const driveSeconds = Number(route.travelTimeSeconds);\n\n    const driveMinutes = Number.isFinite(driveSeconds) && driveSeconds > 0 ? Math.ceil(driveSeconds / 60) : null;\n    if(!Array.isArray(board.result?.Departure))throw new Error(\"Ungültige RMV-Abfahrtsdaten\");\n    const selection=selectCandidates(board.result.Departure,target.getTime(),Date.now(),null,buffer);\n    const candidates=selection.candidates;\n\n    statusBox.innerHTML =\n      `<p>⏳ ${candidates.length} mögliche Zugfahrten werden geprüft …</p>`;\n\n    const journeys = await mapWithLimit(candidates,4,async item => {\n      const line = getLine(item);\n      const time = String(item.time).slice(0,5);\n      const journeyDate = item.date || start.date;\n\n      const result = await getJson(\"/rmv-journey\",{\n        date:journeyDate,\n        time,\n        line,\n        journeyToken:item.journeyToken\n      },deadline);\n\n      return classifyDetail(result);\n    });\n\n    const failed=journeys.filter(j=>j && j._error).length;\n    let incomplete=failed+selection.missing+selection.truncated>0;\n    const valid = journeys.filter(j=>j && !j._error && !j._excluded)\n      .map(j=>assessJourney(j,target.getTime(),Date.now(),null,buffer))\n      .filter(Boolean).sort((a,b)=>b._dep-a._dep);\n\n    const unique = [];\n    const seen = new Set();\n\n    for (const j of valid) {\n      const key =\n        `${j.line}|${j.departure?.scheduledDate}|${j.departure?.scheduled}|${j.arrival?.scheduledDate}|${j.arrival?.scheduled}`;\n      if (!seen.has(key)) {\n        seen.add(key);\n        unique.push(j);\n      }\n    }\n\n    const stats=searchStats(journeys,selection,valid,unique);\n    const forecastCache=new Map();\n    const planned=await mapWithLimit(unique.slice(0,FORECAST_LIMIT),2,async j=>{\n      const arrival=forecastArrival(j,buffer);\n      if(arrival<=Date.now())return {...j,_reachable:false};\n      try{\n        if(!forecastCache.has(arrival))forecastCache.set(arrival,forecastRequest(()=>getJson(\"/tomtom-route\",{forecastContract:\"0.7.7\",arriveAt:new Date(arrival).toISOString().replace(\".000Z\",\"Z\")},deadline),deadline));\n        return applyForecast(j,await forecastCache.get(arrival),arrival,Date.now());\n      }catch(e){return {...j,_forecastFailed:true,_forecastReason:e.message,_leave:null};}\n    });\n    const forecastFailed=planned.some(j=>j._forecastFailed||j._error);\n    const confirmedCount=unique.length;\n    const untested=Math.max(0,confirmedCount-FORECAST_LIMIT);\n    const displayed=planned.filter(j=>!j._error&&j._reachable!==false);\n    const recommendationAllowed=!incomplete;\n    unique.splice(0,unique.length,...displayed);\n    const bestIndex=forecastChoice(unique,incomplete,Date.now());\n    const checked=Date.now();\n    let html = `\n      <h2>Dein Pendel-Ergebnis</h2>\n      <div class=\"result-meta\">\n        Reisetag: ${esc(target.toLocaleDateString(\"de-DE\",{\n          timeZone:\"Europe/Berlin\",weekday:\"long\",day:\"2-digit\",month:\"2-digit\",year:\"numeric\"\n        }))}<br>\n        Wunsch-Ankunft: ${esc(requestedArrival)} Uhr<br>\n        Geprüft: S1, RE4 und RE14 · ${buffer} Minuten Gesamtpuffer in Hochheim\n      </div>`;\n\n    html += `<div class=\"result-meta\">Suchstatistik: ${stats.checked} Detailprüfungen · ${stats.excluded} ohne Frankfurt-Halt · ${stats.unsuitable} sonstige fachliche Ausschlüsse · ${stats.duplicates} Duplikate · ${stats.confirmed} bestätigt · ${stats.failed} technische Fehler · ${stats.missing} fehlende Fahrtdaten · ${stats.truncated} nicht geprüft.</div>`;\n    if(forecastFailed) html += '<div class=\"warn\">Verkehrsprognose teilweise fehlgeschlagen. Empfehlungen nur für erfolgreich prognostizierte Verbindungen; späteste erreichbare Verbindung möglicherweise nicht ermittelt.</div>';\n    if(untested) html += `<p class=\"small\">${untested} frühere Verbindungen ohne individuelle Prognose.</p>`;\n    if(incomplete) html += `<div class=\"warn\">Verbindungsprüfung unvollständig: ${failed} fehlgeschlagene Detailabfragen, ${selection.missing} fehlende Fahrtdaten, ${selection.truncated} nicht geprüfte Kandidaten. Keine Abfahrtsempfehlung.</div>`;\n    if (!unique.length) {\n      html += `\n        <div class=\"warn\">\n          ${incomplete ? \"Keine Verbindung konnte abschließend bestätigt werden. Bitte erneut prüfen.\" : \"Keine erreichbare Verbindung unter den geprüften Kandidaten gefunden. Weitere Kandidaten können ungeprüft sein.\"}\n        </div>`;\n    } else {\n      html += `\n        <div class=\"result-count\">\n          ${confirmedCount} bestätigte Zugverbindungen; ${unique.length} nach individueller Prognoseprüfung angezeigt.\n        </div>`;\n\n      let journeyHtml=\"\";\n      unique.slice(0,5).forEach((j,i) => {\n        journeyHtml += renderJourney(j,i===bestIndex && !forecastFailed,recommendationAllowed && j._forecast && selectableJourney(j,Date.now())?i:null,i===bestIndex);\n      });\n\n      const best = unique[bestIndex];\n      const trainDeparture = best?.departure?.actual || best?.departure?.scheduled;\n\n      if (trainDeparture && best._forecast && recommendationAllowed) {\n        html = `<div id=\"departure-recommendation\" aria-live=\"polite\">${renderDeparture(best,best._route,Math.ceil(best._route.travelTimeSeconds/60),Date.now(),buffer,target.getTime(),checked)}</div>` + html;\n        html += `<details class=\"card map-panel\" id=\"route-map-panel\"><summary>Autoroute auf der Karte anzeigen</summary><p class=\"small\" id=\"route-map-note\">Routendaten: TomTom. Beim Öffnen werden externe Kartendienste geladen.</p><p id=\"route-map-summary\"></p><div id=\"route-map\" aria-label=\"Autoroute nach Hochheim\"></div><p class=\"small\" id=\"route-map-traffic\"></p><button type=\"button\" id=\"route-map-reset\" disabled>Kartenausschnitt zurücksetzen</button></details>`;\n      }\n      html += `<details class=\"alternatives card\"${bestIndex<0?\" open\":\"\"}><summary>Zugverbindungen und Alternativen (${unique.length})</summary>${journeyHtml}</details>`;\n    }\n\n    if (driveMinutes===null && !unique.some(j=>j._forecast)) html += '<div class=\"warn\">Keine gültige Autofahrzeit. Zugliste ohne bestätigte Erreichbarkeit; keine Abfahrtsempfehlung.</div>';\n    html += `\n      <p class=\"small section\">\n        Version ${APP_VERSION} · Datenquelle: RMV · Abruf:\n        ${esc(new Date().toLocaleTimeString(\"de-DE\"))}<br>\n        Aktuelle TomTom-Referenzfahrzeit: ${driveMinutes===null ? \"nicht verfügbar\" : driveMinutes+\" Minuten\"}.\n        Die Verkehrslage kann sich bis zur Abfahrt ändern.\n      </p>`;\n\n    statusBox.innerHTML = html;\n    const recommendation=document.getElementById(\"departure-recommendation\");\n    if(recommendation){\n      startCountdown(unique[bestIndex]._leave,checked);\n      const buttons=Array.from(statusBox.querySelectorAll(\".journey-select\"));\n      buttons.forEach(button=>button.addEventListener(\"click\",()=>{\n        const index=Number(button.dataset.journeyIndex);\n        const chosen=unique.slice(0,5)[index];\n        if(!chosen||!chosen._forecast)return;\n        if(!selectableJourney(chosen,Date.now())){button.textContent=\"Abfahrtszeit überschritten – erneut prüfen\";button.disabled=true;return;}\n        buttons.forEach(b=>{const active=b===button;b.setAttribute(\"aria-pressed\",String(active));b.textContent=active?\"Ausgewählt\":\"Verbindung auswählen\";b.closest(\"article\").classList.toggle(\"best\",active);});\n        recommendation.innerHTML=renderDeparture(chosen,chosen._route,Math.ceil(chosen._route.travelTimeSeconds/60),Date.now(),buffer,target.getTime(),checked);\n        startCountdown(chosen._leave,checked);\n        clearRouteMap();\n        attachRouteMap(chosen._route);\n      }));\n    }\n    try { if(unique[bestIndex]?._route)attachRouteMap(unique[bestIndex]._route); } catch (_) { /* Karte ist optional. */ }\n\n  } catch(error) {\n    statusBox.innerHTML = `\n      <div class=\"bad\">\n        ❌ Die Verbindungen konnten nicht geladen werden.<br>\n        ${esc(error.message)}\n      </div>`;\n  } finally {\n    checkButton.disabled = false;\n    bufferInput.disabled = false;\n    arrivalInput.disabled = false;\n  }\n}\n\n\nconst byId=id=>document.getElementById(id);\nconst returnControls=[\"returnMode\",\"returnTime\",\"accessBuffer\",\"transferBuffer\",\"returnBuffer\"].map(byId);\nfunction bounded(value,min,max,fallback){const n=Number(value);return value!==\"\"&&Number.isInteger(n)&&n>=min&&n<=max?n:fallback;}\nfor(const el of returnControls){try{const v=localStorage.getItem(\"return.\"+el.id);if(v!==null)el.value=v;}catch(_){}}\nfunction returnModeChanged(){byId(\"returnPlan\").hidden=byId(\"returnMode\").value!==\"plan\";byId(\"returnCheck\").textContent=byId(\"returnPlan\").hidden?\"Jetzt nach Hause\":\"Rückfahrt prüfen\";}\nreturnModeChanged();\nfor(const el of returnControls)el.addEventListener(\"change\",()=>{try{localStorage.setItem(\"return.\"+el.id,el.value);}catch(_){}returnModeChanged();stopCountdown();clearRouteMap();statusBox.textContent=\"Einstellungen geändert. Bitte erneut prüfen.\";});\nfunction switchDirection(back){\n if(checkButton.disabled||byId(\"returnCheck\").disabled)return;\n stopCountdown();clearRouteMap();byId(\"outboundSettings\").hidden=back;byId(\"returnSettings\").hidden=!back;\n byId(\"outboundTab\").setAttribute(\"aria-pressed\",String(!back));byId(\"returnTab\").setAttribute(\"aria-pressed\",String(back));statusBox.textContent=\"Bereit für deinen Pendel-Check.\";\n}\nbyId(\"outboundTab\").onclick=()=>switchDirection(false);byId(\"returnTab\").onclick=()=>switchDirection(true);\nfunction assessReturn(j,earliest,now){\n if(!j?.routeValidation?.hochheimFoundAfterFrankfurt||j.explicitlyUnavailable||j.boardingAllowed===false||j.alightingAllowed===false||Object.entries(j.cancellation||{}).some(([k,v])=>k!==\"partCancelled\"&&v===true))return null;\n const dep=berlinStamp(j.departure.actualDate,j.departure.actual),plan=berlinStamp(j.departure.scheduledDate,j.departure.scheduled),arr=berlinStamp(j.arrival.actualDate,j.arrival.actual);\n if(![dep,plan,arr].every(Number.isFinite)||Math.min(dep,plan)<earliest||Math.min(dep,plan)<=now||arr<=dep)return null;\n return {...j,_dep:dep,_arr:arr,_cutoff:Math.min(dep,plan)};\n}\nfunction applyReturnForecast(j,data,start){\n const route=data?.route,dep=Date.parse(route?.departureTime),arr=Date.parse(route?.arrivalTime),duration=route?.travelTimeSeconds;\n if(data?.backendRelease!==\"0.7.7\"||data.direction!==\"return\"||data.routingMode!==\"departAt\"||Date.parse(data.requestedDeparture)!==start||![dep,arr,duration].every(Number.isFinite)||duration<=0||arr<=dep||Math.abs(dep-start)>60000||Math.abs(arr-dep-duration*1000)>60000)throw Error(\"Ungültige Rückfahrtprognose\");\n return {...j,_carStart:start,_home:Math.ceil(Math.max(arr,start+duration*1000,start+arr-dep)/60000)*60000,_route:route};\n}\nfunction returnTime(ms){const p=dateAndTime(new Date(ms));return germanDate(p.date)+\" · \"+p.time+\" Uhr\";}\nfunction returnCountdownState(j,access,nowMode,checked,now){\n const cutoff=j._cutoff-access*60000,left=cutoff-now;\n if(left<=0)return {state:\"expired\",label:\"Nicht mehr sicher erreichbar – erneut prüfen\"};\n if(dateAndTime(new Date(j._start)).date!==dateAndTime(new Date(now)).date)return {state:\"future\",label:\"Countdown am Reisetag verfügbar.\"};\n return {state:\"active\",label:(left<60000?\"Jetzt aufbrechen\":\"Aufbruch in \"+Math.floor(left/60000)+\" Min.\")+(now-checked>300000?\" · Daten älter als 5 Min., bitte aktualisieren.\":\"\")};\n}\nfunction returnSelection(j){return {html:renderReturn(j),route:j._route};}\nfunction returnCompactTime(ms,base){\n const p=dateAndTime(new Date(ms));\n return esc(p.time)+\" Uhr\"+(p.date!==base?' <small class=\"return-date\">'+esc(germanDate(p.date))+'</small>':\"\");\n}\nfunction renderReturn(j){\n const base=dateAndTime(new Date(j._home)).date;\n const status=j.departure.delayMinutes==null&&j.arrival.delayMinutes==null?\"Fahrplandaten · Noch keine Echtzeitprognose\":\"Abfahrt: \"+delayText(j.departure.delayMinutes)+\" · Ankunft: \"+delayText(j.arrival.delayMinutes);\n const station=j.departure.stationType===\"Frankfurt Hbf tief\"||String(j.departure.stationId)===\"3007010\"||/hauptbahnhof tief|hbf tief/i.test(j.departure.station||\"\")?\"Frankfurt Hbf tief\":\"Frankfurt Hbf\";\n const stop=(label,ms,name,data)=>'<div class=\"return-stop\"><small>'+label+'</small><strong class=\"return-clock\">'+returnCompactTime(ms,base)+'</strong><span>'+esc(name)+'</span><span class=\"return-platform\">Gleis '+esc(data.platform||\"–\")+'</span>'+(data.platformChanged?'<small>Gleisänderung</small>':'')+'</div>';\n return '<section class=\"cockpit\"><div>Voraussichtlich zu Hause</div><div class=\"time\" id=\"returnHome\">'+esc(dateAndTime(new Date(j._home)).time)+' Uhr</div><div>'+esc(germanDate(base))+'</div><div id=\"returnCountdown\"></div></section><section class=\"card return-journey\"><h2>Dein Heimweg</h2><div class=\"return-leg\"><div>🚇 '+esc(j.subway.line)+' · Willy-Brandt-Platz<small>Abfahrt '+returnCompactTime(j._start,base)+' · Hbf an '+returnCompactTime(j.subway.arrival.actualMs,base)+'</small><small>'+esc(j.subway.departure.source===\"realtime\"&&j.subway.arrival.source===\"realtime\"?\"Echtzeit\":\"Fahrplanzeiten – Echtzeitdaten teilweise oder vollständig nicht verfügbar\")+'</small></div></div><section class=\"rail-highlight\"><div class=\"return-rail-head\"><strong class=\"line\">🚆 '+esc(j.line)+'</strong><small>'+Math.ceil((j._arr-j._dep)/60000)+' Min. Zugfahrt</small></div><div class=\"return-rail-times\">'+stop(\"Abfahrt\",j._dep,station,j.departure)+'<span aria-hidden=\"true\" class=\"return-arrow\">→</span>'+stop(\"Ankunft\",j._arr,\"Hochheim\",j.arrival)+'</div><div class=\"return-status\">'+esc(status)+'</div></section><div class=\"return-leg\"><div>🚗 Autoabfahrt<small>'+Math.ceil((j._carStart-j._arr)/60000)+' Min. Übergang zum Auto</small></div><strong>'+returnCompactTime(j._carStart,base)+'</strong></div><div class=\"return-leg\"><div>🏠 Ankunft zu Hause<small>Autofahrt ca. '+routeDriveMinutes(j._route)+' Min.</small></div><strong>'+returnCompactTime(j._home,base)+'</strong></div><div class=\"return-total\">Gesamt ab U-Bahn-Abfahrt: '+Math.ceil((j._home-j._start)/60000)+' Min.</div></section>';\n}\nfunction renderReturnAlternative(j,i){\n const base=dateAndTime(new Date(j._home)).date;\n return '<button class=\"return-alternative\" type=\"button\" data-return-index=\"'+i+'\"><span><strong>'+esc(j.subway.line+' → '+j.line)+'</strong><small>'+esc(germanDate(base))+'</small><small>U-Bahn ab '+returnCompactTime(j._start,base)+'</small></span><span><small>Zug ab</small><strong>'+returnCompactTime(j._dep,base)+'</strong></span><span><small>Zu Hause</small><strong>'+returnCompactTime(j._home,base)+'</strong></span></button>';\n}\nfunction returnWindows(earliest){\n const start=Math.floor(earliest/60000)*60000;\n return [\"3000010\",\"3007010\"].flatMap(station=>[0,30,60].map(offset=>({station,start:start+offset*60000,duration:30})));\n}\nasync function loadReturnBoard(w,deadline,load=getJson){\n try{\n const data=await load(\"/rmv-departures\",{...dateAndTime(new Date(w.start)),duration:w.duration,direction:\"return\",station:w.station,compact:true},deadline);\n if(data.backendRelease!==\"0.7.7\"||!Array.isArray(data.result?.Departure)||!Number.isInteger(data.rawCount)||data.rawCount<data.result.Departure.length||data.limitReached!==(data.rawCount>=100))throw Error(\"Ungültige kompakte Stationsantwort\");\n if(data.limitReached&&w.duration>10){\n const first=Math.floor(w.duration/2);\n const a=await loadReturnBoard({...w,duration:first},deadline,load);\n const b=await loadReturnBoard({...w,start:w.start+first*60000,duration:w.duration-first},deadline,load);\n return [...a,...b];\n }\n return [{...w,data}];\n }catch(e){return [{...w,_error:e.message}];}\n}\nfunction returnBoardStats(boards){\n return boards.map(b=>b.station+\" \"+dateAndTime(new Date(b.start)).time+\": \"+(b._error|| (b.data.rawCount+\" roh / \"+b.data.result.Departure.length+\" relevant\"+(b.data.limitReached?\" (Limit)\":\"\")))).join(\", \");\n}\nfunction selectReturnCandidates(boards,earliest){\n let incomplete=boards.some(b=>b._error||!Array.isArray(b.data?.result?.Departure)||b.data.limitReached===true||b.data.result.Departure.length>=100),candidates=[];\n const boardSeen=new Set();let duplicates=0;\n for(const b of boards){const rows=b.data?.result?.Departure;if(!Array.isArray(rows))continue;for(const item of rows){if(!LINES.has(getLine(item))||item.cancelled===true||item.cancelled===\"true\")continue;\n const station=String(item.stopExtId??\"\"),ref=item.JourneyDetailRef?.ref;\n const dep=berlinStamp(item.date,String(item.time||\"\").slice(0,5));if(!Number.isFinite(dep)||!item.journeyToken||!ref||![\"3000010\",\"3007010\"].includes(station)){incomplete=true;continue;}const actual=item.rtTime?berlinStamp(item.rtDate,String(item.rtTime).slice(0,5)):dep;if(!Number.isFinite(actual)){incomplete=true;continue;}if(Math.min(dep,actual)<earliest)continue;\n const key=JSON.stringify([ref,station,item.date,item.time,item.rtDate,item.rtTime]);if(boardSeen.has(key)){duplicates++;continue;}boardSeen.add(key);candidates.push({item,station,dep});}}\n candidates.sort((a,b)=>a.dep-b.dep);if(candidates.length>MAX_DETAIL_REQUESTS)incomplete=true;\n return {incomplete,candidates,duplicates};\n}\nfunction railIdentity(j){\n  const clean=v=>typeof v===\"string\"||typeof v===\"number\"?String(v).trim():\"\";\n  const number=clean(j.productNumber),match=clean(j.rmvMatchId),operator=clean(j.operator);\n  return JSON.stringify([j.line,operator,number,match,j.departure?.scheduledDate??null,j.departure?.scheduled??j._dep,j.arrival?.scheduledDate??null,j.arrival?.scheduled??j._arr]);\n}\nfunction subwayWindowStarts(start, latestCutoff, transferMinutes){\n  if(![start,latestCutoff,transferMinutes].every(Number.isFinite))throw Error(\"INVALID_SUBWAY_HORIZON\");\n  const end=latestCutoff-transferMinutes*60000, starts=[];\n  for(let t=start+29*60000;t<=end;t+=29*60000){\n    if(starts.length>=4)throw Error(\"U-Bahn-Suchhorizont überschreitet Abfragelimit\");\n    starts.push(t);\n  }\n  return starts;\n}\n\nfunction optimizeReturnChains(subways, rails, {earliest, now, accessMinutes=0, transferMinutes=10, incomplete=false}={}) {\n  if(!Array.isArray(subways)||!Array.isArray(rails)||![earliest,now].every(Number.isFinite)||\n     ![accessMinutes,transferMinutes].every(n=>Number.isInteger(n)&&n>=0&&n<=60))throw Error(\"INVALID_CHAIN_INPUT\");\n  const ready=Math.max(earliest,now+accessMinutes*60000), choices=[];\n  let invalid=0;\n  for(const u of subways){\n    if(![\"U4\",\"U5\"].includes(u?.line))continue;\n    const plan=u.departure?.scheduledMs,dep=u.departure?.actualMs,arr=u.arrival?.actualMs;\n    if(![plan,dep,arr].every(Number.isFinite)||arr<=dep){invalid++;continue;}\n    const cutoff=Math.min(plan,dep);\n    if(cutoff<ready)continue;\n    for(const j of rails){\n      if(![\"S1\",\"RE4\",\"RE14\"].includes(j?.line))continue;\n      if(![j._dep,j._arr,j._cutoff,j._carStart,j._home].every(Number.isFinite)||\n         j._cutoff>j._dep||j._arr<=j._dep||j._carStart<j._arr||j._home<=j._carStart){invalid++;continue;}\n      if(arr+transferMinutes*60000>j._cutoff)continue;\n      choices.push({...j,subway:u,_railCutoff:j._cutoff,_cutoff:cutoff,_start:dep,_transferMinutes:transferMinutes});\n    }\n  }\n  choices.sort((a,b)=>a._home-b._home||b._cutoff-a._cutoff||a._arr-b._arr||a.subway.line.localeCompare(b.subway.line)||a.line.localeCompare(b.line));\n  const seen=new Set();\n  return {choices:choices.filter(j=>{const key=railIdentity(j);if(seen.has(key))return false;seen.add(key);return true;}),incomplete:incomplete||invalid>0,invalid};\n}\nasync function checkReturn(){\n const button=byId(\"returnCheck\");if(button.disabled)return;button.disabled=true;returnControls.forEach(e=>e.disabled=true);stopCountdown();clearRouteMap();\n const nowMode=byId(\"returnMode\").value===\"now\",access=bounded(byId(\"accessBuffer\").value,0,60,10),buffer=bounded(byId(\"returnBuffer\").value,5,30,5);\n byId(\"accessBuffer\").value=access;byId(\"returnBuffer\").value=buffer;\n statusBox.textContent=\"Rückfahrt wird geprüft …\";\n try{\n const now=Date.now(),earliest=nowMode?now+access*60000:targetDateFor(byId(\"returnTime\").value).getTime(),start=dateAndTime(new Date(earliest)),deadline=now+TOTAL_TIMEOUT_MS;\n const transfer=bounded(byId(\"transferBuffer\").value,0,60,10);byId(\"transferBuffer\").value=transfer;\n const subway=await getJson(\"/rmv-subway\",start,deadline);\n if(subway.version!==\"0.7.8-f55-dev1\"||!Array.isArray(subway.connections)||typeof subway.incomplete!==\"boolean\")throw Error(\"U-Bahn-Daten ungültig\");\n let subwayPartial=subway.incomplete;\n const eligible=subway.connections.filter(u=>[\"U4\",\"U5\"].includes(u.line)&&Number.isFinite(u.arrival?.actualMs)&&Math.min(u.departure?.scheduledMs,u.departure?.actualMs)>=earliest);\n if(!eligible.length){statusBox.textContent=subwayPartial?\"U-Bahn-Daten unvollständig: keine geeignete bestätigte Verbindung verfügbar.\":\"Keine geeignete U-Bahn ab Willy-Brandt-Platz gefunden.\";return;}\n const railEarliest=Math.min(...eligible.map(u=>u.arrival.actualMs))+transfer*60000;\n const windows=returnWindows(railEarliest);\n const boards=(await mapWithLimit(windows,2,async w=>loadReturnBoard(w,deadline))).flat();\n let {incomplete,candidates,duplicates}=selectReturnCandidates(boards,railEarliest);\n const details=await mapWithLimit(candidates.slice(0,MAX_DETAIL_REQUESTS),4,async ({item,station})=>{\n const d=await getJson(\"/rmv-journey\",{date:item.date,time:item.time.slice(0,5),line:getLine(item),journeyToken:item.journeyToken,direction:\"return\",station},deadline);\n if(d.status===\"success\"&&d.journey?.routeValidation?.hochheimFoundAfterFrankfurt)return assessReturn(d.journey,railEarliest,Date.now());\n if(d.status===\"Fahrtverlauf erhalten, Zielhalt nicht eindeutig gefunden\"&&d.frankfurtFound===true&&d.hochheimFound===false&&Number.isInteger(d.stopsFound)&&d.stopsFound>0)return null;throw Error(\"Fahrtdetails nicht bestätigt\");\n });\n incomplete ||=details.some(d=>d?._error);\n const seen=new Set(),valid=details.filter(d=>d&&!d._error).sort((a,b)=>a._arr-b._arr).filter(j=>{const key=railIdentity(j);if(seen.has(key))return false;seen.add(key);return true;});\n const initialStart=Math.floor(earliest/60000)*60000;\n const extra=valid.length?subwayWindowStarts(initialStart,Math.max(...valid.map(j=>j._cutoff)),transfer):[];\n const more=await mapWithLimit(extra,2,async t=>{\n   const d=await getJson(\"/rmv-subway\",dateAndTime(new Date(t)),deadline);\n   if(typeof d.incomplete!==\"boolean\"||!Array.isArray(d.connections))throw Error(\"U-Bahn-Daten ungültig\");\n   return d;\n });\n subwayPartial ||= more.some(x=>x?._error||!Array.isArray(x?.connections)||x.incomplete!==false);\n const feederSeen=new Map();\n const conflicts=new Set();\n for(const u of [...eligible,...more.flatMap(x=>Array.isArray(x?.connections)?x.connections:[])]){\n   const key=JSON.stringify([u.line,u.departure?.scheduledMs,u.arrival?.scheduledMs]);\n   const old=feederSeen.get(key);\n   if(old&&(old.departure.actualMs!==u.departure.actualMs||old.arrival.actualMs!==u.arrival.actualMs)){conflicts.add(key);subwayPartial=true;}\n   feederSeen.set(key,u);\n }\n const feeders=[...feederSeen].filter(([key])=>!conflicts.has(key)).map(([,u])=>u);\n const feasible=valid.filter(j=>feeders.some(u=>[\"U4\",\"U5\"].includes(u.line)&&Math.min(u.departure?.scheduledMs,u.departure?.actualMs)>=earliest&&u.arrival?.actualMs+transfer*60000<=j._cutoff));\n const forecasts=await mapWithLimit(feasible.slice(0,FORECAST_LIMIT),2,async j=>{const start=j._arr+buffer*60000;return applyReturnForecast(j,await forecastRequest(()=>getJson(\"/tomtom-route\",{direction:\"return\",departAt:new Date(start).toISOString().replace(\".000Z\",\"Z\")},deadline),deadline),start);});\n const checked=Date.now(),ranked=optimizeReturnChains(feeders,forecasts.filter(j=>!j._error),{earliest,now:checked,accessMinutes:access,transferMinutes:transfer,incomplete});const choices=ranked.choices;incomplete=ranked.incomplete;\n const partial=subwayPartial||incomplete||forecasts.some(j=>j._error)||feasible.length>FORECAST_LIMIT;\n if(!choices.length||incomplete){statusBox.textContent=\"Keine verlässliche Rückfahrtempfehlung. \"+(incomplete?\"Zugdaten unvollständig. \":\"\")+(subwayPartial?\"U-Bahn-Suchabdeckung unvollständig. \":\"\")+\"Abfragen: \"+returnBoardStats(boards)+\" · Kandidaten: \"+candidates.length+\" · Duplikate: \"+duplicates+\" · Detailfehler: \"+details.filter(d=>d?._error).length+\" · Prognosefehler: \"+forecasts.filter(j=>j._error).length+\". Bitte erneut prüfen.\";return;}\n statusBox.innerHTML='<div id=\"returnRecommendation\"></div>'+(partial?'<div class=\"warn\">Nur unter erfolgreich geprüften Verbindungen bewertet; weitere Verbindungen oder Prognosen fehlen. Keine vollständige Optimierung.</div>':'')+'<details class=\"card\"><summary>Alternative Zugverbindungen</summary>'+choices.map(renderReturnAlternative).join(\"\")+'</details><details class=\"card map-panel\" id=\"route-map-panel\"><summary>Autoroute nach Hause</summary><p id=\"route-map-note\">Routendaten: TomTom</p><p id=\"route-map-summary\"></p><div id=\"route-map\"></div><p id=\"route-map-traffic\"></p><button id=\"route-map-reset\" disabled>Kartenausschnitt zurücksetzen</button></details><p class=\"small\">Version '+APP_VERSION+' · Abruf '+esc(returnTime(checked))+'</p><p class=\"small\">'+esc(returnBoardStats(boards)+' · Kandidaten: '+candidates.length+' · Duplikate: '+duplicates)+'</p>';\n function choose(j){if(!j||j._cutoff<=Date.now()+access*60000){statusBox.textContent=\"Verbindung nicht mehr sicher erreichbar. Bitte erneut prüfen.\";stopCountdown();clearRouteMap();return;}stopCountdown();clearRouteMap();const selected=returnSelection(j);byId(\"returnRecommendation\").innerHTML=selected.html;statusBox.querySelectorAll(\"[data-return-index]\").forEach(b=>{const active=choices[Number(b.dataset.returnIndex)]===j;b.setAttribute(\"aria-pressed\",String(active));b.style.outline=active?\"3px solid #163f38\":\"\";});attachRouteMap(selected.route,true);\n const tick=()=>{const el=byId(\"returnCountdown\");if(!el){stopCountdown();return;}const c=returnCountdownState(j,access,nowMode,checked,Date.now());el.textContent=c.label;if(c.state===\"expired\"){byId(\"returnHome\").textContent=\"Erneut prüfen\";stopCountdown();}};countdownTimer=setInterval(tick,1000);tick();}\n statusBox.querySelectorAll(\"[data-return-index]\").forEach(b=>b.onclick=()=>choose(choices[Number(b.dataset.returnIndex)]));choose(choices[0]);\n }catch(e){statusBox.textContent=\"Rückfahrt konnte nicht geladen werden: \"+e.message;}finally{button.disabled=false;returnControls.forEach(e=>e.disabled=false);}\n}\nbyId(\"returnCheck\").onclick=checkReturn;\n\ncheckButton.addEventListener(\"click\",checkConnection);\n})();\n</script>\n</body>\n</html>\n";
