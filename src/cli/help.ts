// Help texts for `practonaut --help` and `practonaut <command> --help` (English and German).
import { DOWNLOAD_RANGE_MB } from './chromium-download.ts';
import type { CliLanguage } from './messages.ts';

type Text = Record<CliLanguage, string>;

const EXIT: Text = {
  en: `Exit codes:
  0  success
  1  usage error (bad command, option or path; validate needs a regular file)
  2  package or source rejected (named code), failed check, rejected bench report, incomparable reports
     or (compare --fail-on-regression) an instance regression or an incomplete candidate,
     or (bench --fail-on-agent-error) a run whose agent failed
  3  environment missing (for example Chromium for --mirror required) or session shutdown failure`,
  de: `Exit-Codes:
  0  Erfolg
  1  Bedienfehler (unbekannter Befehl, Option oder Pfad; validate braucht eine reguläre Datei)
  2  Paket oder Quelle abgelehnt (benannter Code), nicht bestandene Prüfung, abgelehnter Bench-Bericht,
     nicht vergleichbare Berichte oder (compare --fail-on-regression) eine Instanz-Regression oder ein
     unvollständiger Kandidat, oder (bench --fail-on-agent-error) ein Lauf mit gescheitertem Agenten
  3  Umgebung fehlt (etwa Chromium für --mirror required) oder Sitzung nicht sauber beendet`,
};

const TOP: Text = {
  en: `practonaut - a local practice gym for AI agents on real apps

Usage:
  practonaut                      start the bundled example world (same as: practonaut play)
  practonaut [--lang en|de] <command> [options]
  practonaut <command> --help     help for one command
  practonaut --version

Practice:
  play [world|task]  start a practice session and open it in your browser
  tasks init <name>   create a checked example pack from bundled drawings
  tasks validate-pack <name>   check a local pack and its references
  tasks list|show    the bundled Excalidraw task library (play <task-id> opens one; drawio/<task-id>: on draw.io)
  serve [world]      same as play; for scripts use --no-open
  mcp --task <task>  MCP server (stdio) with its own session, for any MCP agent
  bench --agent <a>  score an agent on the task library or your own world (independent checker)
  report <file>      show a bench report as a table, an HTML page, JUnit XML or a result card
  compare <a> <b>    compare two bench reports instance by instance (instance regressions, McNemar)
  setup              download the Chromium headless shell once for the real Excalidraw mirror
                     (--app drawio: also the pinned draw.io release, on request)
  doctor             check the environment

Worlds and results:
  validate <package>        validate a world package
  pack <source-dir>         pack a world source directory into a .pnworld
  run <world.pnworld>       replay an action log headlessly
  check <export|state>      independent end-state check
  tasks from-session <session> <drawing> --out packs/<name>   reuse a practice export
  tasks from-scenes <start> <goal> --out <dir>   make a task from two Excalidraw drawings
  record list|review|delete manage local author recordings
  compile <project.json>    compile an author project into a world

Errors are printed as text; add --json for machine-readable output.
Local data lives in ~/.practonaut (override with PRACTONAUT_HOME).

${EXIT.en}`,
  de: `practonaut – ein lokales Übungsgelände für KI-Agenten an echten Apps

Verwendung:
  practonaut                      startet die mitgelieferte Beispielwelt (wie: practonaut play)
  practonaut [--lang en|de] <Befehl> [Optionen]
  practonaut <Befehl> --help      Hilfe zu einem Befehl
  practonaut --version

Üben:
  play [Welt|Aufgabe] Übungssitzung starten und im Browser öffnen
  tasks init <Name>   geprüftes Beispielpaket aus mitgelieferten Zeichnungen erstellen
  tasks validate-pack <Name>   lokales Paket und Referenzen prüfen
  tasks list|show    die mitgelieferte Excalidraw-Aufgabenbibliothek (play <Aufgaben-ID> öffnet eine; drawio/<Aufgaben-ID>: auf draw.io)
  serve [Welt]       wie play; für Skripte --no-open verwenden
  mcp --task <Aufg.> MCP-Server (stdio) mit eigener Sitzung, für jeden MCP-Agenten
  bench --agent <a>  Agenten an der Aufgabenbibliothek oder eigener Welt bewerten (unabhängiger Prüfer)
  report <Datei>     Bench-Bericht als Tabelle, HTML-Seite, JUnit-XML oder Ergebniskarte zeigen
  compare <a> <b>    zwei Bench-Berichte Instanz für Instanz vergleichen (Instanz-Regressionen, McNemar)
  setup              Chromium Headless Shell einmalig für die echte Excalidraw-Spiegelung laden
                     (--app drawio: auf Wunsch auch das gepinnte draw.io-Release)
  doctor             Umgebung prüfen

Welten und Ergebnisse:
  validate <Paket>          Weltpaket prüfen
  pack <Quellverzeichnis>   Weltquelle zu einer .pnworld packen
  run <welt.pnworld>        Aktionsprotokoll ohne Oberfläche abspielen
  check <Export|Zustand>    unabhängige Endzustandsprüfung
  tasks from-session <Sitzung> <Zeichnung> --out packs/<Name>   Übung als Aufgabe speichern
  tasks from-scenes <Start> <Ziel> --out <Verz.>   Aufgabe aus zwei Excalidraw-Zeichnungen erzeugen
  record list|review|delete lokale Autorenaufnahmen verwalten
  compile <project.json>    Autorenprojekt zu einer Welt kompilieren

Fehler erscheinen als Text; --json liefert maschinenlesbare Ausgabe.
Lokale Daten liegen in ~/.practonaut (änderbar mit PRACTONAUT_HOME).

${EXIT.de}`,
};

