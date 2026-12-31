// Chromium counts protocol requests and Resource Timing entries independently. Keep both
// measurements, including redirects and failures, and pair each observation at most once.
const isHttp = url => /^https?:\/\//i.test(url);

export function createStartupLedger(session) {
  const requests = new Map();
  const extraStatuses = new Map();
  const outside = new Set();
  const outsideWebSockets = new Set();
  let origin;

  const current = id => requests.get(id)?.at(-1);
  function response(row, data, hasExtraInfo) {
    Object.assign(row, {
      status: data.status, hasExtraInfo, disk: data.fromDiskCache === true,
      serviceWorker: data.fromServiceWorker === true, prefetchCache: data.fromPrefetchCache === true,
      cacheControl: Object.entries(data.headers ?? {}).find(([key]) => key.toLowerCase() === 'cache-control')?.[1] ?? null,
    });
  }

  session.on('Network.requestWillBeSent', event => {
    if (!origin) return;
    const url = new URL(event.request.url);
    const { requestId: id, timestamp, wallTime, type, redirectResponse } = event;
    const hops = requests.get(id) ?? [];
    const previous = hops.at(-1);
    if (previous && redirectResponse) {
      response(previous, redirectResponse, event.redirectHasExtraInfo);
      previous.outcome = 'redirected';
      previous.endEpochMs = previous.startEpochMs + (timestamp - previous.timestamp) * 1000;
      previous.cdpEncodedBytes = redirectResponse.encodedDataLength;
    }
    if (!isHttp(url.href)) return;
    if (url.origin !== origin) outside.add(url.origin);
    hops.push({ id, url: url.href, method: event.request.method, type, startEpochMs: wallTime * 1000,
      timestamp, outcome: 'pending' });
    requests.set(id, hops);
  });
  session.on('Network.webSocketCreated', event => {
    if (!origin) return;
    const url = new URL(event.url);
    const socketOrigin = url.origin;
    url.protocol = url.protocol === 'wss:' ? 'https:' : 'http:';
    if (url.origin !== origin) outsideWebSockets.add(socketOrigin);
  });
  session.on('Network.responseReceived', event => {
    const row = current(event.requestId);
    if (row?.outcome === 'pending') response(row, event.response, event.hasExtraInfo);
  });
  session.on('Network.responseReceivedExtraInfo', event => {
    if (!origin) return;
    const statuses = extraStatuses.get(event.requestId) ?? [];
    statuses.push(event.statusCode);
    extraStatuses.set(event.requestId, statuses);
  });
  session.on('Network.requestServedFromCache', ({ requestId }) => {
    const row = current(requestId);
    if (row?.outcome === 'pending') row.servedFromCache = true;
  });
  function finish(event, outcome) {
    const row = current(event.requestId);
    if (row?.outcome !== 'pending') return;
    row.outcome = outcome;
    row.endEpochMs = row.startEpochMs + (event.timestamp - row.timestamp) * 1000;
    row.cdpEncodedBytes = event.encodedDataLength ?? null;
    if (event.errorText) row.error = event.errorText;
  }
  session.on('Network.loadingFinished', event => finish(event, 'completed'));
  session.on('Network.loadingFailed', event => finish(event, 'failed'));

  return {
    begin(value) { origin = value; },
    outside, outsideWebSockets,
    snapshot() {
      return [...requests.values()].flatMap(hops => {
        const id = hops[0].id;
        const statuses = extraStatuses.get(id) ?? [];
        let extraIndex = 0;
        return hops.map(({ timestamp, hasExtraInfo, ...row }, hop) => ({
          ...row, hop, wireStatus: hasExtraInfo ? statuses[extraIndex++] ?? null : null,
          initialUrl: hops[0].url, initialStartEpochMs: hops[0].startEpochMs,
          cdpEncodedBytes: row.cdpEncodedBytes >= 0 ? row.cdpEncodedBytes : null,
        }));
      });
    },
  };
}

function occurrences(rows, time) {
  const counts = new Map();
  return [...rows].sort((a, b) => a[time] - b[time]).map(row => {
    const occurrence = (counts.get(row.url) ?? 0) + 1;
    counts.set(row.url, occurrence);
    return { ...row, occurrence };
  });
}

function sourceOf(row, timing) {
  if (row?.serviceWorker) return 'service-worker';
  if (row?.wireStatus === 304 || row?.status === 304 || timing?.responseStatus === 304) return 'revalidated';
  if (row?.servedFromCache || row?.disk || row?.prefetchCache || timing?.deliveryType === 'cache') return 'cache';
  if (row?.outcome === 'completed' && timing?.transferSize > 0 && timing.encodedBodySize > 0) return 'transferred';
  return 'unknown';
}

