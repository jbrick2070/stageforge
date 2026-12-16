import type { CableBookDocument, CablePort } from '../types/cableBookTypes';

/** Keep cable book bounded inside D2 16 MiB undo history and 4 MiB session recovery. */
export const MAX_CABLE_BOOK_BYTES = 512 * 1024;

export type SchemaInvalidFn = (path: string, reason: string) => never;

function checkUniquePorts(ports: readonly CablePort[], basePath: string, invalid: SchemaInvalidFn): Map<string, CablePort> {
  const byId = new Map<string, CablePort>();
  for (let i = 0; i < ports.length; i++) {
    const port = ports[i];
    if (!port.label.trim()) invalid(`${basePath}[${i}].label`, 'must not be blank');
    if (byId.has(port.id)) invalid(`${basePath}[${i}].id`, 'duplicates another port ID on this device');
    byId.set(port.id, port);
  }
  return byId;
}

/**
 * Semantic validator attached lazily via `showSchemaLoaders.ts` for Show v27+.
 *
 * Intentionally ALLOWS dangling targets, missing ports (after model/port changes),
 * unfinished runs (missing `from`/`to`), duplicate port attachments, and all self-loops
 * so deleting a fixture/device never blocks saving and G1/G2 can surface visible diagnostics
 * while D2 Undo reconnects to the exact original durable ID.
 */
export function validateCableBookSchema(
  show: { cableBook?: CableBookDocument },
  invalid: SchemaInvalidFn,
): void {
  const book = show.cableBook;
  if (!book) return;

  if (new TextEncoder().encode(JSON.stringify(book)).byteLength > MAX_CABLE_BOOK_BYTES) {
    invalid('show.cableBook', 'exceeds the 512 KiB limit');
  }

  const deviceIds = new Set<string>();
  for (let i = 0; i < book.devices.length; i++) {
    const device = book.devices[i];
    const basePath = `show.cableBook.devices[${i}]`;
    if (!device.name.trim()) invalid(`${basePath}.name`, 'must not be blank');
    if (deviceIds.has(device.id)) invalid(`${basePath}.id`, 'duplicates another cable device ID');
    deviceIds.add(device.id);

    const portsById = checkUniquePorts(device.ports, `${basePath}.ports`, invalid);
    const internals = device.internals ?? [];
    for (let j = 0; j < internals.length; j++) {
      const link = internals[j];
      const linkPath = `${basePath}.internals[${j}]`;
      const fromPort = portsById.get(link.fromPortId);
      const toPort = portsById.get(link.toPortId);
      if (!fromPort) invalid(`${linkPath}.fromPortId`, 'does not match a port on this device');
      if (!toPort) invalid(`${linkPath}.toPortId`, 'does not match a port on this device');
      if (link.fromCircuit !== undefined && fromPort.circuits !== undefined && link.fromCircuit > fromPort.circuits) {
        invalid(`${linkPath}.fromCircuit`, 'exceeds the source port circuit count');
      }
      if (link.toCircuit !== undefined && toPort.circuits !== undefined && link.toCircuit > toPort.circuits) {
        invalid(`${linkPath}.toCircuit`, 'exceeds the destination port circuit count');
      }
    }
  }

  const unitTargets = new Set<string>();
  for (let i = 0; i < (book.unitPorts?.length ?? 0); i++) {
    const entry = book.unitPorts![i];
    const basePath = `show.cableBook.unitPorts[${i}]`;
    if (unitTargets.has(entry.target)) invalid(`${basePath}.target`, 'duplicates another unit port override target');
    unitTargets.add(entry.target);
    checkUniquePorts(entry.ports, `${basePath}.ports`, invalid);
  }

  const runIds = new Set<string>();
  for (let i = 0; i < book.runs.length; i++) {
    const run = book.runs[i];
    if (runIds.has(run.id)) invalid(`show.cableBook.runs[${i}].id`, 'duplicates another cable run ID');
    runIds.add(run.id);
  }

  const stockTableIds = new Set<string>();
  for (let i = 0; i < (book.stockTables?.length ?? 0); i++) {
    const table = book.stockTables![i];
    const basePath = `show.cableBook.stockTables[${i}]`;
    if (!table.name.trim()) invalid(`${basePath}.name`, 'must not be blank');
    if (stockTableIds.has(table.id)) invalid(`${basePath}.id`, 'duplicates another stock table ID');
    stockTableIds.add(table.id);
  }

  const profileIds = new Set<string>();
  for (let i = 0; i < (book.profiles?.length ?? 0); i++) {
    const profile = book.profiles![i];
    const basePath = `show.cableBook.profiles[${i}]`;
    if (!profile.name.trim()) invalid(`${basePath}.name`, 'must not be blank');
    if (profileIds.has(profile.id)) invalid(`${basePath}.id`, 'duplicates another rule profile ID');
    profileIds.add(profile.id);
    if (
      profile.maxVoltageDropWarnPct !== undefined &&
      profile.maxVoltageDropFailPct !== undefined &&
      profile.maxVoltageDropWarnPct > profile.maxVoltageDropFailPct
    ) {
      invalid(`${basePath}.maxVoltageDropWarnPct`, 'must not exceed maxVoltageDropFailPct');
    }
  }
}