const SERVE: Text = {
  en: `Usage: practonaut play|serve [world-dir|world.pnworld|task-id] [options]

Starts a local practice session on 127.0.0.1 and opens it in your default browser.
Without a world, the bundled flow-diagram example starts. A task id from \`practonaut tasks list\`
opens the bundled task library on that task (an existing path of the same name wins).

Options:
  --task <id>                   task to start with (default: the world's first task)
  --seed <n>                    variant seed (default 42)
  --mirror auto|required|off    real Excalidraw mirror: auto (default) mirrors when Chromium is
                                installed and otherwise runs model-only with a warning; required
                                fails without Chromium; off is model-only (never practice evidence)
  --checks <n>                  checks allowed per attempt, 0 to 1000 (a task's own limit can only be
                                lowered); the Player shows how many remain
  --legacy-repair               show the three-step repair guide and saved projects in Create
  --no-open                     print the link without opening a browser
  --require-offline             refuse to start when outbound network probes succeed

The printed link works once and expires after 5 minutes. Type o and Enter for a new link.
Ctrl+C stops the session. Exports are normal browser downloads.`,
  de: `Verwendung: practonaut play|serve [Weltverzeichnis|welt.pnworld|Aufgaben-ID] [Optionen]

Startet eine lokale Übungssitzung auf 127.0.0.1 und öffnet sie im Standardbrowser.
Ohne Welt startet das mitgelieferte Ablaufdiagramm-Beispiel. Eine Aufgaben-ID aus \`practonaut tasks list\`
öffnet die mitgelieferte Aufgabenbibliothek mit dieser Aufgabe (ein gleichnamiger Pfad hat Vorrang).

Optionen:
  --task <id>                   Startaufgabe (Standard: erste Aufgabe der Welt)
  --seed <n>                    Varianten-Seed (Standard 42)
  --mirror auto|required|off    echte Excalidraw-Spiegelung: auto (Standard) spiegelt, wenn Chromium
                                installiert ist, sonst nur Modell mit Warnung; required scheitert
                                ohne Chromium; off ist nur Modell (nie ein Übungsbeleg)
  --checks <n>                  erlaubte Prüfungen je Versuch, 0 bis 1000 (das eigene Limit einer Aufgabe
                                kann nur gesenkt werden); der Player zeigt, wie viele übrig sind
  --legacy-repair               unter „Erstellen“ die bisherige Reparatur mit drei Schritten
                                und gespeicherte Projekte öffnen
  --no-open                     Link ausgeben, ohne einen Browser zu öffnen
  --require-offline             Start verweigern, wenn ausgehende Netzproben gelingen

Der ausgegebene Link gilt einmal und läuft nach 5 Minuten ab. o und Enter erzeugt einen neuen Link.
Ctrl+C beendet die Sitzung. Exporte sind normale Browser-Downloads.`,
};

