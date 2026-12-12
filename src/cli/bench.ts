import { configurePreset, refuse } from '../bench/presets/config.ts';
import { definitionOf } from '../bench/presets/registry.ts';
import { lstat, open, readFile, realpath, rename, rm, stat, writeFile } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { cliText, getCliLanguage } from './messages.ts';
import { RuntimeError } from './runtime.ts';
import { checksOption, fallbackNotice, resolveMirror } from './serve.ts';
import { displayPath, reportInput, safeJson, safeText } from './output.ts';
import { LIBRARIES, libraryPrefix, loadLibraryOf, type LibraryApp } from '../library/index.ts';
import { AgentTemplateError, agentEnvironment, ENV_NAME, resolveAgent, type AgentSpec } from '../bench/agents.ts';
import { killRunningAgents, libraryWorld, recoverBench, runBench, type StartGuard } from '../bench/run.ts';
import { existsSync } from 'node:fs';
import { verifyBenchArtifacts, verifyBenchV2, verifyBenchV3, type VerificationResult, type VerificationResultV2, type VerificationResultV3 } from '../bench/verify.ts';
import { BENCH_SCHEMA_V1, BENCH_SCHEMA_V2, BenchReportError, MAX_LABEL, MAX_SEED, validateBenchReport } from '../bench/report.ts';
import { toView, type BenchReportView } from '../bench/view.ts';
import { libraryBenchWorld, libraryReferences, ownBenchWorld, ownReferences, readOracleFile, resolveWorldTasks, seedVariants, validateOwnReferences, type BenchReference, type BenchWorld } from '../bench/world.ts';
import type { World } from '../world/types.ts';
import { detailWords, readTokensCss, renderHtml, renderTable, type VerificationDetail } from '../bench/render.ts';
import { loadReportDetails, type ReportDetails } from '../bench/details.ts';
import { REGRESSION_REPEATS } from '../bench/stats.ts';
import { compareReports, CompareError, refusalHint } from '../bench/compare.ts';
import { renderCompareHtml, renderCompareTable, renderIncomparableHtml } from '../bench/render-compare.ts';
import { renderVerdict } from '../bench/verdict.ts';
import { renderJunit } from '../bench/junit.ts';
import { renderBadge, renderCard } from '../bench/card.ts';
import { renderCardPngs } from '../bench/card-png.ts';
import { chromiumCheck } from './doctor.ts';
import { browserAdvice, launchFailureDetail } from './browser-start.ts';
import type { BenchReport } from '../bench/report.ts';
import { parseJsonEntry } from '../package/json.ts';
import { inlineOptionValues } from './options.ts';
import { prepareTaskPack, type PackLocation } from '../bench/task-pack.ts';

const VALUED = ['--model', '--endpoint', '--pack', '--packs-dir', '--agent', '--tasks', '--seeds', '--seed-list', '--repeats', '--timeout', '--max-actions', '--mirror', '--out', '--keep-env', '--world', '--oracle', '--label', '--checks', '--recover', '--html', '--junit', '--verdict'];
function flags(given: string[], valued: string[], booleans: string[] = []): { flags: Record<string, string>; positional: string[]; booleans: Set<string> } {
  const args = inlineOptionValues(given, valued);
  const out: Record<string, string> = {}, positional: string[] = [], seen = new Set<string>();
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]!;
    if (booleans.includes(arg)) { if (seen.has(arg)) throw new RuntimeError('usage', cliText('optionDuplicate', { option: arg })); seen.add(arg); continue; }
    if (arg.startsWith('--')) {
      if (!valued.includes(arg)) throw new RuntimeError('usage', cliText('optionUnknown', { option: safeText(arg) }));
      if (Object.hasOwn(out, arg)) throw new RuntimeError('usage', cliText('optionDuplicate', { option: arg }));
      const value = args[++i];
      if (value === undefined || value === '' || (value.startsWith('--') && arg !== '--agent')) throw new RuntimeError('usage', cliText('optionValue', { option: arg }));
      out[arg] = value;
    } else positional.push(arg);
  }
  return { flags: out, positional, booleans: seen };
}
function positiveInteger(raw: string | undefined, fallback: number, option: string, max: number): number {
  if (raw === undefined) return fallback;
  if (!/^\d{1,9}$/.test(raw) || Number(raw) < 1 || Number(raw) > max) throw new RuntimeError('usage', cliText('benchNumber', { option, max }));
  return Number(raw);
}

/** `--seed-list 2,5`: distinct whole numbers 0 … MAX_SEED, at most 1000. */
function seedList(raw: string): number[] {
  const values = raw.split(',').map(value => value.trim());
  if (!values.length || values.length > 1000 || values.some(value => !/^\d{1,9}$/.test(value))) throw new RuntimeError('usage', cliText('benchSeedList'));
  const seeds = values.map(Number);
  if (seeds.some(value => value > MAX_SEED) || new Set(seeds).size !== seeds.length) throw new RuntimeError('usage', cliText('benchSeedList'));
  return seeds;
}

