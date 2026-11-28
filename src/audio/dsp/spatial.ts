/** 3D spatialiser: zero-alloc Doppler/pan/ITD/pinna/elevation/air-LPF + stateful stereo processor. */

import type { ListenerState, SpatialInput, SpatialParams, Vec3 } from '../types';
import { clamp, DelayLine, SmoothedBiquad } from './primitives';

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
    distance: 0, azimuth: 0, elevation: 0, frontDot: 1, doppler: 1,
    gain: 1, pan: 0, itdMs: 0, rearShelfDb: 0, airLpHz: 18_000, overheadAmount: 0,
  };
}

// Float64Array output layout for completely unboxed spatial computation
const P_DIST = 0;
const P_AZ = 1;
const P_EL = 2;
const P_FDOT = 3;
const P_DOPP = 4;
const P_GAIN = 5;
const P_PAN = 6;
const P_ITD = 7;
const P_REAR = 8;
const P_LP = 9;
const P_OVER = 10;

/** Zero-allocation spatial computation into a Float64Array(11) buffer (never boxes HeapNumbers). */
export function computeSpatialRaw(
  listener: ListenerState,
  sourcePos: Vec3,
  sourceVel: Vec3,
  dRef: number,
  out: Float64Array,
): void {
  const lp0 = listener.pos[0], lp1 = listener.pos[1], lp2 = listener.pos[2];
  const lpx = lp0 - lp0 === 0 ? lp0 : 0;
  const lpy = lp1 - lp1 === 0 ? lp1 : 0;
  const lpz = lp2 - lp2 === 0 ? lp2 : 0;
  const sp0 = sourcePos[0], sp1 = sourcePos[1], sp2 = sourcePos[2];
  const spx = sp0 - sp0 === 0 ? sp0 : lpx;
  const spy = sp1 - sp1 === 0 ? sp1 : lpy;
  const spz = sp2 - sp2 === 0 ? sp2 : lpz;

  const dx = spx - lpx;
  const dy = spy - lpy;
  const dz = spz - lpz;
  const distance = Math.sqrt(dx * dx + dy * dy + dz * dz);

  let nx = 0, ny = 0, nz = -1;
  if (distance > 1e-5) {
    const inv = 1 / distance;
    nx = dx * inv; ny = dy * inv; nz = dz * inv;
  }

  const f0 = listener.fwd[0], f1 = listener.fwd[1], f2 = listener.fwd[2];
  const fx = f0 - f0 === 0 ? f0 : 0;
  const fy = f1 - f1 === 0 ? f1 : 0;
  const fz = f2 - f2 === 0 ? f2 : -1;
  const r0 = listener.right[0], r1 = listener.right[1], r2 = listener.right[2];
  const rx = r0 - r0 === 0 ? r0 : 1;
  const ry = r1 - r1 === 0 ? r1 : 0;
  const rz = r2 - r2 === 0 ? r2 : 0;

  const ux = ry * fz - rz * fy;
  const uy = rz * fx - rx * fz;
  const uz = rx * fy - ry * fx;

  const fDotRaw = fx * nx + fy * ny + fz * nz;
  const frontDot = fDotRaw < -1 ? -1 : fDotRaw > 1 ? 1 : fDotRaw;
  const rDotRaw = rx * nx + ry * ny + rz * nz;
  const rightDot = rDotRaw < -1 ? -1 : rDotRaw > 1 ? 1 : rDotRaw;
  const uDotRaw = ux * nx + uy * ny + uz * nz;
  const upDot = uDotRaw < -1 ? -1 : uDotRaw > 1 ? 1 : uDotRaw;

  const collapse = distance >= 3 ? 1 : distance <= 0 ? 0 : distance / 3;
  const panRaw = rightDot * collapse;
  const pan = panRaw < -1 ? -1 : panRaw > 1 ? 1 : panRaw;
  const safeRef = dRef - dRef === 0 ? dRef : 10;
  const ref = safeRef > 0.5 ? safeRef : 0.5;

  const lv0 = listener.vel[0], lv1 = listener.vel[1], lv2 = listener.vel[2];
  const lvx = lv0 - lv0 === 0 ? lv0 : 0;
  const lvy = lv1 - lv1 === 0 ? lv1 : 0;
  const lvz = lv2 - lv2 === 0 ? lv2 : 0;
  const sv0 = sourceVel[0], sv1 = sourceVel[1], sv2 = sourceVel[2];
  const svx = sv0 - sv0 === 0 ? sv0 : 0;
  const svy = sv1 - sv1 === 0 ? sv1 : 0;
  const svz = sv2 - sv2 === 0 ? sv2 : 0;

  const vL = lvx * nx + lvy * ny + lvz * nz;
  const vS = svx * nx + svy * ny + svz * nz;
  const rawDen = SPEED_OF_SOUND + vS;
  const denom = rawDen > 40 ? rawDen : 40;
  const doppRaw = (SPEED_OF_SOUND + vL) / denom;
  const doppler = doppRaw < 0.65 ? 0.65 : doppRaw > 1.55 ? 1.55 : doppRaw;

  const distRatio = distance > 0 ? distance / ref : 0;
  const distNorm = distance >= 140 ? 1 : distance <= 0 ? 0 : distance / 140;
  const airLp = 18_000 + (1_100 - 18_000) * Math.pow(distNorm, 0.7);
  const rearAmt = frontDot < 0 ? -frontDot : 0;
  const overRaw = (upDot - 0.25) / 0.75;
  const over = overRaw < 0 ? 0 : overRaw > 1 ? 1 : overRaw;

  out[P_DIST] = distance;
  out[P_AZ] = Math.atan2(rightDot, frontDot);
  out[P_EL] = Math.asin(upDot);
  out[P_FDOT] = frontDot;
  out[P_DOPP] = doppler;
  out[P_GAIN] = 1 / (1 + Math.pow(distRatio, 1.35));
  out[P_PAN] = pan;
  out[P_ITD] = pan * MAX_ITD_MS;
  out[P_REAR] = -3.5 * rearAmt;
  out[P_LP] = airLp;
  out[P_OVER] = over;
}

