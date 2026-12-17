# Third-Party Notices

StageForge 3D bundles the following vendored third-party libraries in addition to the runtime npm dependencies collected into `THIRD_PARTY_NOTICES.txt` during desktop packaging (`desktop/prepare.mjs`).

Every bundled dependency and vendored file must satisfy StageForge's permissive SPDX license allowlist (`MIT`, `ISC`, `BSD-2-Clause`, `BSD-3-Clause`, `0BSD`, `Apache-2.0`). Desktop packaging verifies the capture muxers and Basis transcoder against `src/capture/vendor/manifest.json` and `src/engine/vendor/basis/manifest.json`.

## User GLB codecs supplied by Three.js 0.187.0

- Basis Universal `basis_transcoder.js` and `basis_transcoder.wasm` rebuilt from Binomial LLC's `v1_50_0_2` tag for use with Three.js `KTX2Loader`. Source, build flags, and hashes are in [the transcoder build record](src/engine/vendor/basis/README.md). Distribution includes Basis Universal (Apache-2.0), Zstandard (BSD-3-Clause), and Emscripten runtime code (MIT) with their [licence texts](public/licenses/basis-universal.txt).
- Meshoptimizer `meshopt_decoder.module.js` from Three.js `examples/jsm/libs/`. Copyright (c) 2016–2026 Arseny Kapoulkine. Distributed under the [MIT License](https://github.com/zeux/meshoptimizer/blob/master/LICENSE.md).
- KTX-Parse and zstddec from Three.js `examples/jsm/libs/`. Copyright (c) 2020 Don McCurdy. Both use the MIT License. The Zstandard binary embedded in zstddec is distributed under BSD-3-Clause. [KTX-Parse license](https://github.com/donmccurdy/KTX-Parse/blob/main/LICENSE) · [zstddec license](https://github.com/donmccurdy/zstddec-wasm/blob/v0.0.2/LICENSE)
- Three.js `KTX2Loader` and `GLTFLoader`. Copyright Three.js Authors. Distributed under the [MIT License](https://github.com/mrdoob/three.js/blob/dev/LICENSE).

## Venue PBR textures generated with Comfy Tatami — Apache-2.0

- Seamless venue PBR texture maps under `public/textures/venue/` (`fox-plaster`, `fox-gold-trim`, `fox-velvet`, `fox-carpet`, `russell-brick`, `industrial-concrete`, `club-wood`, `bar-slate`, `stage-marley`, `acoustic-panel`, `stage-muslin`, `speaker-tolex`, `lagoon-stone`) were generated locally using Comfy Org's open-weight **Comfy Tatami** PBR estimation model (`Comfy-Org/Comfy-Tatami`, [Apache-2.0 License](https://www.apache.org/licenses/LICENSE-2.0)).

---

## mp4-muxer 5.2.2 — MIT

- Source: `https://registry.npmjs.org/mp4-muxer/-/mp4-muxer-5.2.2.tgz`
- Vendored files: `src/capture/vendor/mp4Muxer.mjs`, `src/capture/vendor/mp4Muxer.d.mts`
- License file: `src/capture/vendor/LICENSE.mp4-muxer.txt`

```text
MIT License

Copyright (c) 2023 Vanilagy

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

---

## webm-muxer 5.1.4 — MIT

- Source: `https://registry.npmjs.org/webm-muxer/-/webm-muxer-5.1.4.tgz`
- Vendored files: `src/capture/vendor/webmMuxer.mjs`, `src/capture/vendor/webmMuxer.d.mts`
- License file: `src/capture/vendor/LICENSE.webm-muxer.txt`

```text
MIT License

Copyright (c) 2022 Vanilagy

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```