export interface BenchArguments {
  agent: string;
  /** Library task ids (resolved here), or with `--world` or `--pack` the requested ids or `all` (resolved once the world is loaded). */
  tasks: string[] | 'all';
  /** Without `--world` or `--pack`: the library the tasks name by their prefix (`drawio/`; none or `excalidraw/` is Excalidraw's). */
  library?: LibraryApp;
  pack?: PackLocation;
  world?: string; oracles: string[];
  seeds: number[]; repeats: number; timeoutSeconds: number; maxActions: number; mirror: 'auto' | 'required' | 'off'; keepEnv: string[]; label?: string; out?: string;
  /** `--checks <n>`: checks allowed per run (a task's own limit can only be lowered). */
  checks?: number;
  model?: string; endpoint?: string;
  /** `--stop-on-infra`: stop at the first infra_error run and write the partial report (PADR-0040). */
  stopOnInfra?: boolean;
  /** `--recover <bench folder>`: rebuild the report of a killed bench from its run folders. */
  recover?: string;
  /** `--junit <file>`: the runs as JUnit XML as well (junit.ts). */
  junit?: string;
  /** Recheck this bench and save the complete static page in a fresh file. */
  html?: string;
  verdict?: string;
  /** `--fail-on-agent-error`: exit 2 (`agent_failed`) when a run's agent failed or could not start. */
  failOnAgentError: boolean;
  /** Print a machine-readable summary on stdout after writing the report. */
  json?: boolean;
}
export function parseBenchArguments(args: string[]): BenchArguments {
  const parsed = flags(args, VALUED, ['--stop-on-infra', '--fail-on-agent-error', '--json']);
  if (parsed.positional.length || !parsed.flags['--agent']) throw new RuntimeError('usage', cliText('benchUsage'));
  const world = parsed.flags['--world'];
  const name = parsed.flags['--pack'], parent = parsed.flags['--packs-dir'];
  const explicitFiles = world !== undefined || parsed.flags['--oracle'] !== undefined;
  if ((parent !== undefined && name === undefined) || (name !== undefined && explicitFiles)) {
    throw new RuntimeError('usage', cliText('taskPackOptions'));
  }
  const oracles = parsed.flags['--oracle'] === undefined ? [] : parsed.flags['--oracle'].split(',').map(value => value.trim());
  if (oracles.some(path => !path)) throw new RuntimeError('usage', cliText('optionValue', { option: '--oracle' }));
  // Library tasks bring their reference solutions; an oracle sidecar belongs to an own world.
  if (oracles.length && world === undefined) throw new RuntimeError('usage', cliText('benchOracleNeedsWorld'));
  const requested = parsed.flags['--tasks'] ?? 'all';
  const named = requested === 'all' ? 'all' as const : requested.split(',').map(value => value.trim()).filter(Boolean);
  let tasks: string[] | 'all', libraryApp: LibraryApp | undefined;
  if (world === undefined && name === undefined) {
    // Each task names its library by prefix (PADR-0049 decision 8.2); a bench stores one world, so one library.
    const prefixed = named === 'all' ? [{ app: 'excalidraw' as const, rest: 'all' }] : named.map(libraryPrefix);
    if (new Set(prefixed.map(entry => entry.app)).size > 1) throw new RuntimeError('usage', cliText('benchLibraryMixed'));
    libraryApp = prefixed[0]?.app ?? 'excalidraw';
    const library = loadLibraryOf(libraryApp).library.tasks.map(task => task.id);
    tasks = prefixed.length === 1 && prefixed[0]!.rest === 'all' ? library : prefixed.map(entry => entry.rest);
    for (const task of tasks) if (!library.includes(task)) throw new RuntimeError('task_unknown', cliText('tasksUnknown', { id: safeText(task) }));
    if (!tasks.length || new Set(tasks).size !== tasks.length) throw new RuntimeError('usage', cliText('benchTasks'));
  } else {
    tasks = named;
    if (tasks !== 'all' && (!tasks.length || new Set(tasks).size !== tasks.length)) throw new RuntimeError('usage', cliText('benchTasks'));
  }
  if (parsed.flags['--seeds'] !== undefined && parsed.flags['--seed-list'] !== undefined) throw new RuntimeError('usage', cliText('benchSeedsExclusive'));
  const seeds = parsed.flags['--seed-list'] !== undefined ? seedList(parsed.flags['--seed-list']) : Array.from({ length: positiveInteger(parsed.flags['--seeds'], 1, '--seeds', 1000) }, (_, index) => index + 1);
  const mirror = parsed.flags['--mirror'] ?? 'auto';
  if (mirror !== 'auto' && mirror !== 'required' && mirror !== 'off') throw new RuntimeError('usage', cliText('mirrorUsage'));
  const keepEnv = parsed.flags['--keep-env'] === undefined ? [] : parsed.flags['--keep-env'].split(',').map(value => value.trim());
  if (keepEnv.some(name => !ENV_NAME.test(name))) throw new RuntimeError('usage', cliText('benchKeepEnv'));
  if (new Set(keepEnv).size !== keepEnv.length) throw new RuntimeError('usage', cliText('benchKeepEnv'));
  const label = parsed.flags['--label'];
  if (label !== undefined && label.length > MAX_LABEL) throw new RuntimeError('usage', cliText('benchLabel', { max: MAX_LABEL }));
  return {
    ...(parsed.booleans.has('--json') ? { json: true } : {}),
    ...(name === undefined ? {} : { pack: { name, parent: parent ?? 'packs' } }),
    ...(parsed.flags['--model'] !== undefined ? { model: parsed.flags['--model'] } : {}),
    ...(parsed.flags['--endpoint'] !== undefined ? { endpoint: parsed.flags['--endpoint'] } : {}),
    agent: parsed.flags['--agent']!, tasks, ...(world !== undefined ? { world } : {}), ...(libraryApp !== undefined ? { library: libraryApp } : {}), oracles, seeds,
    repeats: positiveInteger(parsed.flags['--repeats'], 1, '--repeats', 1000), timeoutSeconds: positiveInteger(parsed.flags['--timeout'], 300, '--timeout', 86_400),
    maxActions: positiveInteger(parsed.flags['--max-actions'], 50, '--max-actions', 10_000), mirror, keepEnv, ...(label !== undefined ? { label } : {}), ...(parsed.flags['--out'] ? { out: parsed.flags['--out'] } : {}),
    ...(parsed.flags['--checks'] !== undefined ? { checks: checksOption(parsed.flags['--checks']) } : {}),
    ...(parsed.booleans.has('--stop-on-infra') ? { stopOnInfra: true } : {}),
    ...(parsed.flags['--recover'] !== undefined ? { recover: parsed.flags['--recover'] } : {}),
    ...(parsed.flags['--html'] ? { html: parsed.flags['--html'] } : {}),
    ...(parsed.flags['--verdict'] ? { verdict: parsed.flags['--verdict'] } : {}),
    ...(parsed.flags['--junit'] ? { junit: parsed.flags['--junit'] } : {}), failOnAgentError: parsed.booleans.has('--fail-on-agent-error'),
  };
}

/** The world, the benched tasks and their validated references. An own world's oracle files are read,
 * matched to its tasks and accepted only after the checker passes each for every planned seed. */