const SHARED_RAW = new Float64Array(11);

/** Writes 3D spatial parameters into a caller-provided object struct. */
export function computeSpatialParamsInto(
  listener: ListenerState,
  sourcePos: Vec3,
  sourceVel: Vec3,
  dRef: number,
  out: MutableSpatialParams,
): MutableSpatialParams {
  computeSpatialRaw(listener, sourcePos, sourceVel, dRef, SHARED_RAW);
  out.distance = SHARED_RAW[P_DIST]!;
  out.azimuth = SHARED_RAW[P_AZ]!;
  out.elevation = SHARED_RAW[P_EL]!;
  out.frontDot = SHARED_RAW[P_FDOT]!;
  out.doppler = SHARED_RAW[P_DOPP]!;
  out.gain = SHARED_RAW[P_GAIN]!;
  out.pan = SHARED_RAW[P_PAN]!;
  out.itdMs = SHARED_RAW[P_ITD]!;
  out.rearShelfDb = SHARED_RAW[P_REAR]!;
  out.airLpHz = SHARED_RAW[P_LP]!;
  out.overheadAmount = SHARED_RAW[P_OVER]!;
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
  private readonly velArr = new Float64Array(3);
  private initialized = false;
  readonly vel: Vec3 = this.velArr as unknown as Vec3;

  update(pos: Vec3, dt: number, cut: boolean, fallbackVel: Vec3 = [0, 0, 0]): Vec3 {
    const p0 = pos[0], p1 = pos[1], p2 = pos[2];
    const px = p0 - p0 === 0 ? p0 : this.prev[0]!;
    const py = p1 - p1 === 0 ? p1 : this.prev[1]!;
    const pz = p2 - p2 === 0 ? p2 : this.prev[2]!;
    const safeDt = dt - dt === 0 ? dt : 0;
    const v = this.velArr;
    if (!this.initialized || cut || safeDt <= 1e-5) {
      this.prev[0] = px; this.prev[1] = py; this.prev[2] = pz;
      const f0 = fallbackVel[0], f1 = fallbackVel[1], f2 = fallbackVel[2];
      v[0] = f0 - f0 === 0 ? (f0 < -180 ? -180 : f0 > 180 ? 180 : f0) : 0;
      v[1] = f1 - f1 === 0 ? (f1 < -180 ? -180 : f1 > 180 ? 180 : f1) : 0;
      v[2] = f2 - f2 === 0 ? (f2 < -180 ? -180 : f2 > 180 ? 180 : f2) : 0;
      this.initialized = true;
      return this.vel;
    }
    const dx = px - this.prev[0]!;
    const dy = py - this.prev[1]!;
    const dz = pz - this.prev[2]!;
    if (dx === 0 && dy === 0 && dz === 0) {
      v[0] = 0; v[1] = 0; v[2] = 0;
      return this.vel;
    }
    const invDt = 1 / safeDt;
    const vx = dx * invDt, vy = dy * invDt, vz = dz * invDt;
    v[0] = vx < -180 ? -180 : vx > 180 ? 180 : vx;
    v[1] = vy < -180 ? -180 : vy > 180 ? 180 : vy;
    v[2] = vz < -180 ? -180 : vz > 180 ? 180 : vz;
    this.prev[0] = px; this.prev[1] = py; this.prev[2] = pz;
    return this.vel;
  }

  /** Zero-float-arg velocity update reading dt from `dtBuf[dtIdx]`. */
  updateFrom(pos: Vec3, dtBuf: Float64Array, dtIdx: number, cut: boolean, fallbackVel: Vec3): Vec3 {
    const p0 = pos[0], p1 = pos[1], p2 = pos[2];
    const px = p0 - p0 === 0 ? p0 : this.prev[0]!;
    const py = p1 - p1 === 0 ? p1 : this.prev[1]!;
    const pz = p2 - p2 === 0 ? p2 : this.prev[2]!;
    const rawDt = dtBuf[dtIdx]!;
    const safeDt = rawDt - rawDt === 0 ? rawDt : 0;
    const v = this.velArr;
    if (!this.initialized || cut || safeDt <= 1e-5) {
      this.prev[0] = px; this.prev[1] = py; this.prev[2] = pz;
      const f0 = fallbackVel[0], f1 = fallbackVel[1], f2 = fallbackVel[2];
      v[0] = f0 - f0 === 0 ? (f0 < -180 ? -180 : f0 > 180 ? 180 : f0) : 0;
      v[1] = f1 - f1 === 0 ? (f1 < -180 ? -180 : f1 > 180 ? 180 : f1) : 0;
      v[2] = f2 - f2 === 0 ? (f2 < -180 ? -180 : f2 > 180 ? 180 : f2) : 0;
      this.initialized = true;
      return this.vel;
    }
    const dx = px - this.prev[0]!;
    const dy = py - this.prev[1]!;
    const dz = pz - this.prev[2]!;
    if (dx === 0 && dy === 0 && dz === 0) {
      v[0] = 0; v[1] = 0; v[2] = 0;
      return this.vel;
    }
    const invDt = 1 / safeDt;
    const vx = dx * invDt, vy = dy * invDt, vz = dz * invDt;
    v[0] = vx < -180 ? -180 : vx > 180 ? 180 : vx;
    v[1] = vy < -180 ? -180 : vy > 180 ? 180 : vy;
    v[2] = vz < -180 ? -180 : vz > 180 ? 180 : vz;
    this.prev[0] = px; this.prev[1] = py; this.prev[2] = pz;
    return this.vel;
  }

  reset(): void {
    this.initialized = false;
    this.prev.fill(0);
    this.velArr.fill(0);
  }
}

