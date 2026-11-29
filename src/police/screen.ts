/**
 * The police on screen, all inside the HUD so they hide with it: the wanted
 * level, a line saying what the police are doing (and the escape countdown),
 * a marker pointing at the nearest siren when it is off screen, and the busted
 * sheet that counts down to putting the car back at the roadside.
 */
import type { Sides } from './box';
import { PINNED_TIME, escapeTime, type Pursuit } from './pursuit';
import './screen.css';

export interface ScreenFrame {
  readonly pursuit: Pursuit;
  /** Seconds of torn tyres left. */
  readonly flat: number;
  /** Direction on screen to the nearest unit (radians clockwise from up), or null when it is in view. */
  readonly siren: number | null;
  readonly sirenRed: boolean;
  readonly helicopter: boolean;
  readonly roadblock: boolean;
  /** Which ways out are shut while the police are closing in, else null. */
  readonly box: Sides | null;
  /** Seconds of play since the last frame: 0 while paused or in photo mode, so messages wait. */
  readonly dt: number;
}

export interface PoliceScreen {
  update(frame: ScreenFrame): void;
  /** Shows the busted sheet; `seconds` until the car is back on the road. */
  busted(level: number, chase: number, seconds: number): void;
  /** Counts the busted sheet down; hides it at 0. */
  countdown(seconds: number): void;
  escaped(level: number, chase: number): void;
  dispose(): void;
}

const CHEVRON = '<svg viewBox="0 0 28 28" aria-hidden="true"><path d="M14 3 L25 22 L14 16 L3 22 Z" fill="currentColor"/></svg>';

const clock = (seconds: number): string => {
  const whole = Math.max(0, Math.ceil(seconds));
  return whole >= 60 ? `${Math.floor(whole / 60)} min ${whole % 60} s` : `${whole} s`;
};

export function createPoliceScreen(hud: HTMLElement, body: HTMLElement = document.body): PoliceScreen {
  const panel = document.createElement('div');
  panel.className = 'wanted';
  panel.setAttribute('role', 'status');
  panel.hidden = true;
  const level = document.createElement('div');
  level.className = 'wanted-level';
  level.setAttribute('aria-label', 'Wanted level');
  const dashes = Array.from({ length: 5 }, () => level.appendChild(document.createElement('i')));
  const line = document.createElement('p');
  line.className = 'wanted-line';
  const note = document.createElement('p');
  note.className = 'wanted-note';
  panel.append(level, line, note);

  // Your car with a bar on each side, lit as that way out is shut.
  const box = document.createElement('div');
  box.className = 'boxed';
  box.hidden = true;
  box.innerHTML = '<div class="boxed-plan" aria-hidden="true"><i class="front"></i><i class="back"></i><i class="left"></i><i class="right"></i><b></b></div><p role="status"></p>';
  const boxLine = box.querySelector('p')!;

  const marker = document.createElement('div');
  marker.className = 'siren-marker';
  marker.innerHTML = CHEVRON;
  marker.hidden = true;
  hud.append(panel, marker, box);

  const sheet = document.createElement('section');
  sheet.className = 'busted gone';
  sheet.setAttribute('aria-live', 'assertive');
  sheet.innerHTML = `<div class="column"><div class="busted-rule"></div><h1>Busted</h1><p class="busted-what"></p><p class="busted-next"></p></div>`;
  body.append(sheet);
  const what = sheet.querySelector<HTMLElement>('.busted-what')!;
  const next = sheet.querySelector<HTMLElement>('.busted-next')!;

  let shown = -1;
  let message = '';
  let messageLeft = 0;

  return {
    update(frame) {
      messageLeft = Math.max(0, messageLeft - Math.min(0.25, frame.dt));
      const { pursuit } = frame;
      const active = pursuit.level > 0 && pursuit.state !== 'busted';
      panel.hidden = !active && messageLeft <= 0;
      if (pursuit.level !== shown) {
        panel.classList.toggle('rising', pursuit.level > shown && pursuit.level > 0);
        dashes.forEach((dash, i) => dash.classList.toggle('on', i < pursuit.level));
        level.setAttribute('aria-label', `Wanted level ${pursuit.level} of 5`);
        shown = pursuit.level;
      }
      if (!active) {
        line.textContent = messageLeft > 0 ? message : '';
        line.classList.remove('cooling');
        note.textContent = '';
      } else if (pursuit.state === 'cooling') {
        line.textContent = `Out of sight. Lose them in ${clock(escapeTime(pursuit.level) - pursuit.unseen)}`;
        line.classList.add('cooling');
      } else {
        line.textContent = frame.helicopter ? 'Police and helicopter on you' : 'Police on you';
        line.classList.remove('cooling');
      }
      if (active) {
        const notes: string[] = [];
        if (frame.flat > 0) notes.push(`Tyres torn: ${clock(frame.flat)}`);
        else if (frame.roadblock) notes.push('Roadblock ahead');
        note.textContent = notes.join(' · ');
        note.classList.toggle('warn', frame.flat > 0 || frame.roadblock);
      }
      const sides = active ? frame.box : null;
      box.hidden = sides === null;
      if (sides) {
        for (const side of ['front', 'back', 'left', 'right'] as const) box.querySelector(`.${side}`)!.classList.toggle('shut', sides[side]);
        const holding = pursuit.pinned > 0;
        const text = holding ? `Boxed in: break out in ${clock(PINNED_TIME - pursuit.pinned)}` : 'They’re boxing you in';
        if (boxLine.textContent !== text) boxLine.textContent = text;
        box.classList.toggle('held', holding);
      }
      marker.hidden = !active || frame.siren === null;
      if (frame.siren !== null) {
        // On an ellipse inside the view's edges.
        const rx = innerWidth / 2 - 64;
        const ry = innerHeight / 2 - 72;
        const x = Math.sin(frame.siren) * rx;
        const y = -Math.cos(frame.siren) * ry;
        marker.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) rotate(${frame.siren.toFixed(3)}rad)`;
        marker.classList.toggle('red', frame.sirenRed);
        marker.classList.toggle('blue', !frame.sirenRed);
      }
    },
    busted(lvl, chase, seconds) {
      what.textContent = `Pulled over after ${clock(chase)} at wanted level ${lvl}.`;
      hud.classList.add('police-busted');
      next.textContent = `Back on the road in ${clock(seconds)}`;
      sheet.classList.remove('gone');
    },
    countdown(seconds) {
      if (seconds <= 0) {
        sheet.classList.add('gone');
        hud.classList.remove('police-busted');
      }
      else next.textContent = `Back on the road in ${clock(seconds)}`;
    },
    escaped(lvl, chase) {
      message = `You lost them: level ${lvl}, ${clock(chase)}`;
      messageLeft = 5;
    },
    dispose() {
      panel.remove();
      marker.remove();
      box.remove();
      sheet.remove();
      hud.classList.remove('police-busted');
    },
  };
}
