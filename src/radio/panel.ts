/** The radio in the pause sheet: the station, what is playing, and the music credits. */
import { element } from '../ui/hud';
import type { Radio, RadioState, Tuning } from './radio';
import { STATIONS, nameOf, type Track } from './stations';
import './radio.css';

const chip = (value: Tuning, name: string): string =>
  `<label><input type="radio" name="radio" value="${value}" /><span>${name}</span></label>`;

const link = (href: string, text: string): HTMLAnchorElement =>
  Object.assign(document.createElement('a'), { href, textContent: text, target: '_blank', rel: 'noreferrer' });

/** A track's title and author, linking to its own page, then its licence. */
const credit = (track: Track): readonly (Node | string)[] => [
  link(track.source, nameOf(track)), ', ', link(track.licence.url, track.licence.name),
];

function line({ status, track }: RadioState): readonly (Node | string)[] {
  if (!track) return [];
  if (status === 'waiting') return ['The radio starts when the sound is on.'];
  if (status === 'failed') return ['That station couldn’t be played. Switch the radio off, then try again.'];
  return [status === 'loading' ? 'Tuning in to ' : 'Playing ', ...credit(track)];
}

export function createRadioPanel(radio: Radio): void {
  const form = document.createElement('form');
  form.id = 'radio';
  form.innerHTML = `<fieldset><legend>Radio</legend>${chip('off', 'Off')}`
    + `${STATIONS.map((station) => chip(station.id, station.name)).join('')}</fieldset>`
    + '<p class="now-playing" role="status"></p>';
  element('settings').after(form);
  const playing = form.querySelector<HTMLElement>('.now-playing')!;
  form.addEventListener('submit', (event) => event.preventDefault());
  form.addEventListener('input', (event) => radio.tune((event.target as HTMLInputElement).value as Tuning));

  let said = '';
  const show = (state: RadioState): void => {
    (form.elements.namedItem('radio') as RadioNodeList).value = state.tuning;
    // Rewritten only on a change, so screen readers do not repeat it.
    const key = `${state.status} ${state.track?.file}`;
    if (key === said) return;
    said = key;
    playing.replaceChildren(...line(state));
  };
  radio.onChange(show);
  show(radio.state());

  const credits = element('pause-main').querySelector('.credits')!;
  const list = STATIONS.flatMap((station) => station.tracks);
  credits.append(' Radio music, from Wikimedia Commons, re-encoded and level-matched: ');
  list.forEach((track, i) => {
    credits.append(...credit(track), i < list.length - 1 ? '; ' : '.');
  });
}