// Float64Array indices for SpatialProcessor state (zero boxing)
const SP_GAIN = 0;
const SP_TGAIN = 1;
const SP_PAN = 2;
const SP_TPAN = 3;
const SP_CGL = 4;
const SP_CGR = 5;
const SP_CPAN = 6;
const SP_ITD = 7;
const SP_TITD = 8;
const SP_DOPP = 9;
const SP_TDOPP = 10;
const SP_OVER = 11;
const SP_TOVER = 12;

/**
 * Stateful binaural-lite spatialiser for mono source -> stereo output.
 * Zero steady-state allocations: uses Float64Array state + block-level filter processing.
 */
export class SpatialProcessor {
  private readonly airLp: SmoothedBiquad;
  private readonly rearShelf: SmoothedBiquad;
  private readonly elevShelf: SmoothedBiquad;
  private readonly delayL: DelayLine;
  private readonly delayR: DelayLine;
  private readonly smoothCoeff: number;
  private readonly rawParams = new Float64Array(11);
  private readonly filterScratch = new Float64Array(9); // [lpF, lpQ, 0, rearF, rearQ, rearG, elevF, elevQ, elevG]
  private readonly st = new Float64Array(13);
  private monoBuf: Float32Array;

  constructor(private readonly sampleRate: number, initialBlockSize = 128) {
    this.airLp = new SmoothedBiquad('lowpass', sampleRate, 18_000, 0.7071, 0, 0.015);
    this.rearShelf = new SmoothedBiquad('highshelf', sampleRate, 3_500, 0.7071, 0, 0.015);
    this.elevShelf = new SmoothedBiquad('highshelf', sampleRate, 5_000, 0.7071, 0, 0.02);
    const maxDelay = Math.ceil((MAX_ITD_MS / 1000) * sampleRate + OVERHEAD_DECOR_SAMPLES) + 8;
    this.delayL = new DelayLine(maxDelay);
    this.delayR = new DelayLine(maxDelay);
    this.smoothCoeff = 1 - Math.exp(-1 / (0.02 * sampleRate));
    this.monoBuf = new Float32Array(initialBlockSize);
    this.st[SP_GAIN] = 1;
    this.st[SP_TGAIN] = 1;
    this.st[SP_CGL] = Math.SQRT1_2;
    this.st[SP_CGR] = Math.SQRT1_2;
    this.st[SP_DOPP] = 1;
    this.st[SP_TDOPP] = 1;
  }

