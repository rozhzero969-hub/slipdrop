import { MAP } from './detect'

export const INPUT = 256

interface Exports {
  memory: WebAssembly.Memory
  alloc(n: number): number
  load(ptr: number, len: number): number
  run(): number
}

/** Runs the receipt-finding network on a 256x256 RGBA picture. */
export class Engine {
  private constructor(private x: Exports, private input: number) {}

  static async start(wasm: BufferSource, model: Uint8Array) {
    const { instance } = (await WebAssembly.instantiate(wasm)) as unknown as WebAssembly.WebAssemblyInstantiatedSource
    const x = instance.exports as unknown as Exports
    const at = x.alloc(model.length)
    new Uint8Array(x.memory.buffer).set(model, at)
    return new Engine(x, x.load(at, model.length))
  }

  run(rgba: Uint8ClampedArray | Uint8Array): Float32Array {
    new Uint8Array(this.x.memory.buffer).set(rgba, this.input)
    const out = this.x.run()
    return new Float32Array(this.x.memory.buffer, out, MAP * MAP * 3).slice()
  }
}
