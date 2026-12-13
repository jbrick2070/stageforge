// Add a valid recorded take whose compact document has an exact on-disk UTF-8 size.
export function showWithSizedTake(show, byteLength) {
  const [initial] = show.timeline.events;
  const events = [initial];
  const document = { ...show, timeline: { ...show.timeline, events } };
  const eventFor = bytes => ({
    atMs: 1,
    cueId: '幕'.repeat(Math.floor(bytes / 3)) + ['', 'x', 'é'][bytes % 3],
  });
  const full = eventFor(768);
  const overhead = Buffer.byteLength(JSON.stringify(eventFor(0))) + 1;
  const rowSize = overhead + 768;
  const extra = byteLength - Buffer.byteLength(JSON.stringify(document));
  const fullRows = Math.floor(extra / rowSize) - 1;
  for (let i = 0; i < fullRows; i++) events.push(full);
  const tail = extra - fullRows * rowSize - 2 * overhead;
  const half = Math.floor(tail / 2);
  events.push(eventFor(half), eventFor(tail - half));
  return document;
}