  get currentDoppler(): number {
    return this.st[SP_DOPP]!;
  }

  hasSubnormalState(): boolean {
    return (
      this.airLp.hasSubnormalState() ||
      this.rearShelf.hasSubnormalState() ||
      this.elevShelf.hasSubnormalState()
    );
  }

  /** Zero-allocation spatial state update from raw listener + source kinematics. */
  updateFrom(listener: ListenerState, sourcePos: Vec3, sourceVel: Vec3, dRef: number, snap = false): void {
    const raw = this.rawParams;
    computeSpatialRaw(listener, sourcePos, sourceVel, dRef, raw);
    const s = this.st;
    s[SP_TGAIN] = raw[P_GAIN]!;
    s[SP_TPAN] = raw[P_PAN]!;
    s[SP_TITD] = (raw[P_ITD]! / 1000) * this.sampleRate;
    s[SP_TDOPP] = raw[P_DOPP]!;
    s[SP_TOVER] = raw[P_OVER]!;

    const elevDb = raw[P_OVER]! * 2.5;
    if (snap) {
      s[SP_GAIN] = s[SP_TGAIN]!;
      s[SP_PAN] = s[SP_TPAN]!;
      s[SP_ITD] = s[SP_TITD]!;
      s[SP_DOPP] = s[SP_TDOPP]!;
      s[SP_OVER] = s[SP_TOVER]!;
      const panEff = clamp(s[SP_PAN]! * 0.85, -0.85, 0.85);
      const angle = (panEff + 1) * (Math.PI * 0.25);
      s[SP_CGL] = Math.cos(angle);
      s[SP_CGR] = Math.sin(angle);
      s[SP_CPAN] = s[SP_PAN]!;
      this.airLp.snap(raw[P_LP]!, 0.7071);
      this.rearShelf.snap(3_500, 0.7071, raw[P_REAR]!);
      this.elevShelf.snap(5_000, 0.7071, elevDb);
    } else {
      const fs = this.filterScratch;
      fs[0] = raw[P_LP]!; fs[1] = 0.7071;
      fs[3] = 3_500; fs[4] = 0.7071; fs[5] = raw[P_REAR]!;
      fs[6] = 5_000; fs[7] = 0.7071; fs[8] = elevDb;
      this.airLp.setTargetFrom(fs, 0, false);
      this.rearShelf.setTargetFrom(fs, 3, true);
      this.elevShelf.setTargetFrom(fs, 6, true);
    }
  }

