/** 3D spatialiser: zero-alloc Doppler/pan/ITD/pinna/elevation/air-LPF + stateful stereo processor. */

import type { ListenerState, SpatialInput, SpatialParams, Vec3 } from '../types';
import { clamp, clamp01, DelayLine, finiteOr, lerp, SmoothedBiquad } from './primitives';

const SPEED_OF_SOUND = 343;
const MAX_ITD_MS = 0.5;
const OVERHEAD_DECOR_SAMPLES = 2.0;

export interface MutableSpatialParams {
  distance: number;
  azimuth: number;
  elevation: number;
  frontDot: number;
  doppler: number;
  gain: number;
  pan: number;
  itdMs: number;
  rearShelfDb: number;
  airLpHz: number;
  overheadAmount: number;
}

export function createMutableSpatialParams(): MutableSpatialParams {
  return {
    distance: 0,
    azimuth: 0,
    elevation: 0,
    frontDot: 1,
    doppler: 1,
    gain: 1,
    pan: 0,
    itdMs: 0,
    rearShelfDb: 0,
    airLpHz: 18_000,
    overheadAmount: 0,
  };
}

/** Zero-allocation 3D spatial calculation writing directly into `out`. */
export function computeSpatialParamsInto(
  listener: ListenerState,
  sourcePos: Vec3,
  sourceVel: Vec3,
  dRef: number,
  out: MutableSpatialParams,
): MutableSpatialParams {
  const lpx = finiteOr(listener.pos[0], 0);
  const lpy = finiteOr(listener.pos[1], 0);
  const lpz = finiteOr(listener.pos[2], 0);
  const spx = finiteOr(sourcePos[0], lpx);
  const spy = finiteOr(sourcePos[1], lpy);
  const spz = finiteOr(sourcePos[2], lpz);

  const dx = spx - lpx;
  const dy = spy - lpy;
  const dz = spz - lpz;
  const distance = Math.hypot(dx, dy, dz);

  let nx = 0;
  let ny = 0;
  let nz = -1;
  if (distance > 1e-5) {
    const inv = 1 / distance;
    nx = dx * inv;
    ny = dy * inv;
    nz = dz * inv;
  }

  const fx = finiteOr(listener.fwd[0], 0);
  const fy = finiteOr(listener.fwd[1], 0);
  const fz = finiteOr(listener.fwd[2], -1);
  const rx = finiteOr(listener.right[0], 1);
  const ry = finiteOr(listener.right[1], 0);
  const rz = finiteOr(listener.right[2], 0);

  // Right-handed up = right x fwd
  const ux = ry * fz - rz * fy;
  const uy = rz * fx - rx * fz;
  const uz = rx * fy - ry * fx;

  const frontDot = clamp(fx * nx + fy * ny + fz * nz, -1, 1);
  const rightDot = clamp(rx * nx + ry * ny + rz * nz, -1, 1);
  const upDot = clamp(ux * nx + uy * ny + uz * nz, -1, 1);

  const azimuth = Math.atan2(rightDot, frontDot);
  const elevation = Math.asin(upDot);

  const collapse = clamp01(distance / 3);
  const pan = clamp(rightDot * collapse, -1, 1);
  const itdMs = pan * MAX_ITD_MS;

  // Rear pinna high-shelf: -3.5 dB above 3.5 kHz (design spec; ~ -2.8 dB at 6 kHz)
  const rearAmount = clamp01(-frontDot);
  const rearShelfDb = -3.5 * rearAmount;

  // Overhead cue for helicopter / elevated sources
  const overheadAmount = clamp01((upDot - 0.25) / 0.75);

  const ref = Math.max(0.5, finiteOr(dRef, 10));
  const gain = 1 / (1 + Math.pow(distance / ref, 1.35));
  const airLpHz = lerp(18_000, 1_100, Math.pow(clamp01(distance / 140), 0.7));

  const lvx = finiteOr(listener.vel[0], 0);
  const lvy = finiteOr(listener.vel[1], 0);
  const lvz = finiteOr(listener.vel[2], 0);
  const svx = finiteOr(sourceVel[0], 0);
  const svy = finiteOr(sourceVel[1], 0);
  const svz = finiteOr(sourceVel[2], 0);

  const vL = lvx * nx + lvy * ny + lvz * nz;
  const vS = svx * nx + svy * ny + svz * nz;
  const denom = Math.max(40, SPEED_OF_SOUND + vS);
  const doppler = clamp((SPEED_OF_SOUND + vL) / denom, 0.65, 1.55);

  out.distance = distance;
  out.azimuth = azimuth;
  out.elevation = elevation;
  out.frontDot = frontDot;
  out.doppler = doppler;
  out.gain = gain;
  out.pan = pan;
  out.itdMs = itdMs;
  out.rearShelfDb = rearShelfDb;
  out.airLpHz = airLpHz;
  out.overheadAmount = overheadAmount;
  return out;
}

