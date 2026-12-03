// E1.31-2018 Table 1 layout, independent of the StageForge encoder.
export function sacnData({ cid = 1, universe = 3, priority = 100, sequence = 1, options = 0,
  sync = 0, startCode = 0, slots = [127, 0] } = {}) {
  const packet = Buffer.alloc(126 + slots.length);
  packet.set([0, 16, 0, 0]);
  packet.write('ASC-E1.17', 4, 'ascii');
  packet.writeUInt16BE(0x7000 + packet.length - 16, 16);
  packet.writeUInt32BE(4, 18);
  packet[22] = 0x34;
  packet[37] = cid;
  packet.writeUInt16BE(0x7000 + packet.length - 38, 38);
  packet.writeUInt32BE(2, 40);
  packet.write('Rehearsal', 44, 'ascii');
  packet[108] = priority;
  packet.writeUInt16BE(sync, 109);
  packet[111] = sequence;
  packet[112] = options;
  packet.writeUInt16BE(universe, 113);
  packet.writeUInt16BE(0x7000 + packet.length - 115, 115);
  packet.set([2, 0xa1, 0, 0, 0, 1], 117);
  packet.writeUInt16BE(slots.length + 1, 123);
  packet[125] = startCode;
  packet.set(slots, 126);
  return packet;
}
