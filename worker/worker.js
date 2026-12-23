
const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type"
};

const DB_API_BASE =
  "https://apis.deutschebahn.com/db-api-marketplace/apis/open-boards/v1";

const RMV_API_BASE = "https://www.rmv.de/hapi";

const TOMTOM_API_BASE = "https://api.tomtom.com";

const VERSION = "0.7.0";

const STATIONS = {
  hochheim: "8002872",
  hochheimRMV: "3006998",
  frankfurt: ["8000105", "8098105"]
};

// ==================================================
// Zeichencodierung
// ==================================================

function fixMojibake(value) {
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

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (request.method === "OPTIONS") {
      return new Response(null, { headers: corsHeaders });
    }

    const allowed = [
      "/health",
      "/departures",
      "/arrivals",
      "/diagnostics",
      "/connections",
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

          if (!/^\d{4}-\d{2}-\d{2}$/.test(requestedDate)) {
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

          if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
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

          const departureScheduled =
            hochheim.depTime || selected.time || null;

          const departureRealtime =
            hochheim.rtDepTime || selected.rtTime || null;

          const arrivalScheduled = frankfurt.arrTime || null;
          const arrivalRealtime = frankfurt.rtArrTime || null;

          const departureDelay = calculateDelay(
            departureScheduled,
            departureRealtime
          );

          const arrivalDelay = calculateDelay(
            arrivalScheduled,
            arrivalRealtime
          );

          const departureActual =
            departureRealtime || departureScheduled;

          const arrivalActual =
            arrivalRealtime || arrivalScheduled;

          const scheduledDuration = differenceMinutes(
            departureScheduled,
            arrivalScheduled
          );

          const realtimeDuration =
            departureRealtime && arrivalRealtime
              ? differenceMinutes(departureRealtime, arrivalRealtime)
              : null;

          const actualDuration =
            realtimeDuration !== null
              ? realtimeDuration
              : scheduledDuration;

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

              direction: selected.direction || null,
              journeyStatus: selected.JourneyStatus || null,
              prognosisType: selected.prognosisType || null,

              departure: {
                station: hochheim.name || "Hochheim (Main) Bf",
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

    // ==================================================
    // DB API
    // ==================================================

    if (!env.DB_CLIENT_ID || !env.DB_API_KEY) {
      return json({
        error: "DB-Zugangsdaten fehlen",
        version: VERSION
      }, 500);
    }

    const requestedTime =
      url.searchParams.get("timeStart") ||
      url.searchParams.get("arrivalTime") ||
      new Date().toISOString();

    if (Number.isNaN(Date.parse(requestedTime))) {
      return json({
        error: "Ungültige Zeitangabe",
        version: VERSION
      }, 400);
    }

    const timeStart = new Date(
      Date.parse(requestedTime) - 180 * 60 * 1000
    ).toISOString();

    const timeEnd = new Date(
      Date.parse(requestedTime) + 60 * 60 * 1000
    ).toISOString();

    async function fetchBoard(type, evaNumber) {
      const body = {
        stopPlaceOrStation: {
          evaNumbers: [evaNumber]
        },
        timeWindow: {
          timeStart,
          timeEnd
        },
        maxViaStops: 20,
        maxEntriesPerTransportType: 30,
        languages: ["deu"]
      };

      const response = await fetch(
        `${DB_API_BASE}/${type}`,
        {
          method: "POST",
          headers: {
            "DB-Client-Id": env.DB_CLIENT_ID,
            "DB-Api-Key": env.DB_API_KEY,
            "Content-Type": "application/json"
          },
          body: JSON.stringify(body)
        }
      );

      const text = await response.text();

      if (!response.ok) {
        throw new Error(
          `DB API Fehler ${type}, EVA ${evaNumber}: HTTP ${response.status} – ${text}`
        );
      }

      return JSON.parse(text);
    }

    function getItemTime(item) {
      return item.time || item.timeSchedule || null;
    }

    function getTimestamp(value) {
      return Date.parse(value || "");
    }

    function journeyData(item) {
      const transport = item.transport || {};
      const startTransport =
        item.journeyInfo?.transportAtStart || {};

      return {
        journeyId: item.journeyId || null,

        journeyNumber:
          transport.journeyNumber ??
          startTransport.journeyNumber ??
          item.journeyInfo?.headerJourneyNumber ??
          null,

        operationalJourneyNumber:
          transport.operationalJourneyNumber ??
          startTransport.operationalJourneyNumber ??
          null,

        administrationId:
          transport.administrationId ||
          startTransport.administrationId ||
          item.journeyInfo?.headerAdministrationId ||
          null,

        line:
          transport.line?.name ||
          startTransport.line?.name ||
          transport.journeyDescription ||
          startTransport.journeyDescription ||
          null,

        scheduledStartTime:
          item.journeyInfo?.scheduledStartTime || null,

        origin: item.journeyInfo?.origin?.evaNumber || null,
        destination: item.journeyInfo?.destination?.evaNumber || null,

        arrivalTime: getItemTime(item),
        evaNumber: item.evaNumber || null,
        cancelled: !!item.cancelled
      };
    }

    function arrivalKey(item) {
      return [
        item.journeyId || "",
        item.evaNumber || "",
        getItemTime(item) || ""
      ].join("|");
    }

    function getLine(item) {
      return String(journeyData(item).line || "")
        .toUpperCase()
        .replace(/\s/g, "");
    }

    function countLines(items) {
      const counts = {};

      for (const item of items) {
        const line = getLine(item) || "UNBEKANNT";
        counts[line] = (counts[line] || 0) + 1;
      }

      return counts;
    }

    function shortArrival(item) {
      const data = journeyData(item);

      return {
        journeyId: data.journeyId,
        evaNumber: data.evaNumber,
        line: data.line,
        journeyNumber: data.journeyNumber,
        operationalJourneyNumber: data.operationalJourneyNumber,
        arrivalTime: data.arrivalTime,
        scheduledStartTime: data.scheduledStartTime,
        origin: data.origin,
        destination: data.destination,
        cancelled: data.cancelled
      };
    }

    async function getArrivals() {
      const stationResults = await Promise.all(
        STATIONS.frankfurt.map(async eva => {
          const result = await fetchBoard("arrivals", eva);
          const items = result.arrivals || [];

          return {
            requestedEVA: eva,
            items,
            rawCount: items.length,
            uniqueCount: new Set(items.map(arrivalKey)).size,
            lineCounts: countLines(items),
            samples: items.slice(0, 15).map(shortArrival)
          };
        })
      );

      const first = new Set(
        stationResults[0].items.map(arrivalKey)
      );

      const second = new Set(
        stationResults[1].items.map(arrivalKey)
      );

      const commonKeys = [...first].filter(key => second.has(key));
      const onlyFirstKeys = [...first].filter(key => !second.has(key));
      const onlySecondKeys = [...second].filter(key => !first.has(key));

      const firstMap = new Map(
        stationResults[0].items.map(item => [arrivalKey(item), item])
      );

      const secondMap = new Map(
        stationResults[1].items.map(item => [arrivalKey(item), item])
      );

      const comparison = {
        station8000105: {
          rawCount: stationResults[0].rawCount,
          uniqueCount: stationResults[0].uniqueCount,
          lineCounts: stationResults[0].lineCounts,
          samples: stationResults[0].samples
        },

        station8098105: {
          rawCount: stationResults[1].rawCount,
          uniqueCount: stationResults[1].uniqueCount,
          lineCounts: stationResults[1].lineCounts,
          samples: stationResults[1].samples
        },

        comparison: {
          commonRecordCount: commonKeys.length,
          onlyIn8000105Count: onlyFirstKeys.length,
          onlyIn8098105Count: onlySecondKeys.length,

          onlyIn8000105: onlyFirstKeys
            .slice(0, 15)
            .map(key => shortArrival(firstMap.get(key))),

          onlyIn8098105: onlySecondKeys
            .slice(0, 15)
            .map(key => shortArrival(secondMap.get(key)))
        }
      };

      const rawArrivals =
        stationResults.flatMap(result => result.items);

      const seen = new Set();

      const arrivals = rawArrivals.filter(item => {
        const key = arrivalKey(item);
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      });

      return {
        arrivals,
        rawCount: rawArrivals.length,
        duplicateCount: rawArrivals.length - arrivals.length,
        stationComparison: comparison
      };
    }

    function goesViaFrankfurt(item) {
      const destination =
        item.transport?.direction?.stopPlaces || [];

      const via = item.transport?.via || [];
      const relevantIds = ["8000105", "8098105"];

      return (
        destination.some(stop =>
          relevantIds.includes(String(stop.evaNumber))
        ) ||
        via.some(stop =>
          relevantIds.includes(String(stop.evaNumber))
        )
      );
    }

    function createConnections(departures, arrivals) {
      const relevantDepartures = departures.filter(goesViaFrankfurt);
      const connections = [];

      for (const dep of relevantDepartures) {
        const depData = journeyData(dep);
        const depTime = getTimestamp(getItemTime(dep));

        const matches = arrivals.filter(arr => {
          const arrData = journeyData(arr);
          const arrTime = getTimestamp(getItemTime(arr));

          return (
            !!depData.journeyId &&
            depData.journeyId === arrData.journeyId &&
            Number.isFinite(depTime) &&
            Number.isFinite(arrTime) &&
            arrTime > depTime
          );
        });

        for (const arr of matches) {
          const arrTime = getTimestamp(getItemTime(arr));

          connections.push({
            journeyId: depData.journeyId,
            line: depData.line,
            journeyNumber: depData.journeyNumber,
            departure: journeyData(dep),
            arrival: journeyData(arr),

            durationMinutes: Math.round(
              (arrTime - depTime) / 60000
            ),

            cancelled: !!dep.cancelled || !!arr.cancelled
          });
        }
      }

      return connections;
    }

    function createDiagnostics(departures, arrivals) {
      const relevantDepartures = departures.filter(goesViaFrankfurt);

      const departureNumbers = new Set(
        relevantDepartures.flatMap(dep => {
          const data = journeyData(dep);

          return [
            data.journeyNumber,
            data.operationalJourneyNumber
          ]
            .filter(value =>
              value !== null && value !== undefined
            )
            .map(String);
        })
      );

      const lineArrivals = {};

      for (const line of ["S1", "RE4", "RE14"]) {
        lineArrivals[line] = arrivals
          .map(journeyData)
          .filter(item =>
            String(item.line || "")
              .toUpperCase()
              .replace(/\s/g, "") === line
          )
          .sort((a, b) =>
            getTimestamp(a.arrivalTime) -
            getTimestamp(b.arrivalTime)
          );
      }

      const arrivalNumberMatches = arrivals
        .map(journeyData)
        .filter(item =>
          departureNumbers.has(String(item.journeyNumber)) ||
          departureNumbers.has(String(item.operationalJourneyNumber))
        );

      const departureSummary = relevantDepartures.map(dep => ({
        ...journeyData(dep),
        departureTime: getItemTime(dep),
        platform: dep.platform?.name || null
      }));

      const viaHochheim = arrivals
        .filter(item =>
          (item.transport?.via || []).some(
            stop => String(stop.evaNumber) === STATIONS.hochheim
          )
        )
        .map(journeyData);

      const rawArrivalSamples = arrivals.slice(0, 20).map(item => ({
        journeyId: item.journeyId || null,
        evaNumber: item.evaNumber || null,
        time: item.time || null,
        timeSchedule: item.timeSchedule || null,
        timeType: item.timeType || null,
        transport: item.transport || null,
        journeyInfo: item.journeyInfo || null,
        cancelled: item.cancelled || false,
        messages: item.messages || null
      }));

      const rawFieldOverview = arrivals.map(item => ({
        journeyId: item.journeyId || null,
        evaNumber: item.evaNumber || null,
        transportKeys: Object.keys(item.transport || {}),
        journeyInfoKeys: Object.keys(item.journeyInfo || {}),
        line: item.transport?.line || null,

        journeyDescription:
          item.transport?.journeyDescription ||
          item.transport?.journeyAtStart?.journeyDescription ||
          null,

        journeyNumber:
          item.transport?.journeyNumber ??
          item.journeyInfo?.transportAtStart?.journeyNumber ??
          item.journeyInfo?.headerJourneyNumber ??
          null,

        operationalJourneyNumber:
          item.transport?.operationalJourneyNumber ??
          item.journeyInfo?.transportAtStart?.operationalJourneyNumber ??
          null
      }));

      return {
        counts: {
          allDepartures: departures.length,
          relevantDepartures: relevantDepartures.length,
          arrivals: arrivals.length,
          S1: lineArrivals.S1.length,
          RE4: lineArrivals.RE4.length,
          RE14: lineArrivals.RE14.length,
          arrivalsViaHochheim: viaHochheim.length,
          arrivalNumberMatches: arrivalNumberMatches.length
        },

        departureSummary,
        lineArrivals,
        arrivalNumberMatches,
        viaHochheim,
        rawArrivalSamples,
        rawFieldOverview
      };
    }

    // ==================================================
    // DB Endpunkte
    // ==================================================

    try {
      if (url.pathname === "/departures") {
        return json(
          await fetchBoard("departures", STATIONS.hochheim)
        );
      }

      const arrivalResult = await getArrivals();
      const arrivals = arrivalResult.arrivals;

      if (url.pathname === "/arrivals") {
        return json({ ...arrivalResult });
      }

      const departureResult = await fetchBoard(
        "departures",
        STATIONS.hochheim
      );

      const departures = departureResult.departures || [];

      if (url.pathname === "/connections") {
        const connections = createConnections(departures, arrivals);

        return json({
          version: VERSION,
          requestedTime,
          confirmedConnections: connections.length,
          connections
        });
      }

      const result = createDiagnostics(departures, arrivals);

      return json({
        version: VERSION,
        requestedTime,

        searchWindow: {
          timeStart,
          timeEnd
        },

        rawArrivalCount: arrivalResult.rawCount,
        duplicateArrivalCount: arrivalResult.duplicateCount,
        stationComparison: arrivalResult.stationComparison,

        counts: result.counts,
        departureSummary: result.departureSummary,
        lineArrivals: result.lineArrivals,
        arrivalNumberMatches: result.arrivalNumberMatches,
        viaHochheim: result.viaHochheim,
        rawArrivalSamples: result.rawArrivalSamples,
        rawFieldOverview: result.rawFieldOverview
      });

    } catch (error) {
      return json({
        error: "Fehler beim Abrufen der DB-Daten",
        details: error.message,
        version: VERSION
      }, 502);
    }
  }
};