export async function prepareBench(options: Pick<BenchArguments, 'pack' | 'world' | 'tasks' | 'oracles' | 'seeds' | 'library'>, agent: { kind: string; name: string }): Promise<{ world: BenchWorld; tasks: string[]; references: Map<string, BenchReference> }> {
  if (options.pack) return prepareTaskPack(options.pack, options.tasks, options.seeds);
  if (options.world === undefined) {
    const app = options.library ?? 'excalidraw';
    const tasks = options.tasks === 'all' ? loadLibraryOf(app).library.tasks.map(task => task.id) : options.tasks;
    return { world: await libraryBenchWorld(app), tasks, references: libraryReferences(tasks, app) };
  }
  const world = await ownBenchWorld(options.world);
  const tasks = resolveWorldTasks(world.world, options.tasks);
  const oracles = [];
  for (const path of options.oracles) oracles.push({ path, oracle: await readOracleFile(path) });
  const references = ownReferences(world.world, tasks, oracles);
  const missing = tasks.filter(task => !references.has(task));
  if (agent.kind === 'builtin' && agent.name === 'oracle' && missing.length) throw new RuntimeError('usage', cliText('benchOracleMissing', { tasks: missing.map(safeText).join(', ') }));
  await validateOwnReferences(world.world, references, options.seeds);
  return { world, tasks, references };
}

export async function commandValidatePack(args: string[]): Promise<number> {
  const parsed = flags(args, ['--packs-dir', '--seed-list'], ['--json']);
  const [name] = parsed.positional;
  if (!name || parsed.positional.length !== 1) throw new RuntimeError('usage', cliText('taskPackUsage'));
  const seeds = seedList(parsed.flags['--seed-list'] ?? '1');
  const { world, tasks } = await prepareTaskPack({ name, parent: parsed.flags['--packs-dir'] ?? 'packs' }, 'all', seeds);
  const { id, version } = world.world;
  const contentHash = world.contentHash;
  if (parsed.booleans.has('--json')) {
    process.stdout.write(safeJson({ ok: true, pack: name, world: { id, version, contentHash }, tasks, seeds }) + '\n');
  } else {
    process.stdout.write(cliText('taskPackValid', { name, id: safeText(id), version: safeText(version), contentHash, tasks: tasks.join(', '), seeds: seeds.join(', ') }));
  }
  return 0;
}

/** The notice `bench` prints when two planned seeds pick the same variant: they bench the same board,
 * and each still counts as an instance of its own. Null when every seed gives a board of its own. */
export function seedVariantNotice(world: World, tasks: readonly string[], seeds: readonly number[]): string | null {
  const { variants, distinct } = seedVariants(world, seeds);
  if (distinct === seeds.length) return null;
  const shown = tasks.slice(0, 10).map(safeText).join(', ');
  const named = tasks.length > 10 ? cliText('benchAgentFailedMore', { list: shown, more: tasks.length - 10 }) : shown;
  return cliText('benchSeedsShareVariant', { n: tasks.length, tasks: named, variants, count: seeds.length, distinct });
}

async function writeAtomic(path: string, text: string | Uint8Array): Promise<void> {
  const temporary = `${path}.tmp-${process.pid}`;
  let owned = false;
  try {
    const file = await open(temporary, 'wx', 0o644);
    owned = true;
    try { await file.writeFile(text); } finally { await file.close(); }
    await rename(temporary, path);
  } catch (error) {
    if (owned) await rm(temporary, { force: true });
    throw new RuntimeError('usage', cliText('writeFailed', { path: safeText(displayPath(path)), code: (error as NodeJS.ErrnoException).code ?? 'error' }));
  }
}

// Preflight the complete output set before an expensive run or the first export. Compare
// directory entries as well as existing targets (the input report may itself be a link).
// This is an argument check. It cannot stop another process replacing paths afterwards.
async function separateFiles(paths: Array<string | undefined>): Promise<void> {
  const files = paths.filter((p): p is string => !!p);
  if (files.length < 2) return;
  const seen = new Set<string>();
  for (const path of files) {
    const parent = await realpath(dirname(path)).catch(() => resolve(dirname(path)));
    const entry = join(parent, basename(path));
    const target = await realpath(path).catch(() => entry);
    const names = [entry, target].map(name => {
      if (process.platform === 'win32') return name.toLowerCase().replace(/[. ]+$/, '');
      return process.platform === 'darwin' ? name.normalize('NFC').toLowerCase() : name;
    });
    if (names.some(name => seen.has(name))) {
      throw new RuntimeError('usage', cliText('outputConflict', { path: safeText(displayPath(path)) }));
    }
    for (const name of names) seen.add(name);
  }
}

// Refuse stale files (including dangling symlinks) before incurring the cost of a bench.
// Exclusive creation below is authoritative even if another writer races this preflight.
async function checkFreshPath(path: string, message: 'verdictNew' | 'benchHtmlNew'): Promise<void> {
  const unavailable = () => new RuntimeError('usage', cliText(message, { path: safeText(displayPath(path)) }));
  try { await lstat(path); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT' && await stat(dirname(path)).then(info => info.isDirectory(), () => false)) return;
    throw unavailable();
  }
  throw unavailable();
}

async function writeNew(path: string, text: string): Promise<void> {
  try { await writeFile(path, text, { flag: 'wx', mode: 0o600 }); }
  catch (error) { throw new RuntimeError('usage', cliText('writeFailed', { path: safeText(displayPath(path)), code: (error as NodeJS.ErrnoException).code ?? 'error' })); }
}

async function writeVerdict(path: string, view: BenchReportView, verified: Verified, json: boolean): Promise<void> {
  if (verified.level !== 're-verified') throw new RuntimeError('usage', cliText('verdictVerify'));
  await writeNew(path, renderVerdict(view, verified));
  if (!json) process.stdout.write(cliText('reportVerdict', { path: safeText(displayPath(path)) }));
}

// A late export failure can still point to the saved report. Never include a verdict,
// verification claim or requested export path in this diagnostic.
export interface BenchRecovery {
  report: string; runsDirectory: string;
  resume: { source: 'library' | 'pack' | 'world'; adapterId: string; remaining: string[]; partiallyJudged: string[] };
}

function savedReport(view: BenchReportView, out: string, directory: string, options: BenchArguments): BenchRecovery {
  const progress = taskProgress(view);
  const prefix = options.library ? LIBRARIES[options.library].prefix : '';
  const qualify = (id: string) => prefix + id;
  return {
    report: displayPath(out), runsDirectory: displayPath(directory),
    resume: {
      source: options.library ? 'library' : options.pack ? 'pack' : 'world', adapterId: view.environment.app.adapterId,
      remaining: progress.remaining.map(qualify), partiallyJudged: progress.partiallyJudged.map(qualify),
    },
  };
}