/** Convenience allocating wrapper over `computeSpatialParamsInto`. */
export function computeSpatialParams(input: SpatialInput): SpatialParams {
  return computeSpatialParamsInto(
    input.listener,
    input.sourcePos,
    input.sourceVel,
    input.dRef,
    createMutableSpatialParams(),
  );
}

/** Tracks camera listener velocity across frames and snaps cleanly on camera cuts. */
export class ListenerTracker {
  private readonly prev = new Float64Array(3);
  private initialized = false;
  readonly vel: [number, number, number] = [0, 0, 0];

  update(pos: Vec3, dt: number, cut: boolean, fallbackVel: Vec3 = [0, 0, 0]): Vec3 {
    const px = Number.isFinite(pos[0]) ? pos[0] : this.prev[0]!;
    const py = Number.isFinite(pos[1]) ? pos[1] : this.prev[1]!;
    const pz = Number.isFinite(pos[2]) ? pos[2] : this.prev[2]!;
    const safeDt = Number.isFinite(dt) ? dt : 0;
    if (!this.initialized || cut || safeDt <= 1e-5) {
      this.prev[0] = px;
      this.prev[1] = py;
      this.prev[2] = pz;
      const fx = Number.isFinite(fallbackVel[0]) ? clamp(fallbackVel[0], -180, 180) : 0;
      const fy = Number.isFinite(fallbackVel[1]) ? clamp(fallbackVel[1], -180, 180) : 0;
      const fz = Number.isFinite(fallbackVel[2]) ? clamp(fallbackVel[2], -180, 180) : 0;
      if (this.vel[0] !== fx) this.vel[0] = fx;
      if (this.vel[1] !== fy) this.vel[1] = fy;
      if (this.vel[2] !== fz) this.vel[2] = fz;
      this.initialized = true;
      return this.vel;
    }
    const dx = px - this.prev[0]!;
    const dy = py - this.prev[1]!;
    const dz = pz - this.prev[2]!;
    if (dx === 0 && dy === 0 && dz === 0) {
      if (this.vel[0] !== 0) this.vel[0] = 0;
      if (this.vel[1] !== 0) this.vel[1] = 0;
      if (this.vel[2] !== 0) this.vel[2] = 0;
      return this.vel;
    }
    const invDt = 1 / safeDt;
    this.vel[0] = clamp(dx * invDt, -180, 180);
    this.vel[1] = clamp(dy * invDt, -180, 180);
    this.vel[2] = clamp(dz * invDt, -180, 180);
    this.prev[0] = px;
    this.prev[1] = py;
    this.prev[2] = pz;
    return this.vel;
  }

  reset(): void {
    this.initialized = false;
    this.prev.fill(0);
    this.vel[0] = 0;
    this.vel[1] = 0;
    this.vel[2] = 0;
  }
}

/**
 * Stateful binaural-lite spatialiser for mono source -> stereo output.
 * Zero steady-state allocations: uses block-level filter processing and reusable scratch params.
 */
