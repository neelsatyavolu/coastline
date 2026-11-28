/** 3D spatialiser: true-velocity Doppler, equal-power pan, contralateral ITD, rear pinna shelf, and air absorption. */

import type { SpatialInput, SpatialParams, Vec3 } from '../types';
import { clamp, clamp01, DelayLine, lerp, SmoothedBiquad } from './primitives';

const SPEED_OF_SOUND = 343;
const MAX_ITD_MS = 0.5; // Within 0–0.55 ms design range, centered for ±90° test margin

/** Computes instantaneous 3D spatial parameters from listener and source kinematics. */
export function computeSpatialParams(input: SpatialInput): SpatialParams {
  const { listener, sourcePos, sourceVel, dRef } = input;
  const dx = sourcePos[0] - listener.pos[0];
  const dy = sourcePos[1] - listener.pos[1];
  const dz = sourcePos[2] - listener.pos[2];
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

  const fx = listener.fwd[0];
  const fy = listener.fwd[1];
  const fz = listener.fwd[2];
  const rx = listener.right[0];
  const ry = listener.right[1];
  const rz = listener.right[2];

  // Right-handed up = right x fwd (e.g. (1,0,0) x (0,0,-1) = (0,1,0))
  const ux = ry * fz - rz * fy;
  const uy = rz * fx - rx * fz;
  const uz = rx * fy - ry * fx;

  const frontDot = clamp(fx * nx + fy * ny + fz * nz, -1, 1);
  const rightDot = clamp(rx * nx + ry * ny + rz * nz, -1, 1);
  const upDot = clamp(ux * nx + uy * ny + uz * nz, -1, 1);

  const azimuth = Math.atan2(rightDot, frontDot);
  const elevation = Math.asin(upDot);

  // Collapse pan smoothly inside 3 m so close passes stay centered without harsh jumps
  const collapse = clamp01(distance / 3);
  const pan = clamp(rightDot * collapse, -1, 1);
  const itdMs = pan * MAX_ITD_MS;

  // Rear pinna high-shelf: -3.8 dB above 3.2 kHz when directly behind (gives ~ -3.3 dB at 6 kHz)
  const rearAmount = clamp01(-frontDot);
  const rearShelfDb = -3.8 * rearAmount;

  // Overhead cue for helicopter / elevated sources
  const overheadAmount = clamp01((upDot - 0.25) / 0.75);

  // Inverse distance rolloff
  const ref = Math.max(0.5, dRef);
  const gain = 1 / (1 + Math.pow(distance / ref, 1.35));

  // Air absorption lowpass
  const airLpHz = lerp(18_000, 1_100, Math.pow(clamp01(distance / 140), 0.7));

  // Physical Doppler: vL > 0 moving toward source; vS > 0 source moving away from listener
  const vL = listener.vel[0] * nx + listener.vel[1] * ny + listener.vel[2] * nz;
  const vS = sourceVel[0] * nx + sourceVel[1] * ny + sourceVel[2] * nz;
  const denom = Math.max(40, SPEED_OF_SOUND + vS);
  const doppler = clamp((SPEED_OF_SOUND + vL) / denom, 0.65, 1.55);

  return {
    distance,
    azimuth,
    elevation,
    frontDot,
    doppler,
    gain,
    pan,
    itdMs,
    rearShelfDb,
    airLpHz,
    overheadAmount,
  };
}

/** Tracks camera listener velocity across frames and snaps cleanly on camera cuts. */
export class ListenerTracker {
  private prevX = 0;
  private prevY = 0;
  private prevZ = 0;
  private initialized = false;
  private readonly vel: [number, number, number] = [0, 0, 0];

  update(pos: Vec3, dt: number, cut: boolean, fallbackVel: Vec3 = [0, 0, 0]): Vec3 {
    if (!this.initialized || cut || dt <= 1e-5) {
      this.prevX = pos[0];
      this.prevY = pos[1];
      this.prevZ = pos[2];
      this.vel[0] = fallbackVel[0];
      this.vel[1] = fallbackVel[1];
      this.vel[2] = fallbackVel[2];
      this.initialized = true;
      return this.vel;
    }
    const invDt = 1 / dt;
    this.vel[0] = clamp((pos[0] - this.prevX) * invDt, -180, 180);
    this.vel[1] = clamp((pos[1] - this.prevY) * invDt, -180, 180);
    this.vel[2] = clamp((pos[2] - this.prevZ) * invDt, -180, 180);
    this.prevX = pos[0];
    this.prevY = pos[1];
    this.prevZ = pos[2];
    return this.vel;
  }