// A receipt describes the saved evidence, including partial runs. It is never a pass verdict.
function writeBenchReceipt(report: BenchReport, out: string, directory: string, verification: Verified, options: BenchArguments): void {
  const view = toView(report), saved = savedReport(view, out, directory, options);
  process.stdout.write(safeJson({
    schema: report.schema, verdictLevel: view.verdictLevel, mirror: report.environment.mirror,
    report: saved.report, runsDirectory: saved.runsDirectory, verification,
    ...(options.html ? { html: displayPath(options.html) } : {}),
    summary: report.summary, interrupted: report.interrupted ?? null,
    resume: saved.resume,
    agentFailures: report.runs.filter(run => run.status === 'agent_failed').length,
  }) + '\n');
}

/** practonaut bench --agent <preset|builtin|command> … : runs the grid, writes a validated report.
 * `extra.guard`: a start guard for every client start (the project's release ledger, reached through
 * `node tools/challenge.ts bench`; the command itself takes none). */
export async function commandBench(args: string[], extra: { guard?: StartGuard; onExportError?: (saved: BenchRecovery) => void } = {}): Promise<number> {
  const options = parseBenchArguments(args);
  await separateFiles([options.out, options.html, options.junit, options.verdict]);
  if (options.html) {
    if (options.recover) throw new RuntimeError('usage', cliText('benchHtmlRecover'));
    await checkFreshPath(options.html, 'benchHtmlNew');
  }
  if (options.verdict) {
    if (options.recover) throw new RuntimeError('usage', cliText('verdictRecover'));
    await checkFreshPath(options.verdict, 'verdictNew');
  }
  let agent;
  if (options.agent === 'gemini-cli') refuse('bench_gemini_deferred');
  try { agent = configurePreset(resolveAgent(options.agent), options.model, options.endpoint, options.keepEnv); } catch (error) { if (error instanceof AgentTemplateError) throw new RuntimeError('usage', error.message); throw error; }
  if (options.keepEnv.length && agent.kind !== 'preset') throw new RuntimeError('usage', cliText('benchKeepEnvPreset'));
  // Names only, never values: what the preset agent will not get (PADR-0034).
  const { withheld } = agentEnvironment(agent, process.env, options.keepEnv);
  if (withheld.length && definitionOf(agent)?.environment === 'claude') process.stderr.write(cliText('benchWithheld', { agent: agent.name, names: withheld.map(safeText).join(', ') }));
  // World, tasks and references are settled (and an own oracle checked) before anything starts.
  const prepared = await prepareBench(options, agent);
  if (options.recover !== undefined) return recoverCommand(options, agent, prepared, extra.guard, extra.onExportError);
  const mirror = await resolveMirror(options.mirror, undefined, prepared.world.world);
  process.stderr.write(fallbackNotice(mirror));
  // Seeds that pick the same variant would inflate n without a board of their own: said, not refused.
  const notice = seedVariantNotice(prepared.world.world, prepared.tasks, options.seeds);
  if (notice) process.stderr.write(notice);
  if (prepared.world.source === 'own') process.stderr.write(cliText('benchWorldOwn', { world: safeText(prepared.world.world.id), version: safeText(prepared.world.world.version), refs: prepared.references.size, tasks: prepared.tasks.length }));
  if (agent.kind !== 'builtin') process.stderr.write(cliText('benchUnsealed'));
  process.stderr.write(cliText('benchStart', { runs: prepared.tasks.length * options.seeds.length * options.repeats, agent: agent.name, mode: mirror.mode === 'required' ? 'real-engine' : cliText('modelOnly') }));
  // Ctrl+C, SIGTERM and SIGHUP stop the bench in order: the running agent (its whole process group or
  // tree) is ended, its session host closes and removes its token file, and the runs that finished
  // are written as a partial report. The default handler would kill only this process. A second
  // signal does not wait for that: it ends the running agent's group (tree), removes its agent.pid once
  // that end is proven, and exits without a report once the end is proven or its bound (5 s) has passed
  // (an unproven end is said); a third exits at once.
  const stop = new AbortController();
  let forced = false;
  const onSignal = (): void => {
    if (!stop.signal.aborted) { process.stderr.write(cliText('benchInterrupting')); stop.abort(); return; }
    if (forced) process.exit(EXIT_INTERRUPTED);
    forced = true;
    void killRunningAgents().then(ended => {
      process.stderr.write(cliText('benchForcedStop'));
      if (!ended) process.stderr.write(cliText('benchForcedStopUnproven'));
      process.exit(EXIT_INTERRUPTED);
    });
  };
  const signals = ['SIGINT', 'SIGTERM', 'SIGHUP'] as const;
  for (const name of signals) process.on(name, onSignal);
  let result: Awaited<ReturnType<typeof runBench>>;
  try {
    result = await runBench({ agent, tasks: prepared.tasks, world: prepared.world, references: prepared.references, seeds: options.seeds, repeats: options.repeats, timeoutSeconds: options.timeoutSeconds, maxActions: options.maxActions, mirrorRequested: options.mirror, mirror: mirror.mode, keepEnv: options.keepEnv, ...(options.label !== undefined ? { label: options.label } : {}), ...(options.checks !== undefined ? { checks: options.checks } : {}), ...(options.stopOnInfra ? { stopOnInfra: true } : {}), progress: line => process.stderr.write(`  ${line}\n`), signal: stop.signal, ...(extra.guard ? { guard: extra.guard } : {}) });
  } finally { for (const name of signals) process.off(name, onSignal); }
  const { report, directory } = result;
  if (report === null) {
    process.stderr.write(cliText('benchInterruptedEmpty', { logs: safeText(displayPath(directory)) }));
    return EXIT_INTERRUPTED;
  }
  const out = options.out ?? join(directory, 'report.json');
  await writeAtomic(out, JSON.stringify(report, null, 2) + '\n');
  const view = toView(report);
  let verification: Verified, details: ReportDetails | undefined;
  try {
    verification = options.html || options.verdict ? await verifyReport(report, directory) : { level: 'consistency-checked' };
    // The report's numbers come from the runs; why each failed comes from the bench folder (PADR-0039).
    details = options.json && !options.junit && !options.html ? undefined : await loadReportDetails(view, directory, detailWords(getCliLanguage())).catch(() => undefined);
    // The JUnit file names the same reasons as the table (unmet conditions from the bench folder).
    if (options.junit) await writeAtomic(options.junit, renderJunit(view, getCliLanguage(), detailOf(verification), details));
    if (options.html) await writeNew(options.html, renderHtml(view, await readTokensCss(), getCliLanguage(), detailOf(verification), details));
    if (options.verdict) await writeVerdict(options.verdict, view, verification, !!options.json);
  } catch (error) {
    // Preserve the original error and its exit code. The CLI adds recovery data only on
    // stderr, and only after the atomic report write above has succeeded.
    extra.onExportError?.(savedReport(view, out, directory, options));
    throw error;
  }
  const stopped = report.interrupted && 'stopped' in report.interrupted ? report.interrupted.stopped : undefined;
  if (options.json) {
    writeBenchReceipt(report, out, directory, verification, options);
  } else {
    process.stdout.write('\n' + renderTable(view, getCliLanguage(), details, detailOf(verification)));
    // Runs lost to a full browser budget (PADR-0050): the judged set can depend on machine load.
    const budgetRuns = report.runs.filter(run => run.status === 'infra_error' && (run.note ?? '').startsWith('browser_budget_exhausted')).length;
    if (budgetRuns > 0) process.stdout.write(cliText('benchBudgetRuns', { n: budgetRuns }));
    if (result.interrupted) {
      const progress = taskProgress(report);
      if (stopped) {
        const note = safeText(report.runs.at(-1)!.note ?? 'infra_error');
        if (progress.partiallyJudged.length) process.stdout.write(`\n${stopped.run} — ${note}\n${resumeHint(options, progress)}\n`);
        else process.stdout.write(cliText('benchStopped', { run: stopped.run, note, runs: report.runs.length, planned: result.planned, tasks: resumeTasks(options, progress.remaining) }));
      } else process.stdout.write(cliText('benchInterrupted', { runs: report.runs.length, planned: result.planned, resume: resumeHint(options, progress) }));
    }
    process.stdout.write(cliText('benchWritten', { path: safeText(displayPath(out)), logs: safeText(displayPath(directory)) }));
    if (options.html) process.stdout.write(cliText('reportHtml', { path: safeText(displayPath(options.html)) }));
    if (options.junit) process.stdout.write(cliText('reportJunit', { path: safeText(displayPath(options.junit)) }));
  }
  // A start the guard refused ends the bench after the runs that finished, whose report is written.
  if (result.refused) throw result.refused;
  if (stopped || report.runs.some(run => run.note?.startsWith('bench_local_provider_mismatch'))) return EXIT_STOPPED;
  if (result.interrupted) return EXIT_INTERRUPTED;
  return checkAgentFailures(report, options);
}

