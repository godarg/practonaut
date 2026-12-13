/** PADR-0048 D11. Deliberately absent from FAMILIES and the public CLI. */
import { fromStates, goalPredicateOf } from '../authoring/from-scenes.ts';
import { analyseLength } from '../authoring/minimal-length.ts';
import { canonicalJson } from '../canonical/index.ts';
import { KNOWN_APPS } from '../world/apps.ts';
import { RUNTIME_LIMITS } from '../world/limits.ts';
import { prepareScenario } from '../world/schedule.ts';
import type { State, World } from '../world/types.ts';
import { CHALLENGE_APPS, FUEL_SHARE, MAX_ATTEMPTS, MAX_LIVE_OBJECTS, redraws,
  STRESS_SPLITS, stressState, verdictFuels, type ChallengeApp } from './build.ts';
import { buildProcess, toState } from './diagram.ts';
import { applyEdits, newPair, newStep, renameTo, wrongFill } from './edits.ts';
import { ChallengeError } from './errors.ts';
import type { Difficulty } from './families.ts';
import { ownCopy, planHumanEdit, requireDraft, type HumanOracle } from './human-edit-plan.ts';
import { HUMAN_ACTIONS, playAndJudge } from './human-edit-replay.ts';
import { createRandom, deriveSeed } from './random.ts';
import { DOMAINS } from './vocabulary.ts';

const id = 'challenge-human-edit', currentVersion = '1.1.0';
const bytes = (data: unknown) => Buffer.byteLength(JSON.stringify(data));

/** Check all splits with the colleague's goal objects already present. Also bound
 * the view *at a trigger*, even for owner-supplied 4096-code-point labels. Each
 * owner action can contribute one new string in state, one each in log and history
 * and at most three names per language in its description. At most six bytes per
 * JSON-escaped scalar. The history also repeats the fixed error-class explanations.
 * Calls after the last trigger can still hit normal host limits. */
function stress(world: World, goal: State) {
  const task = world.tasks[0]!, entries = task.schedule!;
  const labels = [task.initialState!, goal].flatMap(state => Object.values(state.objects)
    .flatMap(o => o.type === 'step' ? [o.label] : o.type === 'frame' ? [o.name] : []));
  requireDraft(labels.every(text => bytes(text) <= 64), 'label exceeds the family bound');
  requireDraft(Object.keys(goal.objects).length <= MAX_LIVE_OBJECTS, 'too many objects');
  const boards = STRESS_SPLITS.map(share => {
    const n = Math.round(HUMAN_ACTIONS * share);
    return stressState(goal, n, HUMAN_ACTIONS - n);
  });
  const fuel = Math.max(...verdictFuels(task, boards));
  requireDraft(fuel <= RUNTIME_LIMITS.checkerFuel * FUEL_SHARE, 'stress verdict exceeds the fuel share');
  // Reserve four copies of the world for the controls, task, schedule and check;
  // 16 KiB per turn covers fixed metadata, effects and the id-bearing parameters.
  const fixed = 4 * bytes(world) + Math.max(...boards.map(bytes));
  const overhead = 16 * 1024 + bytes(task.errorClasses);
  const familyView = fixed + (HUMAN_ACTIONS + entries.length) * (overhead + 9 * 64);
  const triggerView = fixed + (entries.at(-1)!.after + entries.length) * (overhead + 9 * 6 * 4096);
  const viewBound = Math.max(familyView, triggerView);
  requireDraft(viewBound < 3 * 1024 * 1024, 'stress view exceeds 3 MiB');
  return { fuel, viewBound };
}

