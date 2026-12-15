# Basis Universal transcoder

These files expose the Basis API used by Three.js `KTX2Loader`. The build disables dynamic JavaScript generation so Desktop can enable WebAssembly without enabling JavaScript eval. The wrapper receives the bundled WASM bytes from the worker initializer.

- Basis Universal tag `v1_50_0_2`, commit `b76a431c6a39c07fe8bb2edf1cbf44781150ed6b`. [Source](https://github.com/BinomialLLC/basis_universal/tree/v1_50_0_2)
- Emscripten SDK `4.0.23`. [Toolchain](https://github.com/emscripten-core/emsdk/tree/4.0.23)
- [Distribution licences](../../../../public/licenses/basis-universal.txt)

From a checkout of that Basis revision with the specified Emscripten SDK active, set `CMAKE_CXX_STANDARD` to `17` in `webgl/transcoder/CMakeLists.txt` for the SDK's Embind headers. Run CMake from the checkout root.

```sh
emcmake cmake -S webgl/transcoder -B build-transcoder \
  -DCMAKE_POLICY_VERSION_MINIMUM=3.5 -DCMAKE_BUILD_TYPE=Release \
  "-DCMAKE_EXE_LINKER_FLAGS=-sDYNAMIC_EXECUTION=0 -sEMBIND_AOT=1 -sENVIRONMENT=worker -sINCOMING_MODULE_JS_API=wasmBinary,onRuntimeInitialized -sEXPORTED_RUNTIME_METHODS=HEAP8"
cmake --build build-transcoder --parallel
```

| Output | SHA-256 |
| --- | --- |
| `basis_transcoder.js` | `1d6d414927a8eb553854e8d127643367bbc5105e03867d550f1cbcda2fd69777` |
| `basis_transcoder.wasm` | `cd6ffcaba9c38e6b884fa945b13095de173005281a9a58855d67931562dfa062` |