const TASKS: Text = {
  en: `Usage: practonaut tasks list [drawio/all] [--json]
       practonaut tasks init <name> [--json]
       practonaut tasks validate-pack <name> [--packs-dir <dir>] [--seed-list <seeds>] [--json]
       practonaut tasks show [drawio/]<task-id> [--oracle] [--json]
       practonaut tasks from-session <session.json> <drawing> --out packs/<name>
                                    [--app excalidraw|drawio] [--world <folder|package>] [--task <id>] [--json]
       practonaut tasks from-scenes <start.excalidraw> <goal.excalidraw> --out <dir>
                                    [--task <id>] [--layout relative] [--align] [--tolerance <px>]
                                    [--force] [--json]

init creates a two-step diagram in a new ./packs/<name> folder. Try practonaut tasks init first-flow.
validate-pack checks every reference under ./packs/<name> for the requested seeds (default 1).
list and show describe the bundled Excalidraw task library; --oracle adds the reference solution.
from-session checks both files from a world/2 practice export. Use --app drawio for the draw.io
library, omit it for Excalidraw or pass --world for a custom world. The new pack keeps the active
steps since reset in a private oracle.json and uses the final drawing as its goal. Choose a new folder. Only use CC0 material.
drawio/all and drawio/<task-id> name the same tasks in the draw.io library (play drawio/<task-id>).
from-scenes turns two drawings into a task: the difference becomes the goal (counts, labels, shapes,
colours, frames, groups and arrows by their end labels; --layout relative adds left-to-right order,
--align keeps aligned rows and columns within --tolerance, default 8 px), with error classes, a
reference solution and near misses. It writes <dir>/world/world.json (practise it with
practonaut play <dir>/world) and <dir>/oracle.json beside it. The goal scene must pass the
independent checker and the start scene must fail, or nothing is written.`,
  de: `Verwendung: practonaut tasks list [drawio/all] [--json]
            practonaut tasks init <Name> [--json]
            practonaut tasks validate-pack <Name> [--packs-dir <Ordner>] [--seed-list <Seeds>] [--json]
            practonaut tasks show [drawio/]<Aufgaben-ID> [--oracle] [--json]
            practonaut tasks from-session <sitzung.json> <zeichnung> --out packs/<Name>
                                          [--app excalidraw|drawio] [--world <Ordner|Paket>] [--task <ID>] [--json]
            practonaut tasks from-scenes <start.excalidraw> <ziel.excalidraw> --out <Verzeichnis>
                                         [--task <id>] [--layout relative] [--align] [--tolerance <px>]
                                         [--force] [--json]

init erstellt ein Diagramm mit zwei Schritten im neuen Ordner ./packs/<Name>. Beispiel: practonaut tasks init first-flow.
validate-pack prüft jede Referenz in ./packs/<Name> mit den angegebenen Seeds (Standard 1).
list und show beschreiben die mitgelieferte Excalidraw-Aufgabenbibliothek; --oracle zeigt die Referenzlösung.
from-session prüft beide Dateien eines Übungsexports aus world/2. Für die draw.io-Bibliothek
--app drawio verwenden, für Excalidraw die Option weglassen. Eigene Welten mit --world angeben.
Die aktiven Schritte seit dem letzten Zurücksetzen bleiben in der privaten
oracle.json. Die fertige Zeichnung ist das Ziel. Einen neuen Ordner und nur CC0-Material verwenden.
drawio/all und drawio/<Aufgaben-ID> nennen dieselben Aufgaben in der draw.io-Bibliothek (play drawio/<Aufgaben-ID>).
from-scenes macht aus zwei Zeichnungen eine Aufgabe: Der Unterschied wird zum Ziel (Anzahlen, Beschriftungen,
Formen, Farben, Rahmen, Gruppen und Pfeile über die Beschriftungen ihrer Enden; --layout relative ergänzt die
Reihenfolge von links nach rechts, --align hält ausgerichtete Zeilen und Spalten innerhalb von --tolerance,
Standard 8 px), mit Fehlerklassen, Referenzlösung und Beinahe-Treffern. Es schreibt <Verzeichnis>/world/world.json
(üben mit practonaut play <Verzeichnis>/world) und daneben <Verzeichnis>/oracle.json. Die Zielszene muss den
unabhängigen Prüfer bestehen und die Startszene muss durchfallen, sonst wird nichts geschrieben.`,
};

