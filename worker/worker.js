
const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type"
};

const RMV_API_BASE = "https://www.rmv.de/hapi";

const TOMTOM_API_BASE = "https://api.tomtom.com";

const VERSION = "0.7.3";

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
    headers: corsHeaders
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
        version: VERSION
      });
    }

    // ==================================================
    // TomTom Routing API
    // ==================================================

    if (url.pathname === "/tomtom-route") {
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

        const originResponse = await fetch(originUrl);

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

        const locations =
          origin.position.lat + "," + origin.position.lon + ":" +
          destination.lat + "," + destination.lon;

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

        const routeResponse = await fetch(routeUrl);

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

        const points = (route.legs || []).flatMap(leg =>
          (leg.points || []).map(point => ({
            lat: point.latitude,
            lon: point.longitude
          }))
        );

        return json({
          status: "TomTom-Routenberechnung erfolgreich",
          service: "calculateRoute",
          version: VERSION,
          trafficEnabled: true,

          origin: {
            query: originQuery,
            address: origin.address?.freeformAddress || originQuery,
            position: origin.position
          },

          destination: {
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
        return json({
          status: "TomTom-Routenabfrage fehlgeschlagen",
          details: error.message,
          version: VERSION
        }, 502);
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

          const response = await fetch(rmvUrl);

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
          rmvUrl.searchParams.set("id", STATIONS.hochheimRMV);
          rmvUrl.searchParams.set("date", requestedDate);
          rmvUrl.searchParams.set("time", requestedTime);
          rmvUrl.searchParams.set("duration", String(duration));
          rmvUrl.searchParams.set("maxJourneys", "100");
          rmvUrl.searchParams.set("rtMode", "SERVER_DEFAULT");
          rmvUrl.searchParams.set("format", "json");

          const response = await fetch(rmvUrl);

          if (!response.ok) {
            return json({
              status: "RMV-Abfrage fehlgeschlagen",
              httpStatus: response.status,
              version: VERSION
            }, 502);
          }

          const original = await response.json();

          return json({
            status: "RMV-Abfahrtsabfrage erfolgreich",
            service: "departureBoard",
            station: "Hochheim (Main) Bf",
            stationId: STATIONS.hochheimRMV,
            requestedDate,
            requestedTime,
            durationMinutes: duration,
            realtimeMode: "SERVER_DEFAULT",
            version: VERSION,
            result: repairObjectStrings(original)
          });
        }

        // ----------------------------------------------
        // RMV Fahrtdetail
        // ----------------------------------------------

        if (url.pathname === "/rmv-journey") {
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

          function getDepartureLine(item) {
            return (
              item.ProductAtStop?.name ||
              item.ProductAtStop?.product?.name ||
              item.product?.name ||
              item.line?.name ||
              ""
            ).toUpperCase().replace(/\s/g, "");
          }

          const departureUrl =
            new URL(`${RMV_API_BASE}/departureBoard`);

          departureUrl.searchParams.set("accessId", env.RMV_ACCESS_ID);
          departureUrl.searchParams.set("id", STATIONS.hochheimRMV);
          departureUrl.searchParams.set("date", date);
          departureUrl.searchParams.set("time", time);
          departureUrl.searchParams.set("duration", "30");
          departureUrl.searchParams.set("maxJourneys", "100");
          departureUrl.searchParams.set("rtMode", "SERVER_DEFAULT");
          departureUrl.searchParams.set("format", "json");

          const departureResponse = await fetch(departureUrl);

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
              station: "Hochheim (Main) Bf",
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

          const selected = matches[0];
          const journeyRef = selected.JourneyDetailRef.ref;

          const journeyUrl =
            new URL(`${RMV_API_BASE}/journeyDetail`);

          journeyUrl.searchParams.set("accessId", env.RMV_ACCESS_ID);
          journeyUrl.searchParams.set("id", journeyRef);
          journeyUrl.searchParams.set("date", date);
          journeyUrl.searchParams.set("format", "json");

          const journeyResponse = await fetch(journeyUrl);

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

          const hochheimIndex = stops.findIndex(stop =>
            String(stop.extId) === STATIONS.hochheimRMV
          );

          const frankfurtIndex = stops.findIndex((stop, index) =>
            hochheimIndex !== -1 &&
            index > hochheimIndex &&
            ["3000010", "3007010"].includes(String(stop.extId))
          );

          if (hochheimIndex === -1 || frankfurtIndex === -1) {
            return json({
              status: "Fahrtverlauf erhalten, Zielhalt nicht eindeutig gefunden",
              requestedDate: date,
              requestedTime: time,
              requestedLine: line,
              stopsFound: stops.length,
              hochheimFound: hochheimIndex !== -1,
              frankfurtFound: frankfurtIndex !== -1,
              rawJourneyOriginal: journeyOriginal,
              version: VERSION
            });
          }

          const hochheim = stops[hochheimIndex];
          const frankfurt = stops[frankfurtIndex];

          // HAFAS boarding/alighting restrictions are distinct from cancellations.
          const boardingAllowed = explicitFlag(hochheim.rtBoarding) ?? explicitFlag(hochheim.boarding);
          const alightingAllowed = explicitFlag(frankfurt.rtAlighting) ?? explicitFlag(frankfurt.alighting);
          const cancellation = {
            journeyCancelled: explicitFlag(selected.cancelled, journeyData.cancelled),
            departureCancelled: explicitFlag(hochheim.depCancelled, hochheim.cancelled),
            arrivalCancelled: explicitFlag(frankfurt.arrCancelled, frankfurt.cancelled),
            partCancelled: explicitFlag(selected.partCancelled, journeyData.partCancelled)
          };

          const departureScheduled =
            hochheim.depTime || selected.time || null;

          const departureRealtime =
            hochheim.rtDepTime || selected.rtTime || null;

          const arrivalScheduled = frankfurt.arrTime || null;
          const arrivalRealtime = frankfurt.rtArrTime || null;

          const depDates = eventDates(hochheim.depDate || selected.date, hochheim.rtDepTime ? hochheim.rtDepDate : selected.rtDate, departureRealtime);
          const arrDates = eventDates(frankfurt.arrDate, frankfurt.rtArrDate, arrivalRealtime);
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
            hochheim.rtDepTrack || selected.rtTrack || null;

          const departurePlatform =
            departurePlatformRealtime || hochheim.depTrack || null;

          const arrivalPlatformRealtime =
            frankfurt.rtArrTrack || null;

          const arrivalPlatform =
            arrivalPlatformRealtime || frankfurt.arrTrack || null;

          const departurePlatformChanged =
            !!departurePlatformRealtime &&
            !!hochheim.depTrack &&
            departurePlatformRealtime !== hochheim.depTrack;

          const arrivalPlatformChanged =
            !!arrivalPlatformRealtime &&
            !!frankfurt.arrTrack &&
            arrivalPlatformRealtime !== frankfurt.arrTrack;

          const routeStops = stops
            .slice(hochheimIndex, frankfurtIndex + 1)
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
            frankfurt.name || "Frankfurt (Main) Hbf";

          const isDeepStation =
            String(frankfurt.extId) === "3007010";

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
                frankfurtFoundAfterHochheim: true,
                hochheimIndex,
                frankfurtIndex,
                destinationStationId: frankfurt.extId || null
              },

              direction: fixMojibake(selected.direction || null),
              journeyStatus: selected.JourneyStatus || null,
              cancellation,
              boardingAllowed,
              alightingAllowed,
              explicitlyUnavailable: Object.values(cancellation).slice(0,3).includes(true) || boardingAllowed === false || alightingAllowed === false,
              prognosisType: selected.prognosisType || null,

              departure: {
                station: hochheim.name || "Hochheim (Main) Bf",
                ...depDates,
                scheduled: formatTime(departureScheduled),
                realtime: formatTime(departureRealtime),
                actual: formatTime(departureActual),
                delayMinutes: departureDelay,
                platformScheduled: hochheim.depTrack || null,
                platformRealtime: departurePlatformRealtime,
                platform: departurePlatform,
                platformChanged: departurePlatformChanged,
                realtimeAvailable: !!departureRealtime
              },

              arrival: {
                station: arrivalStationName,
                ...arrDates,
                stationId: frankfurt.extId || null,
                stationType: isDeepStation
                  ? "Frankfurt Hbf tief"
                  : "Frankfurt Hbf",

                scheduled: formatTime(arrivalScheduled),
                realtime: formatTime(arrivalRealtime),
                actual: formatTime(arrivalActual),
                delayMinutes: arrivalDelay,

                platformScheduled: frankfurt.arrTrack || null,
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
        return json({
          status: "RMV-Verbindung fehlgeschlagen",
          details: error.message,
          version: VERSION
        }, 502);
      }
    }

    return json({ error: "Endpoint nicht gefunden", version: VERSION }, 404);
  }
};