export function reconcileStartupResources(protocol, timing, timeOrigin) {
  const requests = occurrences(protocol.filter(row => isHttp(row.url)), 'startEpochMs');
  const entries = occurrences(timing.filter(entry => isHttp(entry.url)), 'startTime');
  const initial = new Map();
  const final = new Map();
  function addCandidate(index, url, request) {
    const rows = index.get(url) ?? [];
    rows.push(request);
    index.set(url, rows);
  }
  for (const request of requests) {
    if (request.outcome === 'redirected') continue;
    const initialUrl = request.initialUrl ?? request.url;
    addCandidate(initial, initialUrl, request);
    if (initialUrl !== request.url) addCandidate(final, request.url, request);
  }
  const paired = new Map();
  function match(entry, index) {
    // Resource Timing can omit a cancelled or coalesced attempt. Use its closest
    // start and end timestamps among unused requests for that URL. Same-origin
    // Navigation Timing's start includes work preceding the first request.
    const matchTime = row => row.initialUrl === entry.url ? row.initialStartEpochMs : row.startEpochMs;
    const score = row => Math.abs(matchTime(row) - timeOrigin - entry.startTime)
      + (entry.responseEnd > 0
        ? Math.abs(row.endEpochMs - timeOrigin - entry.responseEnd) : 0);
    const matches = (index.get(entry.url) ?? []).filter(row => !paired.has(row)
      && (entry.responseEnd <= 0 || row.endEpochMs !== undefined));
    const nearest = matches.sort((a, b) => score(a) - score(b))[0];
    if (nearest) paired.set(nearest, entry);
    return Boolean(nearest);
  }
  // Give all initial URLs priority before trying final redirect URLs as aliases.
  const unpaired = entries.filter(entry => !match(entry, initial));
  const unmatchedTiming = unpaired.filter(entry => !match(entry, final));
  return { requests: requests.map(row => ({
    ...row, timing: paired.get(row) ?? null, source: sourceOf(row, paired.get(row)),
  })), unmatchedTiming };
}

export function startupCheckpoint({ requests, unmatchedTiming }, timeOrigin, ms) {
  const rows = requests.filter(row => row.startEpochMs <= timeOrigin + ms);
  const complete = rows.filter(row => row.endEpochMs <= timeOrigin + ms);
  const finishedTiming = ({ responseEnd }) => responseEnd > 0 && responseEnd <= ms;
  const paired = requests.filter(row => row.timing && finishedTiming(row.timing));
  const unmatched = unmatchedTiming.filter(finishedTiming);
  const sources = {};
  for (const row of complete) sources[row.source] = (sources[row.source] ?? 0) + 1;
  return {
    startedRequests: rows.length,
    completedRequests: complete.filter(row => row.outcome === 'completed').length,
    redirectedRequests: complete.filter(row => row.outcome === 'redirected').length,
    failedRequests: complete.filter(row => row.outcome === 'failed').length,
    pendingRequests: rows.length - complete.length,
    sources,
    pairedTimingEntries: paired.length,
    unmatchedTimingEntries: unmatched.length,
    finishedCdpEncodedBytes: complete.reduce((sum, row) => sum + (row.cdpEncodedBytes ?? 0), 0),
    finishedRequestsWithoutCdpBytes: complete.filter(row => row.cdpEncodedBytes == null).length,
    pairedEncodedBodyBytes: paired.reduce((sum, row) => sum + row.timing.encodedBodySize, 0),
    pairedTransferBytes: paired.reduce((sum, row) => sum + row.timing.transferSize, 0),
    unmatchedEncodedBodyBytes: unmatched.reduce((sum, row) => sum + row.encodedBodySize, 0),
    unmatchedTransferBytes: unmatched.reduce((sum, row) => sum + row.transferSize, 0),
  };
}

export function pairStartupRequests(cold, warm) {
  const key = ({ url, occurrence }) => `${url} #${occurrence}`;
  const warmByOccurrence = new Map(warm.map(row => [key(row), row]));
  const summarize = ({ outcome, status, wireStatus, source, timing }) => ({ outcome, status: wireStatus ?? status ?? null,
    source, transferBytes: timing?.transferSize ?? null, encodedBodyBytes: timing?.encodedBodySize ?? null });
  const pairs = [];
  const coldOnly = [];
  for (const row of cold) {
    const match = warmByOccurrence.get(key(row));
    if (!match) coldOnly.push(key(row));
    else {
      pairs.push({ url: row.url, occurrence: row.occurrence, cold: summarize(row), warm: summarize(match) });
      warmByOccurrence.delete(key(row));
    }
  }
  return { pairs, coldOnly, warmOnly: [...warmByOccurrence.keys()] };
}