function checkAgentFailures(report: BenchReport, options: BenchArguments): number {
  // An agent that failed (a missing or expired login, a crash) leaves runs that were judged on the board
  // it left: in CI they would read as instance regressions. With the flag the bench fails by name
  // instead, after the report, the JUnit file and the bench folder are written.
  const failed = report.runs.filter(run => run.status === 'agent_failed');
  if (options.failOnAgentError && failed.length) {
    const shown = failed.slice(0, 10).map(run => safeText(run.id)).join(', ');
    throw new RuntimeError('agent_failed', cliText('benchAgentFailed', { n: failed.length, runs: report.runs.length, list: failed.length > 10 ? cliText('benchAgentFailedMore', { list: shown, more: failed.length - 10 }) : shown }));
  }
  return 0;
}
/** The validated grid contains at most one run per (task, seed, repeat). Count judgments
 * once, including failed goals. An interruption on the very last run can leave no
 * report.interrupted field at all and still be missing a judgment. */
function taskProgress(report: BenchReport | BenchReportView): { remaining: string[]; partiallyJudged: string[] } {
  const { tasks, seeds, repeats } = report.settings;
  const planned = seeds.length * repeats;
  const judged = new Map<string, number>();
  for (const run of report.runs) {
    if (run.checker !== null) judged.set(run.taskId, (judged.get(run.taskId) ?? 0) + 1);
  }
  const remaining = tasks.filter(task => (judged.get(task) ?? 0) < planned);
  return { remaining, partiallyJudged: remaining.filter(task => judged.has(task)) };
}

/** Report IDs belong to one world. Only the CLI needs a prefix to select a non-default library. */
function resumeTasks(options: BenchArguments, remaining: readonly string[]): string {
  const prefix = options.library === 'drawio' ? LIBRARIES[options.library].prefix : '';
  return remaining.map(id => prefix + id).join(',');
}

function resumeHint(options: BenchArguments, { remaining, partiallyJudged }: ReturnType<typeof taskProgress>): string {
  if (partiallyJudged.length) return cliText('benchPartialResume', {
    tasks: resumeTasks(options, remaining), partial: resumeTasks(options, partiallyJudged),
  });
  return remaining.length ? cliText('benchResume', { tasks: resumeTasks(options, remaining) }) : cliText('benchComplete');
}

/**
 * `bench … --recover <bench folder>`: the report of a bench that was killed, rebuilt from its run
 * folders with the bench's own arguments, and verified like `report --verify` before it is written;
 * a folder whose artifacts do not re-judge to what they hold is refused by name. Through a start guard
 * (the project's release ledger), the guard first records the run-end records the folders prove.
 */
