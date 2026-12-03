'use strict';

const dgram = require('node:dgram');
const {
  SACN_OPT_PREVIEW, SACN_OPT_STREAM_TERMINATED, SACN_OPT_FORCE_SYNC,
} = require('./dmx-packets.cjs');

const SACN_TIMEOUT_MS = 2500;
const MAX_SOURCES = 4;

function createSacnUniverse() {
  const sources = new Map();

  function expire(now) {
    let changed = false;
    for (const [cid, source] of sources) {
      if (now - source.lastAt < SACN_TIMEOUT_MS) continue;
      sources.delete(cid);
      changed = true;
    }
    return changed;
  }

  function receive(packet, now) {
    if (packet.syncAddress !== 0 || (packet.options & SACN_OPT_FORCE_SYNC)) return 'sync';
    if (packet.startCode === 0xdd) return 'perAddressPriority';
    if (packet.startCode !== 0) return 'startCode';

    const cid = Buffer.from(packet.cid).toString('hex');
    const prior = sources.get(cid);
    if (prior) {
      const delta = ((packet.sequence - prior.sequence + 128) & 255) - 128;
      if (delta >= -19 && delta <= 0) return 'sequence';
    }
    if (packet.options & SACN_OPT_STREAM_TERMINATED) return sources.delete(cid) ? 'changed' : 'ignored';

    if (!prior && sources.size === MAX_SOURCES) {
      // Insertion order breaks priority ties by the oldest admission.
      let lowest;
      for (const candidate of sources) {
        if (!lowest || candidate[1].priority < lowest[1].priority) lowest = candidate;
      }
      if (packet.priority <= lowest[1].priority) return 'capacity';
      sources.delete(lowest[0]);
    }
    sources.set(cid, { priority: packet.priority, sequence: packet.sequence, lastAt: now,
      preview: Boolean(packet.options & SACN_OPT_PREVIEW), slots: packet.slots });
    return 'changed';
  }

  function render(data, slotSampleAtMs) {
    data.fill(0);
    slotSampleAtMs.fill(-1);
    const priority = Math.max(-1, ...Array.from(sources.values(), source => source.priority));
    let newestWinner = -Infinity;
    let preview = false;
    let winners = 0;
    for (const source of sources.values()) {
      if (source.priority !== priority) continue;
      newestWinner = Math.max(newestWinner, source.lastAt);
      preview ||= source.preview;
      winners++;
      for (let slot = 0; slot < source.slots.length; slot++) {
        const level = source.slots[slot];
        if (level > data[slot] || (level === data[slot] && source.lastAt > slotSampleAtMs[slot])) {
          data[slot] = level;
          slotSampleAtMs[slot] = source.lastAt;
        }
      }
    }
    return { priority: winners ? priority : null, preview, winners, sources: sources.size,
      lastAt: winners ? newestWinner : null };
  }

  return { expire, receive, render, clear: () => sources.clear() };
}

async function acquireSacnInput(onPacket, { port, address, onError, dgramModule = dgram }) {
  const socket = dgramModule.createSocket('udp4');
  let bound = false;
  let closePromise;
  let rejectBind;
  const fail = (error) => bound ? onError(error) : rejectBind(error);
  const release = () => {
    if (!closePromise) {
      socket.off('message', onPacket);
      closePromise = new Promise((resolve) => {
        const closed = () => {
          socket.off('error', fail);
          resolve();
        };
        try { socket.close(closed); } catch { closed(); }
      });
    }
    return closePromise;
  };
  try {
    const localPort = await new Promise((resolve, reject) => {
      rejectBind = reject;
      socket.on('message', onPacket);
      socket.on('error', fail);
      socket.bind({ port, address, exclusive: true }, () => {
        bound = true;
        resolve(socket.address().port);
      });
    });
    return { port: localPort, release };
  } catch (error) {
    await release();
    throw error;
  }
}

module.exports = { acquireSacnInput, createSacnUniverse, SACN_TIMEOUT_MS };
