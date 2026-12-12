/** PADR-0048 D3–D7. Display only the host's public plan. Neither time nor the current
 * history length tells us when a colleague acted or whether an entry is still pending. */
import type { HostView, PublicSchedule } from '../host/protocol.ts';
import type { Language } from './messages.ts';
import { card, h } from './ui/components.ts';

export const scheduleWords = {
  en: {
    title: 'Planned changes', actor: 'Colleague (scripted)', count: 'Counted changes',
    pending: 'Pending', done: 'Applied as action {step}.', past: 'Applied earlier as action {step}. No longer in History.',
    refused: 'Not applied. The host refused this change.', undo: 'Undo the colleague’s last change',
    rules: 'Undo removes the latest action, whoever made it. Undo, reset and a new variant count as changes. The colleague’s edits do not count or repeat.',
    restart: 'All edits and open hints will be cleared. The count continues. The colleague will not try earlier changes again. Restore any edits the goal still requires.',
  },
  de: {
    title: 'Geplante Änderungen', actor: 'Kollege (skriptgesteuert)', count: 'Gezählte Änderungen',
    pending: 'Ausstehend', done: 'Als Aktion {step} ausgeführt.', past: 'Damals als Aktion {step} ausgeführt. Nicht mehr im Verlauf.',
    refused: 'Nicht ausgeführt. Der Host hat diese Änderung abgelehnt.', undo: 'Rückgängig machen, letzte Änderung des Kollegen',
    rules: 'Rückgängig entfernt die letzte Aktion, egal von wem. Rückgängig, Zurücksetzen und eine neue Variante zählen als Änderungen. Änderungen des Kollegen zählen nicht und wiederholen sich nicht.',
    restart: 'Alle Änderungen und geöffneten Hinweise gehen verloren. Der Zähler läuft weiter. Der Kollege führt frühere Aktionen nicht erneut aus. Was zum Ziel fehlt, musst du selbst ergänzen.',
  },
};

type Entry = PublicSchedule['entries'][number];

/** The owner event and a subsequent refusal share a revision. The two can arrive in either
 * order relative to HTTP. Keep the newer status without discarding other fresh view data. */
export function retainOutcomes(previous: HostView | undefined, incoming: HostView): HostView {
  if (!previous?.schedule || !incoming.schedule || previous.revision !== incoming.revision ||
      previous.sessionId !== incoming.sessionId || previous.task.id !== incoming.task.id) return incoming;
  const before = previous.schedule.entries;
  const entries = incoming.schedule.entries.map((entry, index) => {
    const old = before[index];
    return old && old.status !== 'pending' && entry.status === 'pending' ? old : entry;
  });
  return { ...incoming, schedule: { ...incoming.schedule, entries } };
}

function status(entry: Entry, lang: Language, past = false): string {
  const words = scheduleWords[lang];
  if (entry.status === 'pending') return words.pending;
  if (entry.status === 'refused') return words.refused + ' ' + entry.code + '.';
  return (past ? words.past : words.done).replace('{step}', String(entry.step));
}

/** The owner's live message belongs to the submitted action. Announce new outcomes in a
 * different region, once per entry. A refusal is a status of that entry, never a user error. */
export function announceOutcomes(live: HTMLElement, previous: HostView | undefined, view: HostView, lang: Language): void {
  const earlier = previous?.schedule;
  if (!earlier || !view.schedule || previous.task.id !== view.task.id || previous.sessionId !== view.sessionId) {
    if (live.textContent) live.textContent = '';
    return;
  }
  const changes = view.schedule.entries.flatMap((entry, index) => {
    if (entry.status === 'pending' || earlier.entries[index]?.status !== 'pending') return [];
    const landed = view.history.find(item => item.actor.kind === 'co-actor' && item.actor.entry === index);
    // An applied change has its history text. Otherwise the outcome comes first, then the plan.
    return [landed ? scheduleWords[lang].actor + '. ' + landed.description[lang] + ' ' + status(entry, lang)
      : status(entry, lang) + ' ' + entry.description[lang]];
  });
  if (changes.length) live.textContent = changes.join(' ');
  else if (previous.revision !== view.revision && live.textContent) live.textContent = '';
}

export function scheduleCard(schedule: PublicSchedule, history: HostView['history'], lang: Language): HTMLElement {
  const words = scheduleWords[lang];
  const list = h('ol', { class: 'schedule-list' });
  schedule.entries.forEach((entry, index) => {
    // Undo can reuse a step number. Only the actor's entry index identifies this action.
    const past = entry.status === 'done' && entry.after < schedule.changes && !history.some(item => item.actor.kind === 'co-actor' && item.actor.entry === index);
    // The outcome leads, so a planned description is never read as a change that happened.
    list.append(h('li', {},
      h('p', { class: 't-footnote t-secondary', text: status(entry, lang, past), testid: 'schedule-' + (past ? 'past' : entry.status) }),
      h('p', { class: 't-subhead', text: entry.description[lang] })));
  });
  return card({ title: words.title, titleId: 'schedule-title', class: 'inspector-card', testid: 'schedule' },
    h('p', { class: 't-subhead t-tabular', text: words.count + ' · ' + schedule.changes, testid: 'schedule-count' }),
    list, h('p', { class: 't-footnote t-secondary', text: words.rules }));
}