const COMMANDS: Record<string, Text> = {
  tasks: TASKS,
  play: SERVE,
  serve: SERVE,
  mcp: {
    en: `Usage: practonaut mcp --task <task|world> [--task-id <id>] [--seed <n>] [--mirror auto|required|off] [--checks <n>] [--open]
       practonaut mcp --host <http://127.0.0.1:port> --token-file <path>
       either form: [--call-log <file>]

With --task, starts its own session (a library task such as excalidraw/connect, or a world path) and
serves it over stdio until the client closes. The real Excalidraw mirror runs when Chromium is installed
(--mirror auto). A one-use link to watch the session in your browser is printed on stderr; --open opens it.
  claude mcp add practonaut -- npx -y practonaut mcp --task excalidraw/connect
With --host and --token-file (both printed by play/serve), attaches to a running session that a person
can use at the same time. stdout carries JSON-RPC only. --call-log <file> appends one JSON line per tool call
(request id, tool, result code, result bytes, bridge time) for measurements; bench uses it for each run. --checks <n> (with --task) allows
n checks per attempt, as play does; a used-up limit is refused with check_budget_exhausted.
Tools: observe, list_actions, act, undo, reset, explain_result, check_result; resource practonaut://task; prompt practise.`,
    de: `Verwendung: practonaut mcp --task <Aufgabe|Welt> [--task-id <id>] [--seed <n>] [--mirror auto|required|off] [--checks <n>] [--open]
            practonaut mcp --host <http://127.0.0.1:port> --token-file <Pfad>
            beide Formen: [--call-log <Datei>]

Mit --task startet eine eigene Sitzung (eine Bibliotheksaufgabe wie excalidraw/connect oder ein Weltpfad), die
über stdio bedient wird, bis der Client schließt. Die echte Excalidraw-Spiegelung läuft, wenn Chromium installiert
ist (--mirror auto). Ein Link zum Mitsehen im Browser (gilt einmal) steht auf stderr; --open öffnet ihn.
  claude mcp add practonaut -- npx -y practonaut mcp --task excalidraw/connect
Mit --host und --token-file (beide gibt play/serve aus) bindet an eine laufende Sitzung an, die ein Mensch
gleichzeitig nutzen kann. stdout trägt nur JSON-RPC. --call-log <Datei> hängt je Werkzeugaufruf eine JSON-Zeile an
(Anfrage-ID, Werkzeug, Ergebniscode, Ergebnisbytes, Bridge-Zeit), für Messungen; bench nutzt es für jeden Lauf. --checks <n> (mit --task)
erlaubt n Prüfungen je Versuch wie bei play; ein aufgebrauchtes Limit wird mit check_budget_exhausted abgelehnt.
Werkzeuge: observe, list_actions, act, undo, reset, explain_result, check_result; Ressource practonaut://task; Prompt practise.`,
  },
  bench: {
    en: `Usage: practonaut bench --agent <oracle|random|claude-code|codex|codex-oss|opencode-local|"command … {mcp_config} …">
                        [--model <id>] [--endpoint <url>]
                        [--pack <name> [--packs-dir <dir>]]
                        [--world <dir|.pnworld>] [--tasks all|<id,id,…>] [--oracle <file,…>]
                        [--seeds <n> | --seed-list <seed,seed,…>] [--repeats <k>] [--timeout <seconds>]
                        [--max-actions <n>] [--checks <n>] [--mirror auto|required|off] [--out <report.json>]
                        [--keep-env <name,…>] [--label <text>] [--html <new.html>] [--junit <out.xml>]
                        [--verdict <new.json>] [--fail-on-agent-error]
                        [--stop-on-infra] [--recover <bench folder>] [--json]

Runs every task × seed × repeat in its own session and its own run folder. The agent
reaches the session only through MCP; a command template gets {mcp_config} (path of a generated MCP
configuration) and {prompt}, and is started without a shell (the prompt is also on stdin). oracle plays the
reference solution, random acts at random; neither uses a language model. Scoring uses only the host's
history and a separate checker after the agent stops. Defaults: the task library, all tasks, seeds 1…n with
--seeds (1), 1 repeat, 300 s, 50 actions.
--json sends one summary to stdout once the report and requested exports are written.
Check interrupted, summary.infraErrors and agentFailures before using the score. Progress goes
to stderr. If a recheck or export fails after saving the report, stdout stays empty. The error
on stderr includes recovery.report, recovery.runsDirectory and recovery.resume.
--pack loads a world and its references from ./packs/<name>. Use the pack's own task IDs without a
library prefix. Omit --world and --oracle.
--world runs your own world. --oracle supplies a reference solution (oracle.json beside the world).
The checker must accept each reference before the bench starts. Efficiency needs a reference.
Practonaut does not expose references through MCP. Agents with file or shell access can still read
packs, the library and previous bench folders. Disable those tools or isolate agents from those files.
After the last agent exits, the bench saves the world and references so report --verify works anywhere.
--checks <n> allows n checks per run. A task's own limits (actions, checks) always apply; --checks can only
lower its check limit, and --max-actions stays the outer cap on act, undo and reset calls.
The claude-code preset gets no provider keys, tokens or billing switches (*_API_KEY, *_AUTH_TOKEN,
CLAUDE_CODE_USE_*, …) from your environment, so Claude Code uses the login it has; --keep-env passes named ones on.
codex uses a separate ChatGPT login. Set --model to request a specific model. Credits may be charged.
codex-oss (Responses) and opencode-local (Chat Completions) require --model and --endpoint, for example
--model demo --endpoint http://127.0.0.1:8080/v1. Use a numeric loopback address and omit --keep-env.
Both stop on the first infrastructure error. Check where your server forwards requests before starting.
All three use experimental parsers. Model identity, charges and tool restrictions remain unverified.
--html rechecks the run artifacts and saves a static report. Open the new file in your browser.
    practonaut bench --agent oracle --tasks excalidraw/connect --mirror off --html result.html
--verdict rechecks the run artifacts and writes a new self-reported JSON file for deterministic graders.
Only a complete bench with all runs passing and ending normally earns pass. Use a fresh path for each bench.
--junit also writes the runs as JUnit XML for CI test views: one test case per run, a run that did not pass
as a failure naming its unmet conditions and error classes, a run without a verdict as an error.
--fail-on-agent-error exits 2 (agent_failed) after writing everything when a run's agent failed or could not
start (a missing or expired login makes every run fail): in CI that stops the job before compare.
A run whose client reports a usage or rate limit or an API error, or whose agent ends without completing and
without a tool call, is an infra_error and is not judged. --stop-on-infra stops at the first one, writes a
partial report naming the remaining tasks and exits 75: wait until the limit window is over, then resume.
--recover <bench folder> with the bench's own arguments rebuilds the report of a bench that was killed (kill -9,
power loss, a second Ctrl+C) from its run folders, verified like report --verify, and names the tasks to resume.
Keep preset-exit in every judged run folder. With --recover, put --junit outside the bench folder.
Ctrl+C stops after the running agent and writes a partial report. A second Ctrl+C kills the agent's process group
(on Windows its tree), waits up to 5 s for its proven end and exits without a report; a third exits at once.
Writes practonaut.bench/3 at session level (schemas/bench.v3.json); see docs/benchmarks/README.md.`,
    de: `Verwendung: practonaut bench --agent <oracle|random|claude-code|codex|codex-oss|opencode-local|"Befehl … {mcp_config} …">
                        [--model <ID>] [--endpoint <URL>]
                        [--pack <Name> [--packs-dir <Ordner>]]
                        [--world <Ordner|.pnworld>] [--tasks all|<id,id,…>] [--oracle <Datei,…>]
                        [--seeds <n> | --seed-list <Seed,Seed,…>] [--repeats <k>] [--timeout <Sekunden>]
                        [--max-actions <n>] [--checks <n>] [--mirror auto|required|off] [--out <bericht.json>]
                        [--keep-env <Name,…>] [--label <Text>] [--html <neu.html>] [--junit <out.xml>]
                        [--verdict <neu.json>] [--fail-on-agent-error]
                        [--stop-on-infra] [--recover <Bench-Ordner>] [--json]

Fährt jede Aufgabe × Seed × Wiederholung in eigener Sitzung und eigenem Laufordner. Der
Agent erreicht die Sitzung nur über MCP; eine Befehlsvorlage bekommt {mcp_config} (Pfad einer erzeugten
MCP-Konfiguration) und {prompt} und startet ohne Shell (der Prompt kommt auch über stdin). oracle spielt die
Referenzlösung, random handelt zufällig; beide ohne Sprachmodell. Bewertet wird nur aus der Host-Historie und
mit einem getrennten Prüfer nach dem Ende des Agenten. Standard: die Aufgabenbibliothek, alle Aufgaben, mit
--seeds die Seeds 1…n (1), 1 Wiederholung, 300 s, 50 Aktionen.
--json gibt eine Zusammenfassung auf stdout aus, sobald der Bericht und alle angeforderten
Exporte geschrieben sind. Prüfen Sie vor der Auswertung interrupted, summary.infraErrors und
agentFailures. Fortschrittsmeldungen gehen an stderr. Scheitert nach dem Speichern die Nachprüfung
oder der Export, bleibt stdout leer. Der Fehler auf stderr enthält recovery.report,
recovery.runsDirectory und recovery.resume.
--pack lädt Welt und Referenzen aus ./packs/<Name>. Verwenden Sie die Aufgaben-IDs des Pakets ohne
Bibliothekspräfix. Lassen Sie --world und --oracle weg.
--world lädt Ihre eigene Welt. --oracle gibt eine Referenzlösung an (oracle.json neben der Welt).
Der Prüfer muss jede Referenz vor dem Start bestätigen. Die Effizienzmessung setzt eine Referenz voraus.
Über MCP erhält der Agent keine Referenzen. Mit Datei- oder Shellzugriff kann er Pakete, die Bibliothek
und frühere Ergebnisse lesen. Sperren Sie diese Werkzeuge oder isolieren Sie den Agenten von den Dateien.
Nach dem letzten Lauf speichert Practonaut Welt und Referenzen für report --verify im Bench-Ordner.
--checks <n> erlaubt n Prüfungen je Lauf. Die eigenen Limits einer Aufgabe (Aktionen, Prüfungen) gelten immer;
--checks kann ihr Prüflimit nur senken, und --max-actions bleibt die äußere Grenze für act, undo und reset.
Die Voreinstellung claude-code bekommt keine Anbieterschlüssel, -token oder Abrechnungsschalter
(*_API_KEY, *_AUTH_TOKEN, CLAUDE_CODE_USE_*, …) aus Ihrer Umgebung; Claude Code nutzt so seine eigene Anmeldung.
--keep-env gibt genannte weiter.
codex nutzt eine separate ChatGPT-Anmeldung. Mit --model wählen Sie ein Modell. Es können Kosten entstehen.
codex-oss (Responses) und opencode-local (Chat Completions) brauchen --model und --endpoint, etwa
--model demo --endpoint http://127.0.0.1:8080/v1. Geben Sie eine numerische Loopback-Adresse an und lassen
Sie --keep-env weg. Beide stoppen beim ersten Infrastrukturfehler. Prüfen Sie vorab, wohin Ihr Server Anfragen leitet.
Die drei experimentellen Parser können Modell, Kosten und Werkzeugbeschränkungen nicht bestätigen.
--html prüft die Laufdaten erneut und speichert einen statischen Bericht. Öffnen Sie die neue Datei im Browser.
    practonaut bench --agent oracle --tasks excalidraw/connect --mirror off --html result.html
--verdict prüft die Laufdaten erneut und schreibt eine neue JSON-Datei für deterministische Auswertungen.
Das Ergebnis gilt als selbst gemeldet. Nur vollständig und fehlerfrei bestandene Läufe ergeben pass.
Wählen Sie für jede Auswertung einen neuen Pfad.
--junit schreibt die Läufe zusätzlich als JUnit-XML für Testansichten in CI: ein Testfall je Lauf, ein nicht
bestandener Lauf als failure mit den nicht erfüllten Bedingungen und Fehlerklassen, ein Lauf ohne Urteil als error.
--fail-on-agent-error endet nach dem Schreiben mit Exit 2 (agent_failed), wenn der Agent eines Laufs scheiterte
oder nicht startete (fehlende oder abgelaufene Anmeldung lässt jeden Lauf scheitern): in CI vor compare.
Ein Lauf, dessen Client ein Nutzungs- oder Ratenlimit oder einen API-Fehler meldet oder dessen Agent ohne
Abschluss und ohne einen Werkzeugaufruf endet, ist ein infra_error und wird nicht bewertet. --stop-on-infra hält
beim ersten an, schreibt einen Teilbericht mit den übrigen Aufgaben und endet mit 75; nach dem Limitfenster
fortsetzen.
--recover <Bench-Ordner> mit den Argumenten des Benchs baut den Bericht eines beendeten Benchs (kill -9, Stromausfall,
zweites Strg+C) aus seinen Laufordnern neu, geprüft wie report --verify, und nennt die Aufgaben zum Fortsetzen.
In jedem bewerteten Laufordner preset-exit behalten. Bei --recover die --junit-Datei außerhalb des Bench-Ordners ablegen.
Strg+C beendet nach dem laufenden Agenten mit Teilbericht. Ein zweites Strg+C beendet die Prozessgruppe des Agenten
(unter Windows seinen Prozessbaum), wartet bis zu 5 s auf das belegte Ende und beendet ohne Bericht; ein drittes sofort.
Schreibt practonaut.bench/3 auf Sitzungsebene (schemas/bench.v3.json); siehe docs/benchmarks/README.md.`,
  },
  report: {
    en: `Usage: practonaut report <bench.json> [--verify [--verdict <new.json>]] [--runs <dir>] [--html <out.html>] [--junit <out.xml>]
                         [--card <out>] [--badge <out.svg>] [--json]

Checks a bench report (practonaut.bench/3, /2 or /1) for consistency (every pass and aggregate is re-derived from
the verdicts in the file; a report that does not add up is rejected with exit 2) and prints a table, or writes
a static HTML page. Consistency is not proof: a consistently edited file passes. Rates are fractions with a
95 % interval; failures come first with why they failed, read from the bench folder (default: the report's
folder; else --runs <bench folder>): the unmet conditions and the action after which each was last lost,
error classes, the trajectory, the final board and the call log. --verify re-judges every run from the
artifacts in that folder: for /2 the stored world (for a library bench of this Practonaut's library version:
against that library's content), the references and every artifact and log against the hashes the report
binds, every reference against the stored world, the independent checker on the session and the native
export, and the condition trace; a /1 report is re-judged against the bundled task library. Any difference:
exit 2, with bench_world_changed, bench_artifact_changed, bench_reference_invalid or bench_report_invalid. The
output shows the world's content hash; validate --json prints it for a world package.
--verify --verdict writes a self-reported verdict for deterministic graders. Choose a new file each time.
--junit writes the runs as JUnit XML (one test case per run; a run without a verdict is an error).
--card writes a 1280 × 640 result card: <out>-light.svg, <out>-dark.svg and both as PNG (drawn with the
Chromium from practonaut setup). --badge writes a one-line SVG badge, light or dark as the reader's system
prefers. Both carry the fraction with its 95 % interval, n, the verification status (consistency-checked
unless --verify re-judged the runs), the isolation level, the mirror and any run without a verdict; the same
report gives the same bytes.`,
    de: `Verwendung: practonaut report <bench.json> [--verify [--verdict <neu.json>]] [--runs <Ordner>] [--html <out.html>] [--junit <out.xml>]
                              [--card <Ziel>] [--badge <out.svg>] [--json]

Prüft einen Bench-Bericht (practonaut.bench/3, /2 oder /1) auf Stimmigkeit (jedes Bestehen und jede Kennzahl wird
aus den Urteilen in der Datei neu abgeleitet; ein Bericht, der nicht aufgeht, wird mit Exit 2 abgelehnt) und zeigt
eine Tabelle oder schreibt eine statische HTML-Seite. Stimmigkeit ist kein Beweis: Eine stimmig bearbeitete Datei
besteht. Raten stehen als Brüche mit 95-%-Intervall; nicht bestandene Läufe kommen zuerst, mit dem Grund aus dem
Bench-Ordner (Standard: Ordner des Berichts, sonst --runs <Bench-Ordner>): die nicht erfüllten Bedingungen und
die Aktion, nach der jede zuletzt verloren ging, Fehlerklassen, der Verlauf, die Zeichnung am Ende und das
Aufrufprotokoll. --verify beurteilt jeden Lauf aus den Artefakten dieses Ordners neu: bei /2 gespeicherte Welt
(bei einem Bibliotheks-Bench der Bibliotheksversion dieses Practonaut gegen deren Inhalt), Referenzen und jedes
Artefakt und Protokoll gegen die gebundenen Hashes, jede Referenz gegen die gespeicherte Welt, der unabhängige
Prüfer auf Sitzung und nativem Export und der Bedingungsverlauf; ein /1-Bericht wird gegen die mitgelieferte
Aufgabenbibliothek nachgerechnet. Jede Abweichung: Exit 2, mit bench_world_changed, bench_artifact_changed,
bench_reference_invalid oder bench_report_invalid. Die Ausgabe zeigt den Inhalts-Hash der Welt; validate --json
gibt ihn für ein Weltpaket aus.
--verify --verdict schreibt ein selbst gemeldetes Prüfergebnis für deterministische Auswertungen.
Wählen Sie für jede Auswertung eine neue Datei.
--junit schreibt die Läufe als JUnit-XML (ein Testfall je Lauf; ein Lauf ohne Urteil ist ein error).
--card schreibt eine Ergebniskarte mit 1280 × 640 Pixeln: <Ziel>-light.svg, <Ziel>-dark.svg und beide als PNG
(gezeichnet mit dem Chromium aus practonaut setup). --badge schreibt ein einzeiliges SVG-Badge, hell oder dunkel,
wie das System des Lesers es bevorzugt. Beide tragen den Bruch mit 95-%-Intervall, n, den Prüfstatus (auf
Stimmigkeit geprüft, außer --verify hat die Läufe neu beurteilt), die Isolationsstufe, die Spiegelung und jeden
Lauf ohne Urteil; derselbe Bericht ergibt dieselben Bytes.`,
  },
  compare: {
    en: `Usage: practonaut compare <baseline.json> <candidate.json> [--html <out.html>] [--fail-on-regression]
                          [--verify] [--json]

Compares two bench reports by the rules of PADR-0039. They must agree on the world content, the grid of tasks
and seeds, the mirror, the action budget and the isolation level; otherwise compare refuses with exit 2
(compare_incomparable) and names every difference. The unit is the instance (task × seed): its repeats give
one outcome per side (a pass when at least half of all its repeats passed; a run that was not judged counts as
not passed). An instance regression has at least three judged repeats on each side, all passed on the baseline
and all failed on the candidate; with fewer repeats a flip is listed as a single run, never a regression. The
rate verdict uses an exact McNemar test on the instances the two disagree on: improvement or decline at
p < 0.05, otherwise "rate difference not distinguishable at this n".
--fail-on-regression exits 2 (instance_regression) when there is an instance regression, and 2
(compare_incomplete) when a candidate instance is missing, cut short or holds a run that was not judged.
--verify re-verifies each report from its own folder first. --html writes a static page (also for reports
that cannot be compared).`,
    de: `Verwendung: practonaut compare <basis.json> <kandidat.json> [--html <out.html>] [--fail-on-regression]
                          [--verify] [--json]

Vergleicht zwei Bench-Berichte nach den Regeln von PADR-0039. Sie müssen im Inhalt der Welt, im Raster aus
Aufgaben und Seeds, in der Spiegelung, im Aktionsbudget und in der Isolationsstufe übereinstimmen; sonst lehnt
compare mit Exit 2 ab (compare_incomparable) und nennt jeden Unterschied. Einheit ist die Instanz (Aufgabe × Seed):
ihre Wiederholungen ergeben je Seite ein Ergebnis (bestanden, wenn mindestens die Hälfte all ihrer
Wiederholungen bestand; ein nicht bewerteter Lauf zählt als nicht bestanden). Eine Instanz-Regression hat auf
jeder Seite mindestens drei bewertete Wiederholungen, alle bestanden bei der Basis und alle nicht bestanden beim
Kandidaten; mit weniger Wiederholungen ist ein Wechsel ein Einzellauf, nie eine Regression. Das Urteil über
Raten nutzt einen exakten McNemar-Test auf den Instanzen, in denen sich beide unterscheiden: Verbesserung oder
Verschlechterung bei p < 0,05, sonst „Unterschied der Raten bei diesem n nicht unterscheidbar“.
--fail-on-regression endet mit Exit 2 (instance_regression), wenn es eine Instanz-Regression gibt, und mit Exit 2
(compare_incomplete), wenn eine Instanz des Kandidaten fehlt, abgebrochen wurde oder einen nicht bewerteten
Lauf enthält. --verify rechnet jeden Bericht zuerst aus seinem eigenen Ordner nach. --html schreibt eine
statische Seite (auch für Berichte, die sich nicht vergleichen lassen).`,
  },
  setup: {
    en: `Usage: practonaut setup [--app drawio [--from <file>]]

Downloads the one thing the real Excalidraw mirror needs, Playwright's pinned Chromium headless shell
(about ${DOWNLOAD_RANGE_MB.min} to ${DOWNLOAD_RANGE_MB.max} MB depending on the platform), or reuses the cached copy.
Before downloading, setup shows the estimated size for your platform.
Without it, practice runs model-only. Installing Practonaut never downloads a browser by itself.

--app drawio also downloads the pinned, unmodified draw.io release (draw.war, 48,442,174 bytes), or
checks a copy given with --from, and keeps it only when its size and SHA-256 match the pin. Nothing
else ever downloads it. draw.io's mirror needs the Chromium sandbox; setup says when this system
refuses it. draw.io is a registered trademark; Practonaut is not affiliated with, endorsed or
sponsored by draw.io Ltd or draw.io AG.`,
    de: `Verwendung: practonaut setup [--app drawio [--from <Datei>]]

Lädt das Einzige, was die echte Excalidraw-Spiegelung braucht: Playwrights gepinnte Chromium Headless Shell
(etwa ${DOWNLOAD_RANGE_MB.min} bis ${DOWNLOAD_RANGE_MB.max} MB je nach Plattform), oder nutzt den Cache.
Vor dem Download zeigt setup die geschätzte Größe für deine Plattform an.
Ohne sie läuft Übung nur im Modell. Die Installation von Practonaut lädt nie selbst einen Browser.

--app drawio lädt zusätzlich das gepinnte, unveränderte draw.io-Release (draw.war, 48.442.174 Bytes)
oder prüft eine mit --from übergebene Kopie und behält es nur, wenn Größe und SHA-256 dem Pin
entsprechen. Nichts anderes lädt es je. Die draw.io-Spiegelung braucht die Chromium-Sandbox; setup
sagt, wenn dieses System sie verweigert. draw.io ist eine eingetragene Marke; Practonaut ist mit
draw.io Ltd und draw.io AG nicht verbunden und wird von ihnen weder unterstützt noch gesponsert.`,
  },
  doctor: {
    en: `Usage: practonaut doctor [--adapter] [--dev] [--json]

Checks Node and Chromium. --adapter makes Chromium required (real mirror, run, adapter tests);
--dev adds the repository tool chain (npm, git, optional gitleaks and Docker).`,
    de: `Verwendung: practonaut doctor [--adapter] [--dev] [--json]

Prüft Node und Chromium. --adapter macht Chromium zur Pflicht (echte Spiegelung, run, Adaptertests);
--dev ergänzt die Werkzeuge des Repositorys (npm, git, optional gitleaks und Docker).`,
  },
  validate: {
    en: `Usage: practonaut validate <package.pnworld> [--json]

Validates archive structure, names, sizes, manifest, hashes and media types, then world semantics,
provenance and rights. Nothing is extracted to disk.`,
    de: `Verwendung: practonaut validate <paket.pnworld> [--json]

Prüft Archivstruktur, Namen, Größen, Manifest, Hashes und Medientypen, danach Weltsemantik,
Herkunft und Rechte. Nichts wird auf die Platte entpackt.`,
  },
  pack: {
    en: `Usage: practonaut pack <source-dir> --out <world.pnworld> [--json]

Packs a world source directory (world.json + assets/) into a deterministic package and validates it.`,
    de: `Verwendung: practonaut pack <Quellverzeichnis> --out <welt.pnworld> [--json]

Packt ein Weltquellverzeichnis (world.json + assets/) deterministisch und prüft das Ergebnis.`,
  },
  run: {
    en: `Usage: practonaut run <world.pnworld> --seed <n> --actions <log.json> [--task <id>]
                      [--state-out <state.json>] [--export <prefix>] [--mirror required|off]

Replays an action log through the core and (default) the real Excalidraw mirror; prints JSON.`,
    de: `Verwendung: practonaut run <welt.pnworld> --seed <n> --actions <log.json> [--task <id>]
                      [--state-out <state.json>] [--export <Präfix>] [--mirror required|off]

Spielt ein Aktionsprotokoll durch den Kern und (Standard) die echte Excalidraw-Spiegelung; Ausgabe JSON.`,
  },
  check: {
    en: `Usage: practonaut check <export|state> --world <world.pnworld> [--bundle <bundle.pncheck>]
                        [--seed <n>] [--task <id>] [--pair <practonaut-session.json>]

Independent end-state check in a separate process. --pair binds a native export to its session export.`,
    de: `Verwendung: practonaut check <Export|Zustand> --world <welt.pnworld> [--bundle <bundle.pncheck>]
                        [--seed <n>] [--task <id>] [--pair <practonaut-session.json>]

Unabhängige Endzustandsprüfung in einem eigenen Prozess. --pair bindet einen nativen Export an seinen Sitzungsexport.`,
  },
  record: {
    en: `Usage: practonaut record list | review <id> | delete <id>

Manages author recordings in ~/.practonaut/recordings (PRACTONAUT_HOME).`,
    de: `Verwendung: practonaut record list | review <id> | delete <id>

Verwaltet Autorenaufnahmen in ~/.practonaut/recordings (PRACTONAUT_HOME).`,
  },
  compile: {
    en: `Usage: practonaut compile <project.json> --out <world.pnworld> [--checker <bundle.pncheck>]
                          [--recordings-root <directory>]`,
    de: `Verwendung: practonaut compile <project.json> --out <welt.pnworld> [--checker <bundle.pncheck>]
                          [--recordings-root <Verzeichnis>]`,
  },
};

export function topHelp(language: CliLanguage): string { return TOP[language]; }
export function commandHelp(command: string, language: CliLanguage): string | undefined {
  return Object.hasOwn(COMMANDS, command) ? COMMANDS[command]![language] : undefined;
}
export const HELP_COMMANDS: readonly string[] = Object.freeze(Object.keys(COMMANDS));
