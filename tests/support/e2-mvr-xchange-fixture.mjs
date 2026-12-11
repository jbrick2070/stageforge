const layerId = '2B69AAAD-C534-4B52-9037-A22DC1AB6451';
const classId = '2B69AAAD-C534-4B52-9037-A22DC1AB6452';

export function localOrganization(trussId) {
  return {
    layers: [{ id: layerId, name: 'Tour rig' }],
    classes: [{ id: classId, name: 'Main stage' }],
    members: [
      { object: `truss:${trussId}`, layerId, classIds: [classId], fields: { department: 'Lighting' } },
      { object: 'wall:side-led', layerId },
    ],
  };
}

export const edgeCrowd = {
  generatorVersion: 1, seed: 91, zones: [], exclusions: [],
  placements: [{ id: 'audience-edge', modelId: 'stageforge-human-v1', pose: 'standing', position: { x: 8, y: 0, z: 10 }, yaw: 0 }],
};
