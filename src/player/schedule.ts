/** PADR-0048 D3–D7. Display only the host's public plan. Neither time nor the current
 * history length tells us when a colleague acted or whether an entry is still pending. */
import type { HostView, PublicSchedule } from '../host/protocol.ts';
import { catalogs } from './messages.ts';
import type { Language, Message } from './messages.ts';
import { card, chip, disclosure, h, statusIcon } from './ui/components.ts';
import type { StatusKind } from './ui/components.ts';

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

type Outcome = 'pending' | 'done' | 'past' | 'refused';
const say = (lang: Language, key: Message, n?: number): string => catalogs[lang][key].replace('{n}', String(n));
/** Each outcome has its own word and shape (design-language §7.3), never colour alone: a pending
 * entry an empty ring, an applied one a check, one taken back since a warning, a refused one a cross. */
const SHAPES: Record<Outcome, StatusKind> = { pending: 'pending', done: 'met', past: 'stale', refused: 'unmet' };
const HEADLINES: Record<Outcome, Message> = { pending: 'schedulePending', done: 'scheduleDone', past: 'schedulePast', refused: 'scheduleRefused' };
/** What it means and what the person can do, where an outcome needs it. The host's refusal code is
 * a technical identifier and stays behind Technical details (§4), never here and never spoken. */
const NOTES: Partial<Record<Outcome, Message>> = { past: 'schedulePastNote', refused: 'scheduleRefusedNote' };

function headline(entry: Entry, outcome: Outcome, lang: Language): string {
  return say(lang, HEADLINES[outcome], entry.status === 'done' ? entry.step : undefined);
}
const plan = (entry: Entry, lang: Language): string => catalogs[lang].schedulePlan.replace('{n}', String(entry.after)).replace('{plan}', entry.description[lang]);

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
    // An applied change has its history text. Otherwise the outcome comes first, then the plan and
    // what it means for the person; the actor leads both, as in History.
    const actor = catalogs[lang].scheduleActor + '. ';
    if (landed) return [actor + landed.description[lang] + ' ' + headline(entry, 'done', lang) + '.'];
    const outcome: Outcome = entry.status === 'refused' ? 'refused' : 'done';
    const note = NOTES[outcome];
    return [actor + headline(entry, outcome, lang) + '. ' + entry.description[lang] + (note ? ' ' + catalogs[lang][note] : '')];
  });
  if (changes.length) live.textContent = changes.join(' ');
  else if (previous.revision !== view.revision && live.textContent) live.textContent = '';
}

export function scheduleCard(schedule: PublicSchedule, history: HostView['history'], lang: Language): HTMLElement {
  const words = catalogs[lang];
  const list = h('ol', { class: 'schedule-list' });
  schedule.entries.forEach((entry, index) => {
    // Undo can reuse a step number. Only the actor's entry index identifies this action.
    const past = entry.status === 'done' && entry.after < schedule.changes && !history.some(item => item.actor.kind === 'co-actor' && item.actor.entry === index);
    const outcome: Outcome = past ? 'past' : entry.status;
    const note = NOTES[outcome];
    // The outcome leads, in its own shape and weight, so a planned description is never read as a
    // change that happened and the four outcomes differ at a glance.
    list.append(h('li', { class: 'schedule-entry' }, statusIcon(SHAPES[outcome]), h('div', { class: 'schedule-entry__body' },
      h('p', { class: 'schedule-entry__outcome', text: headline(entry, outcome, lang), testid: 'schedule-' + outcome }),
      h('p', { class: 't-footnote', text: plan(entry, lang), testid: 'schedule-plan' }),
      note && h('p', { class: 't-footnote t-secondary', text: words[note] }),
      entry.status === 'refused' && disclosure({ summary: words.technicalDetails }, h('p', { class: 'rule-origin', text: entry.code, testid: 'schedule-code' })))));
  });
  // The card names the actor once, with the label of History and the head.
  return card({ title: words.scheduleTitle, titleId: 'schedule-title', class: 'inspector-card', testid: 'schedule' },
    h('p', { class: 'schedule-meta t-footnote' }, chip(words.scheduleActor, { tone: 'accent' }),
      h('span', { class: 't-secondary t-tabular', text: say(lang, 'scheduleCount', schedule.changes), testid: 'schedule-count' })),
    list, h('p', { class: 't-footnote t-secondary', text: words.scheduleRules }));
}
