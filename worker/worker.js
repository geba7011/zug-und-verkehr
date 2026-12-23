
const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type"
};

const DB_API_BASE =
  "https://apis.deutschebahn.com/db-api-marketplace/apis/open-boards/v1";

const RMV_API_BASE = "https://www.rmv.de/hapi";

const VERSION = "0.6.5";

const STATIONS = {
  hochheim: "8002872",
  hochheimRMV: "3006998",
  frankfurt: ["8000105", "8098105"]
};

// Repariert UTF-8-Fehlinterpretationen als Latin-1
// und Windows-1252.
function fixMojibake(value) {
  if (typeof value !== "string" || !/[ÃÂâ]/.test(value)) {
    return value;
  }

  const windows1252ToByte = new Map([
    ["€", 0x80], ["‚", 0x82], ["ƒ", 0x83],
    ["„", 0x84], ["…", 0x85], ["†", 0x86],
    ["‡", 0x87], ["ˆ", 0x88], ["‰", 0x89],
    ["Š", 0x8A], ["‹", 0x8B], ["Œ", 0x8C],
    ["Ž", 0x8E], ["‘", 0x91], ["’", 0x92],
    ["“", 0x93], ["”", 0x94], ["•", 0x95],
    ["–", 0x96], ["—", 0x97], ["˜", 0x98],
    ["™", 0x99], ["š", 0x9A], ["›", 0x9B],
    ["œ", 0x9C], ["ž", 0x9E], ["Ÿ", 0x9F]
  ]);

  try {
    const bytes = [];

    for (const char of value) {
      const code = char.codePointAt(0);

      if (code <= 0xFF) {
        bytes.push(code);
      } else if (windows1252ToByte.has(char)) {
        bytes.push(windows1252ToByte.get(char));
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
      "/rmv-journey"
    ];

    if (!allowed.includes(url.pathname) || request.method !== "GET") {
      return Response.json(
        { error: "Endpoint nicht gefunden" },
        { status: 404, headers: corsHeaders }
      );
    }

    if (url.pathname === "/health") {
      return Response.json({
        status: "online",
        service: "zug-verkehr-api",
        version: VERSION
      }, { headers: corsHeaders });
    }

    // ==================================================
    // RMV API
    // ==================================================

    if (
      url.pathname === "/rmv-test" ||
      url.pathname === "/rmv-departures" ||
      url.pathname === "/rmv-journey"
    ) {
      if (!env.RMV_ACCESS_ID) {
        return Response.json({
          error: "RMV-Zugangsdaten fehlen",
          expectedSecret: "RMV_ACCESS_ID",
          version: VERSION
        }, {
          status: 500,
          headers: corsHeaders
        });
      }

      try {
        // ----------------------------------------------
        // RMV: Haltestellensuche
        // ----------------------------------------------

        if (url.pathname === "/rmv-test") {
          const input =
            url.searchParams.get("input") || "Hochheim";

          const rmvUrl = new URL(
            `${RMV_API_BASE}/location.name`
          );

          rmvUrl.searchParams.set(
            "accessId",
            env.RMV_ACCESS_ID
          );
          rmvUrl.searchParams.set("input", input);
          rmvUrl.searchParams.set("format", "json");

          const response = await fetch(rmvUrl.toString());
          const responseText = await response.text();

          if (!response.ok) {
            return Response.json({
              status: "RMV-Fehler",
              httpStatus: response.status,
              version: VERSION
            }, {
              status: 502,
              headers: corsHeaders
            });
          }

          let data;

          try {
            data = JSON.parse(responseText);
          } catch {
            return Response.json({
              status: "Antwort ist kein gültiges JSON",
              responsePreview: responseText.slice(0, 1000),
              version: VERSION
            }, {
              status: 502,
              headers: corsHeaders
            });
          }

          return Response.json({
            status: "RMV-Verbindung erfolgreich",
            service: "location.name",
            searchInput: input,
            version: VERSION,
            result: data
          }, { headers: corsHeaders });
        }

        // ----------------------------------------------
        // RMV: Abfahrtsauskunft Hochheim
        // ----------------------------------------------

        if (url.pathname === "/rmv-departures") {
          function berlinDateTime() {
            const parts = new Intl.DateTimeFormat(
              "en-GB",
              {
                timeZone: "Europe/Berlin",
                year: "numeric",
                month: "2-digit",
                day: "2-digit",
                hour: "2-digit",
                minute: "2-digit",
                hourCycle: "h23"
              }
            ).formatToParts(new Date());

            const values = {};

            for (const part of parts) {
              values[part.type] = part.value;
            }

            return {
              date: `${values.year}-${values.month}-${values.day}`,
              time: `${values.hour}:${values.minute}`
            };
          }

          const current = berlinDateTime();

          const date =
            url.searchParams.get("date") || current.date;

          const time =
            url.searchParams.get("time") || current.time;

          const durationValue =
            Number(url.searchParams.get("duration") || 180);

          if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
            return Response.json({
              error: "Ungültiges Datum. Format: YYYY-MM-DD",
              version: VERSION
            }, {
              status: 400,
              headers: corsHeaders
            });
          }

          if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) {
            return Response.json({
              error: "Ungültige Uhrzeit. Format: HH:MM",
              version: VERSION
            }, {
              status: 400,
              headers: corsHeaders
            });
          }

          if (
            !Number.isInteger(durationValue) ||
            durationValue < 1 ||
            durationValue > 1439
          ) {
            return Response.json({
              error: "Duration muss zwischen 1 und 1439 Minuten liegen",
              version: VERSION
            }, {
              status: 400,
              headers: corsHeaders
            });
          }

          const rmvUrl = new URL(
            `${RMV_API_BASE}/departureBoard`
          );

          rmvUrl.searchParams.set(
            "accessId",
            env.RMV_ACCESS_ID
          );
          rmvUrl.searchParams.set(
            "id",
            STATIONS.hochheimRMV
          );
          rmvUrl.searchParams.set("date", date);
          rmvUrl.searchParams.set("time", time);
          rmvUrl.searchParams.set(
            "duration",
            String(durationValue)
          );
          rmvUrl.searchParams.set("maxJourneys", "100");
          rmvUrl.searchParams.set(
            "rtMode",
            "SERVER_DEFAULT"
          );
          rmvUrl.searchParams.set("format", "json");

          const response = await fetch(rmvUrl.toString());
          const responseText = await response.text();

          if (!response.ok) {
            return Response.json({
              status: "RMV-Abfrage fehlgeschlagen",
              httpStatus: response.status,
              service: "departureBoard",
              version: VERSION
            }, {
              status: 502,
              headers: corsHeaders
            });
          }

          let data;

          try {
            data = JSON.parse(responseText);
          } catch {
            return Response.json({
              status: "RMV-Antwort ist kein gültiges JSON",
              responsePreview: responseText.slice(0, 1500),
              version: VERSION
            }, {
              status: 502,
              headers: corsHeaders
            });
          }

          return Response.json({
            status: "RMV-Abfahrtsabfrage erfolgreich",
            service: "departureBoard",
            station: "Hochheim (Main) Bf",
            stationId: STATIONS.hochheimRMV,
            requestedDate: date,
            requestedTime: time,
            durationMinutes: durationValue,
            realtimeMode: "SERVER_DEFAULT",
            version: VERSION,
            result: data
          }, {
            headers: corsHeaders
          });
        }

        // ----------------------------------------------
        // RMV: Strukturierte Fahrtauswertung
        // ----------------------------------------------

        if (url.pathname === "/rmv-journey") {
          const date = url.searchParams.get("date");
          const time = url.searchParams.get("time");
          const line = url.searchParams.get("line");

          if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
            return Response.json({
              error: "Datum fehlt oder ist ungültig. Format: YYYY-MM-DD",
              version: VERSION
            }, {
              status: 400,
              headers: corsHeaders
            });
          }

          if (!time || !/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) {
            return Response.json({
              error: "Uhrzeit fehlt oder ist ungültig. Format: HH:MM",
              version: VERSION
            }, {
              status: 400,
              headers: corsHeaders
            });
          }

          if (!line || !/^[A-Za-z0-9 ]{1,15}$/.test(line)) {
            return Response.json({
              error: "Linie fehlt oder ist ungültig",
              version: VERSION
            }, {
              status: 400,
              headers: corsHeaders
            });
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

          function formatTime(value) {
            return value ? String(value).slice(0, 5) : null;
          }

          function timeMinutes(value) {
            if (!value || !/^\d{2}:\d{2}/.test(value)) {
              return null;
            }

            const parts = value.split(":").map(Number);

            return parts[0] * 60 + parts[1];
          }

          function differenceMinutes(start, end) {
            const startMinutes = timeMinutes(start);
            const endMinutes = timeMinutes(end);

            if (
              startMinutes === null ||
              endMinutes === null
            ) {
              return null;
            }

            let difference = endMinutes - startMinutes;

            if (difference < 0) {
              difference += 24 * 60;
            }

            return difference;
          }

          function calculateDelay(scheduled, realtime) {
            if (!scheduled || !realtime) {
              return null;
            }

            const scheduledMinutes = timeMinutes(scheduled);
            const realtimeMinutes = timeMinutes(realtime);

            if (
              scheduledMinutes === null ||
              realtimeMinutes === null
            ) {
              return null;
            }

            let difference =
              realtimeMinutes - scheduledMinutes;

            if (difference < -720) {
              difference += 1440;
            } else if (difference > 720) {
              difference -= 1440;
            }

            return difference;
          }

          // 1. Abfahrtsboard abrufen

          const departureUrl = new URL(
            `${RMV_API_BASE}/departureBoard`
          );

          departureUrl.searchParams.set(
            "accessId",
            env.RMV_ACCESS_ID
          );
          departureUrl.searchParams.set(
            "id",
            STATIONS.hochheimRMV
          );
          departureUrl.searchParams.set("date", date);
          departureUrl.searchParams.set("time", time);
          departureUrl.searchParams.set("duration", "30");
          departureUrl.searchParams.set("maxJourneys", "100");
          departureUrl.searchParams.set(
            "rtMode",
            "SERVER_DEFAULT"
          );
          departureUrl.searchParams.set("format", "json");

          const departureResponse = await fetch(
            departureUrl.toString()
          );

          const departureText =
            await departureResponse.text();

          if (!departureResponse.ok) {
            return Response.json({
              status: "RMV-Abfahrtsabfrage fehlgeschlagen",
              httpStatus: departureResponse.status,
              version: VERSION
            }, {
              status: 502,
              headers: corsHeaders
            });
          }

          let departureData;

          try {
            departureData = JSON.parse(departureText);
          } catch {
            return Response.json({
              status: "RMV-Abfahrtsantwort ist kein gültiges JSON",
              version: VERSION
            }, {
              status: 502,
              headers: corsHeaders
            });
          }

          const departures = departureData.Departure || [];
          const requestedLine =
            line.toUpperCase().replace(/\s/g, "");
          const requestedTime = `${time}:00`;

          const matches = departures.filter(item =>
            getDepartureLine(item) === requestedLine &&
            item.time === requestedTime &&
            item.JourneyDetailRef?.ref
          );

          if (matches.length === 0) {
            return Response.json({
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
            }, {
              status: 404,
              headers: corsHeaders
            });
          }

          if (matches.length > 1) {
            return Response.json({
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
            }, {
              status: 409,
              headers: corsHeaders
            });
          }

          const selected = matches[0];
          const journeyRef = selected.JourneyDetailRef.ref;

          // 2. Fahrtverlauf abrufen

          const journeyUrl = new URL(
            `${RMV_API_BASE}/journeyDetail`
          );

          journeyUrl.searchParams.set(
            "accessId",
            env.RMV_ACCESS_ID
          );
          journeyUrl.searchParams.set("id", journeyRef);
          journeyUrl.searchParams.set("date", date);
          journeyUrl.searchParams.set("format", "json");

          const journeyResponse = await fetch(
            journeyUrl.toString()
          );

          const journeyText = await journeyResponse.text();

          if (!journeyResponse.ok) {
            return Response.json({
              status: "RMV-Fahrtdetail fehlgeschlagen",
              httpStatus: journeyResponse.status,
              departure: {
                line: getDepartureLine(selected),
                time: selected.time || null,
                realtime: selected.rtTime || null,
                direction: fixMojibake(selected.direction || null)
              },
              version: VERSION
            }, {
              status: 502,
              headers: corsHeaders
            });
          }

          let journeyData;

          try {
            journeyData = JSON.parse(journeyText);
          } catch {
            return Response.json({
              status: "RMV-Fahrtdetail ist kein gültiges JSON",
              responsePreview: journeyText.slice(0, 1500),
              version: VERSION
            }, {
              status: 502,
              headers: corsHeaders
            });
          }

          // 3. Haltestellen identifizieren

          const stops = journeyData.Stops?.Stop || [];

          const hochheimIndex = stops.findIndex(stop =>
            String(stop.extId) === STATIONS.hochheimRMV
          );

          const frankfurtIndex = stops.findIndex(
            (stop, index) =>
              hochheimIndex !== -1 &&
              index > hochheimIndex &&
              ["3000010", "3007010"].includes(
                String(stop.extId)
              )
          );

          if (
            hochheimIndex === -1 ||
            frankfurtIndex === -1
          ) {
            return Response.json({
              status: "Fahrtverlauf erhalten, Zielhalt nicht eindeutig gefunden",
              requestedDate: date,
              requestedTime: time,
              requestedLine: line,
              stopsFound: stops.length,
              hochheimFound: hochheimIndex !== -1,
              frankfurtFound: frankfurtIndex !== -1,
              rawJourney: journeyData,
              version: VERSION
            }, {
              headers: corsHeaders
            });
          }

          const hochheim = stops[hochheimIndex];
          const frankfurt = stops[frankfurtIndex];

          // 4. Abfahrts- und Ankunftsdaten
          // Echtzeit aus dem Abfahrtsboard als Rückfallwert nutzen.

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
              ? differenceMinutes(
                  departureRealtime,
                  arrivalRealtime
                )
              : null;

          const actualDuration =
            departureRealtime && arrivalRealtime
              ? realtimeDuration
              : scheduledDuration;

          // 5. Gleise

          const departurePlatformRealtime =
            hochheim.rtDepTrack ||
            selected.rtTrack ||
            null;

          const departurePlatform =
            departurePlatformRealtime ||
            hochheim.depTrack ||
            null;

          const arrivalPlatform =
            frankfurt.rtArrTrack ||
            frankfurt.arrTrack ||
            null;

          const departurePlatformChanged =
            !!departurePlatformRealtime &&
            !!hochheim.depTrack &&
            departurePlatformRealtime !== hochheim.depTrack;

          const arrivalPlatformChanged =
            !!frankfurt.rtArrTrack &&
            !!frankfurt.arrTrack &&
            frankfurt.rtArrTrack !== frankfurt.arrTrack;

          // 6. Haltestellen zwischen Hochheim und Frankfurt

          const routeStops = stops
            .slice(hochheimIndex, frankfurtIndex + 1)
            .map(stop => ({
              name: fixMojibake(stop.name || null),
              stationId: stop.extId || null,

              arrival: formatTime(
                stop.rtArrTime || stop.arrTime
              ),

              departure: formatTime(
                stop.rtDepTime || stop.depTime
              ),

              arrivalScheduled: formatTime(stop.arrTime),
              departureScheduled: formatTime(stop.depTime),

              arrivalRealtime: formatTime(stop.rtArrTime),
              departureRealtime: formatTime(stop.rtDepTime),

              arrivalPlatform:
                stop.rtArrTrack ||
                stop.arrTrack ||
                null,

              departurePlatform:
                stop.rtDepTrack ||
                stop.depTrack ||
                null
            }));

          // 7. Störungsmeldungen auswerten
          // Eine Meldung bedeutet nicht automatisch,
          // dass die konkrete Fahrt beeinträchtigt ist.

          const rawMessages =
            journeyData.Messages?.Message || [];

          const disruptions = rawMessages.map(message => ({
            id: message.id || null,

            category: fixMojibake(
              message.messageCategory?.[0]?.name ||
              message.type ||
              null
            ),

            headline: fixMojibake(message.head || null),
            description: fixMojibake(message.lead || null),
            details: fixMojibake(message.text || null),

            active:
              message.act === true ||
              message.act === "true" ||
              null,

            validFromDate: message.sDate || null,
            validFromTime: message.sTime || null,
            validUntilDate: message.eDate || null,
            validUntilTime: message.eTime || null,

            affectedStops: (
              message.affectedStops?.StopLocation || []
            ).map(stop => ({
              name: fixMojibake(stop.name || null),
              id: stop.extId || null
            })),

            routeIndexFrom:
              message.routeIdxFrom ?? null,

            routeIndexTo:
              message.routeIdxTo ?? null,

            links: (
              message.channel || []
            ).flatMap(channel =>
              (channel.url || []).map(link => ({
                name: fixMojibake(link.name || null),
                url: link.url || null
              }))
            )
          }));

          // 8. Zusammenfassung

          const arrivalStationName =
            fixMojibake(
              frankfurt.name || "Frankfurt (Main) Hbf"
            );

          const isDeepStation =
            String(frankfurt.extId) === "3007010";

          const product =
            journeyData.Product?.[0] ||
            journeyData.Names?.Name?.[0]?.Product ||
            null;

          return Response.json({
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

              operator: fixMojibake(
                product?.operatorInfo?.name ||
                product?.operator ||
                null
              ),

              routeValidation: {
                hochheimFound: true,
                frankfurtFoundAfterHochheim: true,
                hochheimIndex,
                frankfurtIndex,
                destinationStationId: frankfurt.extId || null
              },

              direction: fixMojibake(
                selected.direction || null
              ),

              journeyStatus:
                selected.JourneyStatus || null,

              prognosisType:
                selected.prognosisType || null,

              departure: {
                station: fixMojibake(
                  hochheim.name || "Hochheim (Main) Bf"
                ),

                scheduled: formatTime(departureScheduled),
                realtime: formatTime(departureRealtime),
                actual: formatTime(departureActual),

                delayMinutes: departureDelay,

                platformScheduled:
                  hochheim.depTrack || null,

                platformRealtime:
                  departurePlatformRealtime,

                platform: departurePlatform,

                platformChanged: departurePlatformChanged,

                realtimeAvailable:
                  !!departureRealtime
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

                platformScheduled:
                  frankfurt.arrTrack || null,

                platformRealtime:
                  frankfurt.rtArrTrack || null,

                platform: arrivalPlatform,

                platformChanged: arrivalPlatformChanged,

                realtimeAvailable:
                  !!arrivalRealtime
              },

              durationMinutes: actualDuration,

              scheduledDurationMinutes: scheduledDuration,

              realtimeDurationMinutes: realtimeDuration,

              stops: routeStops,

              disruptionCount: disruptions.length,

              disruptions
            },

            rawJourney: journeyData
          }, {
            headers: corsHeaders
          });
        }

      } catch (error) {
        return Response.json({
          status: "RMV-Verbindung fehlgeschlagen",
          details: "Fehler beim RMV-Aufruf",
          version: VERSION
        }, {
          status: 502,
          headers: corsHeaders
        });
      }
    }

    // ==================================================
    // DB API
    // ==================================================

    if (!env.DB_CLIENT_ID || !env.DB_API_KEY) {
      return Response.json(
        { error: "DB-Zugangsdaten fehlen" },
        { status: 500, headers: corsHeaders }
      );
    }

    const requestedTime =
      url.searchParams.get("timeStart") ||
      url.searchParams.get("arrivalTime") ||
      new Date().toISOString();

    if (Number.isNaN(Date.parse(requestedTime))) {
      return Response.json(
        { error: "Ungültige Zeitangabe" },
        { status: 400, headers: corsHeaders }
      );
    }

    const timeStart = new Date(
      Date.parse(requestedTime) - 180 * 60 * 1000
    ).toISOString();

    const timeEnd = new Date(
      Date.parse(requestedTime) + 60 * 60 * 1000
    ).toISOString();

    // ----------------------------------------------
    // DB API: Abfahrten und Ankünfte abrufen
    // ----------------------------------------------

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

        origin:
          item.journeyInfo?.origin?.evaNumber || null,

        destination:
          item.journeyInfo?.destination?.evaNumber || null,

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
      const data = journeyData(item);

      return String(data.line || "")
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
        operationalJourneyNumber:
          data.operationalJourneyNumber,
        arrivalTime: data.arrivalTime,
        scheduledStartTime: data.scheduledStartTime,
        origin: data.origin,
        destination: data.destination,
        cancelled: data.cancelled
      };
    }

    // ----------------------------------------------
    // DB API: Frankfurt-Ankünfte
    // ----------------------------------------------

    async function getArrivals() {
      const stationResults = await Promise.all(
        STATIONS.frankfurt.map(async eva => {
          const result = await fetchBoard("arrivals", eva);
          const items = result.arrivals || [];

          return {
            requestedEVA: eva,
            items,
            rawCount: items.length,

            uniqueCount: new Set(
              items.map(arrivalKey)
            ).size,

            lineCounts: countLines(items),

            samples: items
              .slice(0, 15)
              .map(shortArrival)
          };
        })
      );

      const first = new Set(
        stationResults[0].items.map(arrivalKey)
      );

      const second = new Set(
        stationResults[1].items.map(arrivalKey)
      );

      const commonKeys = [...first].filter(key =>
        second.has(key)
      );

      const onlyFirstKeys = [...first].filter(key =>
        !second.has(key)
      );

      const onlySecondKeys = [...second].filter(key =>
        !first.has(key)
      );

      const firstMap = new Map(
        stationResults[0].items.map(item => [
          arrivalKey(item),
          item
        ])
      );

      const secondMap = new Map(
        stationResults[1].items.map(item => [
          arrivalKey(item),
          item
        ])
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

      const rawArrivals = stationResults.flatMap(
        result => result.items
      );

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
        duplicateCount:
          rawArrivals.length - arrivals.length,
        stationComparison: comparison
      };
    }

    // ----------------------------------------------
    // DB API: Verbindungen vorbereiten
    // ----------------------------------------------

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
      const relevantDepartures =
        departures.filter(goesViaFrankfurt);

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

            cancelled:
              !!dep.cancelled || !!arr.cancelled
          });
        }
      }

      return connections;
    }

    // ----------------------------------------------
    // DB API: Diagnose
    // ----------------------------------------------

    function createDiagnostics(departures, arrivals) {
      const relevantDepartures =
        departures.filter(goesViaFrankfurt);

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
          .filter(item => {
            const description = String(item.line || "")
              .toUpperCase()
              .replace(/\s/g, "");

            return description === line;
          })
          .sort((a, b) =>
            getTimestamp(a.arrivalTime) -
            getTimestamp(b.arrivalTime)
          );
      }

      const arrivalNumberMatches = arrivals
        .map(journeyData)
        .filter(item =>
          departureNumbers.has(String(item.journeyNumber)) ||
          departureNumbers.has(
            String(item.operationalJourneyNumber)
          )
        );

      const departureSummary = relevantDepartures.map(dep => ({
        ...journeyData(dep),
        departureTime: getItemTime(dep),
        platform: dep.platform?.name || null
      }));

      const viaHochheim = arrivals
        .filter(item =>
          (item.transport?.via || []).some(
            stop =>
              String(stop.evaNumber) === STATIONS.hochheim
          )
        )
        .map(journeyData);

      const rawArrivalSamples = arrivals
        .slice(0, 20)
        .map(item => ({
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

        transportKeys:
          Object.keys(item.transport || {}),

        journeyInfoKeys:
          Object.keys(item.journeyInfo || {}),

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
          arrivalNumberMatches:
            arrivalNumberMatches.length
        },

        departureSummary,
        lineArrivals,
        arrivalNumberMatches,
        viaHochheim,
        rawArrivalSamples,
        rawFieldOverview
      };
    }

    // ----------------------------------------------
    // DB API: Endpunkte ausführen
    // ----------------------------------------------

    try {
      if (url.pathname === "/departures") {
        const result = await fetchBoard(
          "departures",
          STATIONS.hochheim
        );

        return Response.json(result, {
          headers: corsHeaders
        });
      }

      const arrivalResult = await getArrivals();
      const arrivals = arrivalResult.arrivals;

      if (url.pathname === "/arrivals") {
        return Response.json({
          ...arrivalResult
        }, {
          headers: corsHeaders
        });
      }

      const departureResult = await fetchBoard(
        "departures",
        STATIONS.hochheim
      );

      const departures =
        departureResult.departures || [];

      if (url.pathname === "/connections") {
        const connections = createConnections(
          departures,
          arrivals
        );

        return Response.json({
          version: VERSION,
          requestedTime,
          confirmedConnections: connections.length,
          connections
        }, {
          headers: corsHeaders
        });
      }

      const result = createDiagnostics(
        departures,
        arrivals
      );

      return Response.json({
        version: VERSION,
        requestedTime,

        searchWindow: {
          timeStart,
          timeEnd
        },

        rawArrivalCount: arrivalResult.rawCount,

        duplicateArrivalCount:
          arrivalResult.duplicateCount,

        stationComparison:
          arrivalResult.stationComparison,

        counts: result.counts,
        departureSummary: result.departureSummary,
        lineArrivals: result.lineArrivals,
        arrivalNumberMatches:
          result.arrivalNumberMatches,

        viaHochheim: result.viaHochheim,
        rawArrivalSamples: result.rawArrivalSamples,
        rawFieldOverview: result.rawFieldOverview
      }, {
        headers: corsHeaders
      });

    } catch (error) {
      return Response.json({
        error: "Fehler beim Abrufen der DB-Daten",
        details: error.message,
        version: VERSION
      }, {
        status: 502,
        headers: corsHeaders
      });
    }
  }
};