async function recoverCommand(options: BenchArguments, agent: AgentSpec, prepared: Awaited<ReturnType<typeof prepareBench>>, guard?: StartGuard, onExportError?: (saved: BenchRecovery) => void): Promise<number> {
  const folder = options.recover!;
  // The report goes into the bench folder, where the challenge gate's spend scan reads it.
  if (options.out !== undefined) throw new RuntimeError('usage', cliText('benchRecoverOut'));
  if (existsSync(join(folder, 'report.json'))) throw new RuntimeError('usage', cliText('benchRecoverReport', { folder: safeText(displayPath(folder)) }));
  // The XML may replace an earlier export, never a file in the folder being rebuilt.
  if (options.junit) {
    const parent = await realpath(dirname(options.junit)).catch(() => null);
    const root = await realpath(folder).catch(() => null);
    if (!parent || !root) throw new RuntimeError('usage', cliText('benchJunitRecover'));
    const key = (name: string) => process.platform === 'darwin' ? name.normalize('NFC').toLowerCase() : name;
    const rel = relative(key(root), key(parent));
    if (!isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + sep))
      throw new RuntimeError('usage', cliText('benchJunitRecover'));
  }
  let recovered: Awaited<ReturnType<typeof recoverBench>>;
  let verified: VerificationResultV3;
  try {
    // Through a start guard, a run whose run-end record exists keeps the outcome that record states.
    const recorded = guard?.recorded && agent.kind !== 'builtin' ? await guard.recorded(basename(resolve(folder))) : undefined;
    recovered = await recoverBench({ agent, tasks: prepared.tasks, world: prepared.world, references: prepared.references, seeds: options.seeds, repeats: options.repeats, timeoutSeconds: options.timeoutSeconds, maxActions: options.maxActions, mirrorRequested: options.mirror, mirror: 'off', keepEnv: options.keepEnv, ...(options.label !== undefined ? { label: options.label } : {}), ...(options.checks !== undefined ? { checks: options.checks } : {}) }, folder, recorded);
    verified = await verifyBenchV3(recovered.report, folder, libraryWorld);
  } catch (error) { if (error instanceof BenchReportError) throw new RuntimeError(error.code, cliText('benchRecoverRefused', { folder: safeText(displayPath(folder)), reason: error.message })); throw error; }
  const { report } = recovered;
  // The ledger first: a recovery whose records cannot be appended writes no report and can be repeated.
  const ledgered = guard?.recover && agent.kind !== 'builtin' ? await guard.recover(basename(resolve(folder)), report.runs) : null;
  await writeAtomic(join(folder, 'report.json'), JSON.stringify(report, null, 2) + '\n');
  if (options.junit) {
    const view = toView(report);
    try {
      const language = getCliLanguage();
      const details = await loadReportDetails(view, folder, detailWords(language)).catch(() => undefined);
      await writeAtomic(options.junit, renderJunit(view, language, detailOf({ level: 're-verified', ...verified }), details));
    } catch (error) {
      onExportError?.(savedReport(view, join(folder, 'report.json'), folder, options));
      throw error;
    }
  }
  if (options.json) {
    if (ledgered) process.stderr.write(cliText('benchRecoveredLedger', { written: ledgered.written.length, void: ledgered.void.length, runs: ledgered.void.length ? ledgered.void.map(safeText).join(', ') : '—' }));
    writeBenchReceipt(report, join(folder, 'report.json'), folder, { level: 're-verified', ...verified }, options);
    return checkAgentFailures(report, options);
  }
  if (options.junit) process.stdout.write(cliText('reportJunit', { path: safeText(displayPath(options.junit)) }));
  const judged = report.runs.filter(run => run.status !== 'infra_error').length;
  process.stdout.write(cliText('benchRecovered', { runs: report.runs.length, judged, unjudged: report.runs.length - judged, path: safeText(displayPath(join(folder, 'report.json'))), resume: resumeHint(options, taskProgress(report)) }));
  if (ledgered) process.stdout.write(cliText('benchRecoveredLedger', { written: ledgered.written.length, void: ledgered.void.length, runs: ledgered.void.length ? ledgered.void.map(safeText).join(', ') : '—' }));
  return checkAgentFailures(report, options);
}
/** EX_TEMPFAIL: the bench stopped at an infra_error run (`--stop-on-infra`); resume later. */
const EXIT_STOPPED = 75;

/** 128 + SIGINT, as shells report a command stopped by Ctrl+C. */
const EXIT_INTERRUPTED = 130;

/** Largest bench report read (100 000 runs fit comfortably). */
const MAX_REPORT_BYTES = 128 * 1024 * 1024;

/** Reads and validates one bench report file (either version); a report that does not add up is refused. */
async function readReport(path: string): Promise<BenchReport> {
  let bytes: Buffer;
  try {
    const info = await stat(path);
    if (!info.isFile()) throw Object.assign(new Error('not a file'), { code: 'EISDIR' });
    if (info.size > MAX_REPORT_BYTES) throw new RuntimeError('bench_report_invalid', cliText('reportTooLarge', { size: MAX_REPORT_BYTES / 1024 / 1024 }));
    bytes = await readFile(path);
  } catch (error) {
    if (error instanceof RuntimeError) throw error;
    throw new RuntimeError('usage', cliText('readFailed', { path: safeText(displayPath(path)), code: (error as NodeJS.ErrnoException).code ?? 'error' }));
  }
  try { return validateBenchReport(parseJsonEntry(bytes, 'bench-report.json', 64)); }
  catch (error) {
    if (error instanceof BenchReportError) throw new RuntimeError(error.code, error.message);
    throw new RuntimeError('bench_report_invalid', cliText('reportJson'));
  }
}
/** What every surface is told about a verification: its level, and for /3 the parsers whose values were
 * not re-derived and whether the preset was checked (PADR-0044): such values are never shown confirmed. */
const detailOf = (verified: Verified): VerificationDetail => verified.level === 're-verified' ? { level: 're-verified', notRederived: verified.parsers?.notShipped ?? [], preset: verified.preset ?? null } : { level: 'consistency-checked' };
type Verified = { level: 'consistency-checked' } | ({ level: 're-verified' } & VerificationResult & Partial<Pick<VerificationResultV3, 'references' | 'world' | 'library' | 'parsers' | 'preset'>>);
/** --verify re-judges the run artifacts: a /2 or /3 report against the world stored in its bench folder
 * (a library bench also against this Practonaut's library), a /1 report against the bundled library.
 * Any difference is refused with its named code. */
async function verifyReport(report: BenchReport, runs: string): Promise<Verified> {
  try {
    if (report.schema === BENCH_SCHEMA_V1) return { level: 're-verified', ...await verifyBenchArtifacts(report, runs, await libraryWorld()) };
    if (report.schema === BENCH_SCHEMA_V2) return { level: 're-verified', ...await verifyBenchV2(report, runs, libraryWorld) };
    return { level: 're-verified', ...await verifyBenchV3(report, runs, libraryWorld) };
  } catch (error) { if (error instanceof BenchReportError) throw new RuntimeError(error.code, error.message); throw error; }
}

/** The four files of `--card <out>`: `<out>-light.svg`, `<out>-dark.svg` and their PNGs (`.svg` or
 * `.png` at the end of `<out>` is dropped first). A folder (`<out>` ends with a separator, or
 * `folder` says it is an existing directory) gets them as `card-light.svg` … inside it. */
