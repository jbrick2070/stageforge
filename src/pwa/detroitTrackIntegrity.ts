interface DetroitTrackIntegrity {
  readonly bytes: number;
  readonly sha256: string;
}

// Shipped MP3 assets in public/demo/detroit. The unit test checks the bytes and digest of every track.
export const DETROIT_TRACK_INTEGRITY: Readonly<Record<string, DetroitTrackIntegrity>> = {
  '01-intro.mp3': { bytes: 4397612, sha256: 'ebe3aee18e81117b0f8efd95884a193791f97f0285f32611f3c49abfd6d59d19' },
  '02-detroit.mp3': { bytes: 4672172, sha256: '883340232dd74b66c2442f71077b81ae8efae066874c55f1f69e84e9509ab142' },
  '03-love-for-sale.mp3': { bytes: 3691820, sha256: '339f92d8fcb1053f50532509c38d0e8e921ad18a392de7b2909ec1e02b005328' },
  '04-videoland-theme.mp3': { bytes: 4611500, sha256: 'c6c03a2509bbdbd48efaf7fb6285cefdf4285c8cd54646d6acc5b143bf995336' },
  '05-movement.mp3': { bytes: 5200172, sha256: '4d2972e6fd5a7575a73bdd3e43de3cbf9c26d75db6b7ec0506d5f2390ce1719e' },
  '06-when-love-hits-the-floor.mp3': { bytes: 5728940, sha256: '3b44d8de4268823dfd3db609501d377323bfb2afb6d27671594b6ee5f67da440' },
  '07-the-trail.mp3': { bytes: 4395692, sha256: '1626a35de169156cf60a6e464b0f1e062ea8176c788991f356039c77de5563d7' },
};