  update(input: SpatialInput): SpatialParams {
    this.updateFrom(input.listener, input.sourcePos, input.sourceVel, input.dRef, input.snap ?? false);
    const r = this.rawParams;
    return {
      distance: r[P_DIST]!, azimuth: r[P_AZ]!, elevation: r[P_EL]!, frontDot: r[P_FDOT]!,
      doppler: r[P_DOPP]!, gain: r[P_GAIN]!, pan: r[P_PAN]!, itdMs: r[P_ITD]!,
      rearShelfDb: r[P_REAR]!, airLpHz: r[P_LP]!, overheadAmount: r[P_OVER]!,
    };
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
    if (count > this.monoBuf.length) this.monoBuf = new Float32Array(count);
    const mono = this.monoBuf;
    this.airLp.processBlockTo(input, mono, count);
    this.rearShelf.processBlock(mono, count);
    this.elevShelf.processBlock(mono, count);

    const s = this.st;
    const c = this.smoothCoeff;
    let gain = s[SP_GAIN]!, pan = s[SP_PAN]!, itd = s[SP_ITD]!, doppler = s[SP_DOPP]!, overhead = s[SP_OVER]!;
    const targetGain = s[SP_TGAIN]!, targetPan = s[SP_TPAN]!, targetItd = s[SP_TITD]!, targetDoppler = s[SP_TDOPP]!, targetOverhead = s[SP_TOVER]!;
    let gainL = s[SP_CGL]!, gainR = s[SP_CGR]!, cachedPan = s[SP_CPAN]!;

    const bufL = this.delayL.buf, bufR = this.delayR.buf;
    const maskL = this.delayL.mask, maskR = this.delayR.mask;
    let wL = this.delayL.writeIdx, wR = this.delayR.writeIdx;
    const maxDL = maskL - 2, maxDR = maskR - 2;

    for (let i = 0; i < count; i++) {
      gain += (targetGain - gain) * c;
      pan += (targetPan - pan) * c;
      itd += (targetItd - itd) * c;
      doppler += (targetDoppler - doppler) * c;
      overhead += (targetOverhead - overhead) * c;

      if (Math.abs(pan - cachedPan) > 1e-4) {
        const panEff = pan * 0.85;
        const clampedPan = panEff < -0.85 ? -0.85 : panEff > 0.85 ? 0.85 : panEff;
        const angle = (clampedPan + 1) * (Math.PI * 0.25);
        gainL = Math.cos(angle);
        gainR = Math.sin(angle);
        cachedPan = pan;
      }

      const shaped = mono[i]! * gain;
      const baseDecor = overhead * (OVERHEAD_DECOR_SAMPLES * 0.5);
      const rawDL = (itd > 0 ? itd : 0) + baseDecor * 1.4;
      const rawDR = (itd < 0 ? -itd : 0) + baseDecor * 0.6;
      const dL = rawDL < 0 ? 0 : rawDL > maxDL ? maxDL : rawDL;
      const dR = rawDR < 0 ? 0 : rawDR > maxDR ? maxDR : rawDR;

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
    s[SP_GAIN] = gain; s[SP_PAN] = pan; s[SP_CGL] = gainL; s[SP_CGR] = gainR; s[SP_CPAN] = cachedPan;
    s[SP_ITD] = itd; s[SP_DOPP] = doppler; s[SP_OVER] = overhead;
  }
}