export function cardPaths(out: string, folder = false): { light: { svg: string; png: string }; dark: { svg: string; png: string } } {
  const base = folder || /[\\/]$/.test(out) ? join(out, 'card') : out.replace(/\.(svg|png)$/i, '');
  return { light: { svg: `${base}-light.svg`, png: `${base}-light.png` }, dark: { svg: `${base}-dark.svg`, png: `${base}-dark.png` } };
}
/** `--card`: both themes as SVG, then as PNG through Chromium; nothing is written unless all four exist. */
async function writeCard(paths: ReturnType<typeof cardPaths>, report: BenchReportView, language: ReturnType<typeof getCliLanguage>, verification: VerificationDetail): Promise<string[]> {
  if (!(await chromiumCheck(true)).ok) throw new RuntimeError('browser_runtime_missing', cliText('cardChromiumMissing'));
  const tokens = await readTokensCss();
  const svgs = { light: renderCard(report, tokens, 'light', language, verification), dark: renderCard(report, tokens, 'dark', language, verification) };
  let drawn: Awaited<ReturnType<typeof renderCardPngs>>;
  try { drawn = await renderCardPngs([svgs.light, svgs.dark]); }
  catch (error) { throw new RuntimeError('browser_start_failed', cliText('cardChromiumStart', { detail: launchFailureDetail(error), advice: browserAdvice() })); }
  if (!drawn.sandbox) process.stderr.write(cliText('cardSandboxNotice'));
  await writeAtomic(paths.light.svg, svgs.light); await writeAtomic(paths.dark.svg, svgs.dark);
  await writeAtomic(paths.light.png, drawn.pngs[0]!); await writeAtomic(paths.dark.png, drawn.pngs[1]!);
  return [paths.light.svg, paths.dark.svg, paths.light.png, paths.dark.png];
}

/** practonaut report <bench.json> [--verify] [--runs <dir>] [--html <out.html>] [--junit <out.xml>]
 * [--card <out>] [--badge <out.svg>] [--json]: validates, optionally re-judges, then renders with the run
 * details from the bench folder. */
export async function commandReport(args: string[]): Promise<number> {
  const parsed = flags(args, ['--html', '--runs', '--junit', '--card', '--badge', '--verdict'], ['--json', '--verify']);
  if (parsed.positional.length !== 1) throw new RuntimeError('usage', cliText('reportUsage'));
  const card = parsed.flags['--card'];
  const paths = card ? cardPaths(card, await stat(card).then(info => info.isDirectory(), () => false)) : undefined;
  const verdict = parsed.flags['--verdict'];
  const path = reportInput(parsed.positional[0]!);
  await separateFiles([path, parsed.flags['--junit'], parsed.flags['--html'], parsed.flags['--badge'],
    verdict, paths?.light.svg, paths?.light.png, paths?.dark.svg, paths?.dark.png]);
  if (verdict) {
    if (!parsed.booleans.has('--verify')) throw new RuntimeError('usage', cliText('verdictVerify'));
    await checkFreshPath(verdict, 'verdictNew');
  }
  const report = await readReport(path), view = toView(report);
  // The bench folder: what --verify re-judges and where the run details come from.
  const runs = parsed.flags['--runs'] ? reportInput(parsed.flags['--runs']) : dirname(path);
  // Without --verify only the report's own arithmetic is checked.
  const verification: Verified = parsed.booleans.has('--verify') ? await verifyReport(report, runs) : { level: 'consistency-checked' };
  const language = getCliLanguage();
  const details = parsed.booleans.has('--json') && !parsed.flags['--html'] && !parsed.flags['--junit'] ? undefined : await loadReportDetails(view, runs, detailWords(language)).catch(() => undefined);
  // With --json the one result line comes last, once every requested file is written: a file that
  // fails ends the command with ok:false and its code instead.
  if (!parsed.booleans.has('--json')) {
    process.stdout.write(renderTable(view, language, details, detailOf(verification)));
    if (verification.level !== 're-verified') process.stdout.write(cliText('reportConsistencyOnly'));
    else if (verification.world === undefined) process.stdout.write(cliText('reportReverified', { runs: verification.reverified, unjudged: verification.unjudged }));
    else {
      const world = { world: safeText(verification.world.id), version: safeText(verification.world.version) };
      process.stdout.write(cliText('reportReverifiedWorld', { ...world, hash: verification.world.contentHash, runs: verification.reverified, unjudged: verification.unjudged, references: verification.references ?? 0 }));
      // What the stored world is anchored to: this Practonaut's library, or only the bench's own record.
      process.stdout.write(verification.library === undefined ? cliText('reportWorldOwn')
        : verification.library.status === 'same' ? cliText('reportLibrarySame', world)
        : cliText('reportLibraryOther', { ...world, shipped: safeText(`${verification.library.shipped.id} ${verification.library.shipped.version}`) }));
      // bench/3: values a parser this Practonaut does not ship read could not be re-derived; a preset of another version was not checked.
      if (verification.parsers?.notShipped.length) process.stdout.write(cliText('reportParsersNotShipped', { parsers: verification.parsers.notShipped.map(safeText).join(', ') }));
      if (verification.preset === 'not-checked') process.stdout.write(cliText('reportPresetUnchecked', { version: safeText(view.environment.practonaut) }));
    }
  }
  const html = parsed.flags['--html'];
  if (html) {
    await writeAtomic(html, renderHtml(view, await readTokensCss(), language, detailOf(verification), details));
    if (!parsed.booleans.has('--json')) process.stdout.write(cliText('reportHtml', { path: safeText(displayPath(html)) }));
  }
  const junit = parsed.flags['--junit'];
  if (junit) {
    await writeAtomic(junit, renderJunit(view, language, detailOf(verification), details));
    if (!parsed.booleans.has('--json')) process.stdout.write(cliText('reportJunit', { path: safeText(displayPath(junit)) }));
  }
  // The card and the badge depend on the report, the language and the verification level only.
  if (paths) {
    const written = await writeCard(paths, view, language, detailOf(verification));
    if (!parsed.booleans.has('--json')) process.stdout.write(cliText('reportCard', { paths: written.map(path => safeText(displayPath(path))).join(', ') }));
  }
  const badge = parsed.flags['--badge'];
  if (badge) {
    await writeAtomic(badge, renderBadge(view, await readTokensCss(), language, detailOf(verification)));
    if (!parsed.booleans.has('--json')) process.stdout.write(cliText('reportBadge', { path: safeText(displayPath(badge)) }));
  }
  if (verdict) await writeVerdict(verdict, view, verification, parsed.booleans.has('--json'));
  if (parsed.booleans.has('--json')) process.stdout.write(safeJson({ ok: true, schema: report.schema, verdictLevel: view.verdictLevel, verification, summary: report.summary }) + '\n');
  return 0;
}

/** The values of `pending`, which run at once. When some fail, the first failure in their order is
 * thrown, whichever failed first in time, so a refusal never depends on which one was quicker. */