export class SpatialProcessor {
  private readonly airLp: SmoothedBiquad;
  private readonly rearShelf: SmoothedBiquad;
  private readonly elevShelf: SmoothedBiquad;
  private readonly delayL: DelayLine;
  private readonly delayR: DelayLine;
  private readonly smoothCoeff: number;
  private readonly scratch = createMutableSpatialParams();
  private monoBuf: Float32Array;

  private gain = 1;
  private targetGain = 1;
  private pan = 0;
  private targetPan = 0;
  private cachedGainL = Math.SQRT1_2;
  private cachedGainR = Math.SQRT1_2;
  private cachedPan = 0;
  private itdSamples = 0;
  private targetItdSamples = 0;
  private doppler = 1;
  private targetDoppler = 1;
  private overhead = 0;
  private targetOverhead = 0;

  constructor(private readonly sampleRate: number, initialBlockSize = 128) {
    this.airLp = new SmoothedBiquad('lowpass', sampleRate, 18_000, 0.7071, 0, 0.015);
    this.rearShelf = new SmoothedBiquad('highshelf', sampleRate, 3_500, 0.7071, 0, 0.015);
    this.elevShelf = new SmoothedBiquad('highshelf', sampleRate, 5_000, 0.7071, 0, 0.02);
    const maxDelay = Math.ceil((MAX_ITD_MS / 1000) * sampleRate + OVERHEAD_DECOR_SAMPLES) + 8;
    this.delayL = new DelayLine(maxDelay);
    this.delayR = new DelayLine(maxDelay);
    this.smoothCoeff = 1 - Math.exp(-1 / (0.02 * sampleRate));
    this.monoBuf = new Float32Array(initialBlockSize);
  }

  get currentDoppler(): number {
    return this.doppler;
  }

  hasSubnormalState(): boolean {
    return (
      this.airLp.hasSubnormalState() ||
      this.rearShelf.hasSubnormalState() ||
      this.elevShelf.hasSubnormalState()
    );
  }

  /** Zero-allocation spatial state update from raw listener + source kinematics. */
  updateFrom(
    listener: ListenerState,
    sourcePos: Vec3,
    sourceVel: Vec3,
    dRef: number,
    snap = false,
  ): SpatialParams {
    const p = computeSpatialParamsInto(listener, sourcePos, sourceVel, dRef, this.scratch);
    this.targetGain = p.gain;
    this.targetPan = p.pan;
    this.targetItdSamples = (p.itdMs / 1000) * this.sampleRate;
    this.targetDoppler = p.doppler;
    this.targetOverhead = p.overheadAmount;

    const elevDb = p.overheadAmount * 2.5;
    if (snap) {
      this.gain = this.targetGain;
      this.pan = this.targetPan;
      this.itdSamples = this.targetItdSamples;
      this.doppler = this.targetDoppler;
      this.overhead = this.targetOverhead;
      this.updatePanGains(this.pan);
      this.airLp.snap(p.airLpHz, 0.7071);
      this.rearShelf.snap(3_500, 0.7071, p.rearShelfDb);
      this.elevShelf.snap(5_000, 0.7071, elevDb);
    } else {
      this.airLp.setTarget(p.airLpHz, 0.7071);
      this.rearShelf.setTarget(3_500, 0.7071, p.rearShelfDb);
      this.elevShelf.setTarget(5_000, 0.7071, elevDb);
    }
    return p;
  }

  update(input: SpatialInput): SpatialParams {
    return this.updateFrom(
      input.listener,
      input.sourcePos,
      input.sourceVel,
      input.dRef,
      input.snap ?? false,
    );
  }

  private updatePanGains(pan: number): void {
    const panEff = clamp(pan * 0.85, -0.85, 0.85);
    const angle = (panEff + 1) * (Math.PI * 0.25);
    this.cachedGainL = Math.cos(angle);
    this.cachedGainR = Math.sin(angle);
    this.cachedPan = pan;
  }