  reset(): void {
    this.initialized = false;
    this.vel[0] = 0;
    this.vel[1] = 0;
    this.vel[2] = 0;
  }
}

/**
 * Stateful binaural-lite spatialiser for a mono source -> stereo output.
 * Applies air absorption LPF, rear pinna high-shelf, overhead cue, equal-power pan, and contralateral ITD.
 */
export class SpatialProcessor {
  private readonly airLp: SmoothedBiquad;
  private readonly rearShelf: SmoothedBiquad;
  private readonly delayL: DelayLine;
  private readonly delayR: DelayLine;
  private readonly smoothCoeff: number;

  private gain = 1;
  private targetGain = 1;
  private pan = 0;
  private targetPan = 0;
  private itdSamples = 0;
  private targetItdSamples = 0;
  private doppler = 1;
  private targetDoppler = 1;
  private overhead = 0;

  constructor(private readonly sampleRate: number) {
    this.airLp = new SmoothedBiquad('lowpass', sampleRate, 18_000, 0.7071, 0, 0.015);
    this.rearShelf = new SmoothedBiquad('highshelf', sampleRate, 3_200, 0.7071, 0, 0.015);
    const maxItdSamples = Math.ceil((MAX_ITD_MS / 1000) * sampleRate) + 8;
    this.delayL = new DelayLine(maxItdSamples);
    this.delayR = new DelayLine(maxItdSamples);
    // 20 ms smoothing
    this.smoothCoeff = 1 - Math.exp(-1 / (0.02 * sampleRate));
  }

  get currentDoppler(): number {
    return this.doppler;
  }

  update(input: SpatialInput): SpatialParams {
    const p = computeSpatialParams(input);
    this.targetGain = p.gain;
    this.targetPan = p.pan;
    this.targetItdSamples = (p.itdMs / 1000) * this.sampleRate;
    this.targetDoppler = p.doppler;
    this.overhead = p.overheadAmount;

    if (input.snap) {
      this.gain = this.targetGain;
      this.pan = this.targetPan;
      this.itdSamples = this.targetItdSamples;
      this.doppler = this.targetDoppler;
      this.airLp.snap(p.airLpHz, 0.7071);
      this.rearShelf.snap(3_200, 0.7071, p.rearShelfDb);
    } else {
      this.airLp.setTarget(p.airLpHz, 0.7071);
      this.rearShelf.setTarget(3_200, 0.7071, p.rearShelfDb);
    }
    return p;
  }

  reset(): void {
    this.airLp.reset();
    this.rearShelf.reset();
    this.delayL.reset();
    this.delayR.reset();
  }

  /** Spatialise mono `input` into stereo `outL`/`outR` (accumulates when `accumulate` is true). */
  processBlock(
    input: Float32Array,
    outL: Float32Array,
    outR: Float32Array,
    accumulate = false,
  ): void {
    const n = input.length;
    const c = this.smoothCoeff;
    const overheadDecor = this.overhead * 2.5; // slight 2.5-sample decorrelation when overhead

    for (let i = 0; i < n; i++) {
      this.gain += (this.targetGain - this.gain) * c;
      this.pan += (this.targetPan - this.pan) * c;
      this.itdSamples += (this.targetItdSamples - this.itdSamples) * c;
      this.doppler += (this.targetDoppler - this.doppler) * c;

      const shaped = this.rearShelf.run(this.airLp.run(input[i]!)) * this.gain;
      // Realistic head-shadow pan limit (±0.85 -> ~18.5 dB ILD at ±90°) so contralateral ITD remains audible
      const panEff = clamp(this.pan * 0.85, -0.85, 0.85);
      const angle = (panEff + 1) * (Math.PI * 0.25);
      const gainL = Math.cos(angle);
      const gainR = Math.sin(angle);

      const dL = (this.itdSamples > 0 ? this.itdSamples : 0) + overheadDecor;
      const dR = this.itdSamples < 0 ? -this.itdSamples : 0;

      this.delayL.push(shaped * gainL);
      this.delayR.push(shaped * gainR);

      const sL = this.delayL.read(dL);
      const sR = this.delayR.read(dR);

      if (accumulate) {
        outL[i] = outL[i]! + sL;
        outR[i] = outR[i]! + sR;
      } else {
        outL[i] = sL;
        outR[i] = sR;
      }
    }
  }
}