export async function inOrder<T>(pending: readonly Promise<T>[]): Promise<T[]> {
  const settled = await Promise.allSettled(pending);
  for (const result of settled) if (result.status === 'rejected') throw result.reason;
  return settled.map(result => (result as PromiseFulfilledResult<T>).value);
}

/** practonaut compare <baseline.json> <candidate.json> [--html <out.html>] [--fail-on-regression]
 * [--verify] [--json]: compares two reports by the rules of PADR-0039 C. Incomparable reports are
 * refused naming every difference; with --fail-on-regression an instance regression exits 2. */
export async function commandCompare(args: string[]): Promise<number> {
  const parsed = flags(args, ['--html'], ['--json', '--verify', '--fail-on-regression']);
  if (parsed.positional.length !== 2) throw new RuntimeError('usage', cliText('compareUsage'));
  const baselinePath = reportInput(parsed.positional[0]!), candidatePath = reportInput(parsed.positional[1]!);
  const html = parsed.flags['--html'];
  // Comparing a report with itself is valid. Neither side may be the output,
  // even when an incomparable pair would produce a refusal page.
  if (html) {
    await separateFiles([baselinePath, html]);
    await separateFiles([candidatePath, html]);
  }
  const baseline = await readReport(baselinePath), candidate = await readReport(candidatePath);
  const level = async (report: BenchReport, path: string): Promise<VerificationDetail> => parsed.booleans.has('--verify') ? detailOf(await verifyReport(report, dirname(path))) : { level: 'consistency-checked' };
  // Each side goes by its label, else its file name (the page title says which is which).
  const named = (report: BenchReportView, path: string): string => report.label ?? basename(path).replace(/\.json$/i, '');
  const views = { baseline: toView(baseline), candidate: toView(candidate) };
  // With --verify both sides are re-verified at once, each re-judging its runs in the checker's own
  // processes; a side that fails is named as before, the baseline before the candidate.
  const [baselineLevel, candidateLevel] = await inOrder([level(baseline, baselinePath), level(candidate, candidatePath)]) as [VerificationDetail, VerificationDetail];
  const sides = { baseline: { report: views.baseline, verification: baselineLevel, name: named(views.baseline, baselinePath) }, candidate: { report: views.candidate, verification: candidateLevel, name: named(views.candidate, candidatePath) } };
  const language = getCliLanguage();
  let comparison;
  // A regression gate compares one world with itself under one reading of results (PADR-0044 decisions 3, 4).
  const options = { regressionGate: parsed.booleans.has('--fail-on-regression') };
  try { comparison = compareReports(views.baseline, views.candidate, options); }
  catch (error) {
    if (!(error instanceof CompareError)) throw error;
    // With --html the refusal is a page too, naming every difference.
    if (html) await writeAtomic(html, renderIncomparableHtml(sides.baseline, sides.candidate, error.differences, await readTokensCss(), language, options));
    const field = (name: string): string => cliText(`compareField_${name}` as Parameters<typeof cliText>[0]);
    // Levels are named in words (PADR-0044 decision 1); every other value as recorded.
    const value = (name: string, given: string): string => name === 'verdictLevel' && (given === 'session' || given === 'artifact') ? cliText(`compareLevel_${given}`) : safeText(given);
    // Different levels are never paired; a different isolation level is a different agent kind; a gate needs one world: other flags cannot fix them.
    const hint = cliText(({ level: 'compareHintLevel', agentKind: 'compareHintAgentKind', gate: 'compareHintGate', settings: 'compareHintSettings' } as const)[refusalHint(error.differences, views.baseline, views.candidate, options)]);
    throw new RuntimeError('compare_incomparable', cliText('compareIncomparable', { differences: error.differences.map(difference => cliText('compareDifference', { field: field(difference.field), baseline: value(difference.field, difference.baseline), candidate: value(difference.field, difference.candidate) })).join('; '), hint }));
  }
  // Each side as report --json names its verification: the level, the parsers not shipped here and
  // whether a preset was checked (a side whose client values are claims never reads as re-derived).
  const sideJson = (schema: string, view: BenchReportView, verification: VerificationDetail): Record<string, unknown> => ({ schema, verdictLevel: view.verdictLevel, verification: verification.level, ...(verification.notRederived?.length ? { notRederived: verification.notRederived } : {}), ...(verification.preset ? { preset: verification.preset } : {}) });
  if (html) await writeAtomic(html, renderCompareHtml(sides.baseline, sides.candidate, comparison, await readTokensCss(), language));
  // The comparison remains available to CI on exit 2. A completed calculation
  // with too few judged repeats must not be reported as a clear regression check.
  const gate = !options.regressionGate ? undefined
    : comparison.regressions.length ? 'instance_regression'
    : comparison.incomplete.length ? 'compare_incomplete'
    : !comparison.regressionSignal || comparison.pairs.some(pair =>
      (pair.baseline?.judged ?? 0) < REGRESSION_REPEATS || (pair.candidate?.judged ?? 0) < REGRESSION_REPEATS)
      ? 'insufficient_repeats' : 'clear';
  if (parsed.booleans.has('--json')) process.stdout.write(safeJson({
    ok: gate !== 'instance_regression' && gate !== 'compare_incomplete',
    ...(gate === undefined ? {} : { gate }),
    baseline: sideJson(baseline.schema, views.baseline, sides.baseline.verification),
    candidate: sideJson(candidate.schema, views.candidate, sides.candidate.verification), comparison,
  }) + '\n');
  else process.stdout.write(renderCompareTable(sides.baseline, sides.candidate, comparison, language));
  if (html && !parsed.booleans.has('--json')) process.stdout.write(cliText('reportHtml', { path: safeText(displayPath(html)) }));
  if (gate !== undefined) {
    const named = (pairs: typeof comparison.regressions): string => pairs.map(pair => `${safeText(pair.taskId)} seed ${pair.seed}`).join(', ');
    if (gate === 'instance_regression') throw new RuntimeError(gate, cliText('compareRegression', { n: comparison.regressions.length, list: named(comparison.regressions) }));
    // A candidate instance that is missing, cut short or not judged could hide a regression: the gate
    // fails on it by its own name, never passes it as "no regression".
    if (gate === 'compare_incomplete') throw new RuntimeError(gate, cliText('compareIncomplete', { n: comparison.incomplete.length, list: named(comparison.incomplete) }));
  }
  return 0;
}