  reset(): void {
    this.airLp.reset();
    this.rearShelf.reset();
    this.elevShelf.reset();
    this.delayL.reset();
    this.delayR.reset();
  }

  /** Spatialise mono `input` into stereo `outL`/`outR` (accumulates when `accumulate` is true). */
  processBlock(
    input: Float32Array,
    outL: Float32Array,
    outR: Float32Array,
    accumulate = false,
    count = input.length,
  ): void {
    if (count > this.monoBuf.length) {
      this.monoBuf = new Float32Array(count);
    }
    const mono = this.monoBuf;
    // Block-level filtering avoids per-sample method calls and boxed doubles
    this.airLp.processBlockTo(input, mono, count);
    this.rearShelf.processBlock(mono, count);
    this.elevShelf.processBlock(mono, count);

    const c = this.smoothCoeff;
    let gain = this.gain;
    const targetGain = this.targetGain;
    let pan = this.pan;
    const targetPan = this.targetPan;
    let itd = this.itdSamples;
    const targetItd = this.targetItdSamples;
    let doppler = this.doppler;
    const targetDoppler = this.targetDoppler;
    let overhead = this.overhead;
    const targetOverhead = this.targetOverhead;

    let gainL = this.cachedGainL;
    let gainR = this.cachedGainR;
    let cachedPan = this.cachedPan;

    const bufL = this.delayL.buf;
    const bufR = this.delayR.buf;
    const maskL = this.delayL.mask;
    const maskR = this.delayR.mask;
    let wL = this.delayL.writeIdx;
    let wR = this.delayR.writeIdx;
    const maxDL = maskL - 2;
    const maxDR = maskR - 2;

    for (let i = 0; i < count; i++) {
      gain += (targetGain - gain) * c;
      pan += (targetPan - pan) * c;
      itd += (targetItd - itd) * c;
      doppler += (targetDoppler - doppler) * c;
      overhead += (targetOverhead - overhead) * c;

      if (Math.abs(pan - cachedPan) > 1e-4) {
        const panEff = clamp(pan * 0.85, -0.85, 0.85);
        const angle = (panEff + 1) * (Math.PI * 0.25);
        gainL = Math.cos(angle);
        gainR = Math.sin(angle);
        cachedPan = pan;
      }

      const shaped = mono[i]! * gain;
      // Bilateral smooth overhead decorrelation (baseline +1 sample each, ±0.8 sample offset when overhead)
      const baseDecor = overhead * (OVERHEAD_DECOR_SAMPLES * 0.5);
      const dL = clamp((itd > 0 ? itd : 0) + baseDecor * 1.4, 0, maxDL);
      const dR = clamp((itd < 0 ? -itd : 0) + baseDecor * 0.6, 0, maxDR);

      bufL[wL] = shaped * gainL;
      bufR[wR] = shaped * gainR;

      const dIntL = Math.floor(dL);
      const fracL = dL - dIntL;
      const i0L = (wL - dIntL) & maskL;
      const i1L = (i0L - 1) & maskL;
      const sL = bufL[i0L]! + (bufL[i1L]! - bufL[i0L]!) * fracL;

      const dIntR = Math.floor(dR);
      const fracR = dR - dIntR;
      const i0R = (wR - dIntR) & maskR;
      const i1R = (i0R - 1) & maskR;
      const sR = bufR[i0R]! + (bufR[i1R]! - bufR[i0R]!) * fracR;

      wL = (wL + 1) & maskL;
      wR = (wR + 1) & maskR;

      if (accumulate) {
        outL[i] = outL[i]! + sL;
        outR[i] = outR[i]! + sR;
      } else {
        outL[i] = sL;
        outR[i] = sR;
      }
    }

    this.delayL.writeIdx = wL;
    this.delayR.writeIdx = wR;
    this.gain = gain;
    this.pan = pan;
    this.cachedGainL = gainL;
    this.cachedGainR = gainR;
    this.cachedPan = cachedPan;
    this.itdSamples = itd;
    this.doppler = doppler;
    this.overhead = overhead;
  }
}
