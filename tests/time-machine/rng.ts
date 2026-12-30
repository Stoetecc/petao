/**
 * PRNG determinista (splitmix64 -> sfc32) para el motor Time-Machine.
 * Prohibido usar Math.random() en cualquier módulo de simulación.
 */

function fnv1a64(input: string): bigint {
  let hash = 0xcbf29ce484222325n;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= BigInt(input.charCodeAt(i));
    hash = BigInt.asUintN(64, hash * 0x100000001b3n);
  }
  return hash;
}

function splitmix64Next(state: bigint): { value: bigint; nextState: bigint } {
  const nextState = BigInt.asUintN(64, state + 0x9e3779b97f4a7c15n);
  let z = nextState;
  z = BigInt.asUintN(64, (z ^ (z >> 30n)) * 0xbf58476d1ce4e5b9n);
  z = BigInt.asUintN(64, (z ^ (z >> 27n)) * 0x94d049bb133111ebn);
  z = BigInt.asUintN(64, z ^ (z >> 31n));
  return { value: z, nextState };
}

export class SeededRng {
  private a: number;
  private b: number;
  private c: number;
  private d: number;
  private spareNormal: number | null = null;

  constructor(readonly seed: string) {
    let sm = fnv1a64(seed);
    const s1 = splitmix64Next(sm);
    sm = s1.nextState;
    const s2 = splitmix64Next(sm);
    this.a = Number(s1.value & 0xffffffffn) >>> 0;
    this.b = Number((s1.value >> 32n) & 0xffffffffn) >>> 0;
    this.c = Number(s2.value & 0xffffffffn) >>> 0;
    this.d = Number((s2.value >> 32n) & 0xffffffffn) >>> 0;
    // Warm up sfc32
    for (let i = 0; i < 12; i += 1) {
      this.nextUint32();
    }
  }

  nextUint32(): number {
    this.a >>>= 0;
    this.b >>>= 0;
    this.c >>>= 0;
    this.d >>>= 0;
    let t = (this.a + this.b) | 0;
    this.a = this.b ^ (this.b >>> 9);
    this.b = (this.c + (this.c << 3)) | 0;
    this.c = (this.c << 21) | (this.c >>> 11);
    this.d = (this.d + 1) | 0;
    t = (t + this.d) | 0;
    this.c = (this.c + t) | 0;
    return t >>> 0;
  }

  /** Uniforme en [0, 1) */
  nextFloat(): number {
    return this.nextUint32() / 4294967296;
  }

  nextRange(min: number, max: number): number {
    return min + this.nextFloat() * (max - min);
  }

  nextInt(min: number, maxInclusive: number): number {
    if (maxInclusive <= min) return min;
    return min + Math.floor(this.nextFloat() * (maxInclusive - min + 1));
  }

  bernoulli(probability: number): boolean {
    if (probability <= 0) return false;
    if (probability >= 1) return true;
    return this.nextFloat() < probability;
  }

  /** Distribución normal N(mean, sd) vía Box-Muller con caché */
  normal(mean = 0, sd = 1): number {
    if (sd <= 0) return mean;
    if (this.spareNormal !== null) {
      const val = this.spareNormal;
      this.spareNormal = null;
      return mean + sd * val;
    }
    let u = 0;
    let v = 0;
    while (u <= 1e-12) u = this.nextFloat();
    v = this.nextFloat();
    const mag = Math.sqrt(-2 * Math.log(u));
    const z0 = mag * Math.cos(2 * Math.PI * v);
    const z1 = mag * Math.sin(2 * Math.PI * v);
    this.spareNormal = z1;
    return mean + sd * z0;
  }

  truncatedNormal(mean: number, sd: number, min: number, max: number): number {
    for (let i = 0; i < 8; i += 1) {
      const val = this.normal(mean, sd);
      if (val >= min && val <= max) return val;
    }
    return Math.min(max, Math.max(min, mean));
  }

  logNormalFromMedianCv(median: number, cv: number): number {
    const safeMedian = Math.max(1e-6, median);
    const sigma = Math.sqrt(Math.log(1 + cv * cv));
    return safeMedian * Math.exp(this.normal(0, sigma));
  }

  ar1Step(prev: number, rho: number, innovationSd: number): number {
    return rho * prev + this.normal(0, innovationSd);
  }

  pick<T>(items: ReadonlyArray<T>): T {
    if (items.length === 0) {
      throw new Error('SeededRng.pick llamado sobre array vacío');
    }
    return items[this.nextInt(0, items.length - 1)]!;
  }

  shuffle<T>(items: ReadonlyArray<T>): T[] {
    const out = [...items];
    for (let i = out.length - 1; i > 0; i -= 1) {
      const j = this.nextInt(0, i);
      const tmp = out[i]!;
      out[i] = out[j]!;
      out[j] = tmp;
    }
    return out;
  }
}