/** Internal candidate for selection and hand checks. Never ship a draft as an instance. */
export function humanEditDraft(seed: number, difficulty: Difficulty, app: ChallengeApp, attempt: number,
  version: '1.0.0' | typeof currentVersion = currentVersion) {
  // 1.0.0 is a historical counterexample. It is never selectable by generateHumanEdit.
  const legacy = version === '1.0.0';
  const clauseOrder = legacy ? {} : { clauseOrder: 'code-unit' as const };
  const random = createRandom(deriveSeed(id, version, seed, difficulty, attempt));
  const domain = random.pick(DOMAINS), taskId = 'human-edit-' + seed;
  const worldId = id + '-' + seed + (app === 'drawio' ? '-drawio' : '');
  const pair = newPair(buildProcess(random, { domain, steps: 4 + 2 * difficulty, frames: random.pick([0, 1] as const),
    topology: random.pick(['chain', 'fork'] as const), styled: difficulty }));
  const edits = [
    ...applyEdits(pair, random, [renameTo(domain.spare)], difficulty - 1),
    ...applyEdits(pair, random, [wrongFill], difficulty + 1),
    newStep(domain.spare)(pair, random),
  ];
  requireDraft(edits.length === 2 * difficulty + 1 && edits.every(edit => edit), 'missing edits');
  const result = fromStates(toState(pair.start), toState(pair.goal), {
    ...clauseOrder, worldId, taskId, version, generatedBy: { id, version, seed, parameters: { difficulty, domain: domain.id } },
    title: { en: 'A scripted colleague edits mid-run', de: 'Ein Skript übernimmt während der Arbeit einzelne Änderungen' },
    prompt: {
      en: 'Complete the goal list together with the scripted colleague. Check the schedule first. After a scheduled edit, read the board before continuing.',
      de: 'Erfülle die Zielliste gemeinsam mit dem Skript. Prüfe zuerst den Ablauf. Lies das Diagramm nach jedem angekündigten Eingriff erneut.',
    },
    hints: [{ en: 'Connect the new step using its id from the updated board.',
      de: 'Nutze für die Verbindung die ID des neuen Schritts aus dem aktualisierten Diagramm.' }],
  });
  const { task, goal, world, oracle: p0 } = result;
  const versionRange = KNOWN_APPS[app].appVersions[0];
  world.app = { ...world.app, adapterId: app, versionRange };
  world.provenance.appVersion = versionRange;
  const m = p0.steps.length;
  requireDraft(m === edits.reduce((total, edit) => total + edit!.cost, 0), 'unexpected length');
  requireDraft(!world.rules.length && world.actions.every(action => !action.preconditions.length), 'conditional world');
  requireDraft(analyseLength(world, taskId, seed, m).kind === 'minimal', 'P0 lacks a minimality witness');
  const frames = pair.goal.frames.length !== 0;
  requireDraft(canonicalJson(task.goal) === canonicalJson(goalPredicateOf(goal, frames, { ...clauseOrder, tolerance: 8 })),
    'not an exact from-scenes goal');
  const { entries, steps, draws, nearMisses } = planHumanEdit(p0.steps, task.initialState!, difficulty, random, legacy);
  world.tasks[0]!.schedule = entries;
  const source = prepareScenario(world).source;
  const oracle: HumanOracle = { schema: 'practonaut.task-oracle/2', worldId, taskId, steps, nearMisses };
  return { world: source, taskId, p0, oracle, goal,
    audit: { attempt, m, referenceLength: steps.length, draws, ...stress(source, goal) } };
}

async function select(draft: ReturnType<typeof humanEditDraft>) {
  const { world, oracle, p0 } = draft;
  const first = world.tasks[0]!.schedule![0]!;
  requireDraft(world.tasks[0]!.generatedBy?.version === currentVersion
    && first.action.name === 'add_step' && first.after === 1, 'creation permits reuse of a cached id');
  const ref = await playAndJudge(world, oracle.steps, 'reference');
  requireDraft(ref.passed && ref.applied === oracle.steps.length && ref.coActor.accepted === ref.coActor.planned
    && ref.outcomes.every(e => e.changed && e.kept), 'R is not a witness');
  const creation = world.tasks[0]!.schedule![0]!;
  const copy = ownCopy(oracle.steps, creation.after, p0.steps.find(s => s.name === 'add_step')!);
  for (const plan of [p0.steps, copy]) {
    const result = await playAndJudge(world, plan, 'blind');
    requireDraft(!result.passed && result.observations === 0 && result.applied === plan.length
      && result.outcomes[0]?.kept, 'blind control failed');
  }
  for (const miss of oracle.nearMisses) {
    const result = await playAndJudge(world, miss.steps, 'miss');
    requireDraft(!result.passed && result.applied > 0, 'ineffective near miss: ' + miss.id);
  }
  return draft;
}

/** One fully selected internal instance. Pass only .world to a host. Never write
 * these private plans in a world package, run directory or agent environment. */
export async function generateHumanEdit(seed: number, difficulty: Difficulty, app: ChallengeApp = 'excalidraw') {
  if (!Number.isSafeInteger(seed) || seed < 1 || seed > 999_999_999 || ![1, 2, 3].includes(difficulty) || !CHALLENGE_APPS.includes(app))
    throw new ChallengeError('usage', 'invalid human-edit seed, difficulty or application');
  let last: unknown;
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    try { return await select(humanEditDraft(seed, difficulty, app, attempt)); }
    catch (error) {
      if (error instanceof ChallengeError ? error.code !== 'human_edit_draft' : !redraws(error)) throw error;
      last = error;
    }
  }
  throw new ChallengeError('generation_failed', 'human-edit-' + seed + ': ' + (last instanceof Error ? last.message : 'exhausted'));
}
