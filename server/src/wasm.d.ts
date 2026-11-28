// Wrangler (and the tests' Miniflare) import a .wasm file as a compiled
// WebAssembly.Module (the CompiledWasm rule, on by default).
declare module "*.wasm" {
  const module: WebAssembly.Module;
  export default module;
}
