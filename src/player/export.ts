import type {CurrentSessionExport, ExportPair} from '../host/export-pair.ts';
import type {HostReply,HostView} from '../host/protocol.ts';
import type {Message} from './messages.ts';
import {banner,button,card,disclosure,h,selectField} from './ui/components.ts';

interface Context{
 sourceActionLimit(): number | undefined;
 current():HostView|undefined;request(expectedRevision:number):Promise<HostReply<CurrentSessionExport>>;
 message(key:Message):string;working():boolean;setWorking(value:boolean):void;render():void;announce(text:string):void;
 /** The attempt belongs to the bundled example's demonstration: never saved as anyone's result. */
 demonstration():boolean;
}
/** Each app's own file: the name the host gives it (`practonaut` plus the checker table's extension)
 * and its media type. The Player bundle keeps this copy; a unit test keeps the names equal. */
export const NATIVE_FILES:Readonly<Record<string,{name:string;type:string}>>=Object.freeze({
 excalidraw:Object.freeze({name:'practonaut.excalidraw',type:'application/vnd.excalidraw+json'}),
 drawio:Object.freeze({name:'practonaut.drawio',type:'application/vnd.jgraph.mxfile'}),
});
/** An app the Player has no entry for gets no download: its name matches nothing the host sends. */
const nativeFile=(adapterId:string):{name:string;type:string}=>Object.hasOwn(NATIVE_FILES,adapterId)?NATIVE_FILES[adapterId]!:{name:'',type:'application/octet-stream'};
async function bytesHash(utf8:string):Promise<string>{
 const hash=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(utf8));
 return Array.from(new Uint8Array(hash),byte=>byte.toString(16).padStart(2,'0')).join('');
}

/** Two different routes can have the same length and end state. Compare every transition
 * with the host's visible log. Action parameters are scalars and their key order is immaterial. */
function matchesRoute(log: HostView['log'], visible: HostView['log']): boolean {
  return Array.isArray(log) && log.length === visible.length && visible.every((entry, index) => {
    const saved = log[index];
    if (saved?.hash !== entry.hash || saved.action?.name !== entry.action.name ||
        saved.action.baseStep !== entry.action.baseStep) return false;
    const params = saved.action.params;
    if (!params || typeof params !== 'object' || Array.isArray(params)) return false;
    const keys = Object.keys(entry.action.params);
    return Object.keys(params).length === keys.length &&
      keys.every(key => Object.hasOwn(params, key) && params[key] === entry.action.params[key]);
  });
}

/** Byte checks alone cannot tell an intact older pair from today's export after undo.
 * Check routing metadata without rewriting either download. Full replay belongs to the checker. */
function matchesCurrentPair(value: CurrentSessionExport, view: HostView): boolean {
  const routed = (item: Pick<ExportPair, 'world' | 'taskId' | 'seed' | 'hash'>) =>
    item?.world?.id === view.world.id && item.world.version === view.world.version &&
    item.taskId === view.task.id && item.seed === view.seed && item.hash === view.hash;
  try {
    const pair = JSON.parse(value.session.utf8) as ExportPair;
    return pair?.schema === 'practonaut.export-pair/1' && pair.revision === view.revision &&
      pair.nativeSha256 === value.native.sha256 && routed(value) && routed(pair) && routed(pair.session) &&
      pair.session.schema === 'practonaut.session/1' && matchesRoute(pair.session.log, view.log);
  } catch { return false; }
}

/** Never interpolate a title, path or any other exercise content into a shell command. */
function libraryCommand(world: HostView['world']): string | undefined {
  if (world.adapterId === 'excalidraw' && world.id === 'excalidraw-library')
    return 'practonaut tasks from-session practonaut-session.json practonaut.excalidraw --out packs/my-route';
  if (world.adapterId === 'drawio' && world.id === 'drawio-library')
    return 'practonaut tasks from-session practonaut-session.json practonaut.drawio --app drawio --out packs/my-route';
  return undefined;
}

function ownCommand(adapterId: string, file: boolean): string | undefined {
  if (adapterId === 'excalidraw') return file
    ? 'practonaut tasks from-session practonaut-session.json practonaut.excalidraw --world ./source.pnworld --out packs/my-route'
    : 'practonaut tasks from-session practonaut-session.json practonaut.excalidraw --world ./source --out packs/my-route';
  if (adapterId === 'drawio') return file
    ? 'practonaut tasks from-session practonaut-session.json practonaut.drawio --world ./source.pnworld --out packs/my-route'
    : 'practonaut tasks from-session practonaut-session.json practonaut.drawio --world ./source --out packs/my-route';
  return undefined;
}

/** Both downloads retain one envelope. Artifact strings stay opaque and are never reserialized. */
export function createExportControl(context:Context):{view():HTMLElement}{
 let prepared:CurrentSessionExport|undefined,loading=false,error:Message|undefined;
 let reuse: HTMLDetailsElement | undefined;
 let sourceFile = false;
 const urls=new Set<string>();
 window.addEventListener('pagehide',()=>{for(const url of urls)URL.revokeObjectURL(url);urls.clear();});
 const m=context.message;
 async function prepare():Promise<void>{
  const before=context.current();if(!before||context.working())return;
  loading=true;error=undefined;prepared=undefined;context.setWorking(true);context.render();context.announce(m('exportLoading'));
  try{
   const reply=await context.request(before.revision);
   if(!reply.ok){error=reply.error.code==='result_too_large'?'exportTooLarge':reply.error.code==='stale_base'?'exportStale':reply.error.code==='mirror_unavailable'||reply.error.code==='mirror_timeout'?'exportNeedsReal':'exportFailed';return;}
   const value=reply.value;
   if(value.schema!=='practonaut.export/1'||value.revision!==before.revision||value.hash!==before.hash||value.session.file!=='practonaut-session.json'||value.native.file!==nativeFile(before.world.adapterId).name
    ||typeof value.session.utf8!=='string'||typeof value.native.utf8!=='string'||!/^[a-f0-9]{64}$/.test(value.session.sha256)||!/^[a-f0-9]{64}$/.test(value.native.sha256)
    ||await bytesHash(value.session.utf8)!==value.session.sha256||await bytesHash(value.native.utf8)!==value.native.sha256||!matchesCurrentPair(value,before)){error='exportMismatch';return;}
   prepared=value;
  }catch{error='exportFailed';}
  finally{
   loading=false;context.setWorking(false);context.render();
   const notice=error?m(error):m('exportReady').replace('{n}',String(prepared!.revision));context.announce(notice);
   document.querySelector<HTMLElement>('[data-testid=export-prepare]')?.focus({preventScroll:true});
  }
 }
 function download(which:'session'|'native'):void{
  const current=context.current();if(!prepared||!current||context.working()||prepared.revision!==current.revision||prepared.hash!==current.hash)return;
  const own=nativeFile(current.world.adapterId);
  const artifact=prepared[which],url=URL.createObjectURL(new Blob([artifact.utf8],{type:which==='session'?'application/json':own.type}));urls.add(url);
  const anchor=document.createElement('a');anchor.hidden=true;anchor.href=url;anchor.download=which==='session'?'practonaut-session.json':own.name;
  document.body.append(anchor);anchor.click();anchor.remove();
  setTimeout(()=>{URL.revokeObjectURL(url);urls.delete(url);},1000);
 }
 return{view(){
  const current=context.current(),modelOnly=current?.mirror!=='required',stale=prepared&&(prepared.revision!==current?.revision||prepared.hash!==current?.hash);
  const panel=card({title:m('exportTitle'),level:2});panel.dataset.testid='export-panel';
  panel.append(h('p',{class:'export-status',text:m('exportExplanation')}));
  const demonstration=context.demonstration();
  if(modelOnly)panel.append(banner({tone:'accent',text:m('exportNeedsReal'),testid:'export-model-only'}));
  else if(demonstration)panel.append(banner({tone:'accent',text:m('exportDemonstration'),testid:'export-demonstration'}));
  else if(loading)panel.append(h('p',{class:'export-status',testid:'export-loading',text:m('exportLoading'),attrs:{role:'status'}}));
  else if(error)panel.append(banner({tone:'danger',text:m(error),testid:'export-error',role:'alert'}));
  else if(prepared)panel.append(stale?banner({tone:'warning',text:m('exportStale'),testid:'export-stale'}):h('p',{class:'export-status',testid:'export-ready',text:m('exportReady').replace('{n}',String(prepared.revision)),attrs:{role:'status'}}));
  const actions=h('div',{class:'export-actions'},button({label:m('exportPrepare'),testid:'export-prepare',variant:'secondary',size:'sm',disabled:modelOnly||demonstration||context.working(),onClick:()=>{void prepare();}}));
  if(prepared)actions.append(button({label:m('exportSession'),testid:'export-session',icon:'download',variant:'secondary',size:'sm',disabled:Boolean(stale)||context.working(),onClick:()=>download('session')}),button({label:m('exportNative'),testid:'export-native',icon:'download',variant:'secondary',size:'sm',disabled:Boolean(stale)||context.working(),onClick:()=>download('native')}));
  panel.append(actions);
  // Only a hint. The CLI binds the two files, replays the actions and checks the new task.
  const task = current?.tasks.find(item => item.id === current.task.id);
  const own = task?.level === undefined;
  const limit = context.sourceActionLimit();
  const command = current && task && (own ? ownCommand(current.world.adapterId, sourceFile) : libraryCommand(current.world));
  if (prepared && !stale && !modelOnly && !demonstration && !error && !loading &&
      current?.practiceEvidence && command &&
      (!own || (limit !== undefined && current.log.length > 0 && current.log.length <= limit)) &&
      current.history.length && current.history.every(item => item.actor.kind === 'human' && item.mirrorConfirmed)) {
    const code = h('code', { class: 'export-command' });
    for (const word of command.split(' ')) {
      if (code.childNodes.length) code.append(' ');
      code.append(h('span', { text: word }));
    }
    const select = button({ label: m('reuseSelect'), testid: 'select-task-command', variant: 'secondary', size: 'sm',
      onClick: () => {
        const selection = window.getSelection();
        if (!selection) return;
        selection.selectAllChildren(code);
        context.announce(m('reuseSelected'));
      },
    });
    const source = own ? selectField({
      id: 'reuse-source', testid: 'reuse-source', label: m('reuseSource'), value: sourceFile ? 'file' : 'folder',
      options: [{ value: 'folder', label: m('reuseFolder') }, { value: 'file', label: m('reuseFile') }],
      onChange: value => { sourceFile = value === 'file'; context.render(); },
    }).root : undefined;
    reuse = disclosure({ open: reuse?.open ?? false, summary: m('reuseTitle'),
      testid: own ? 'export-reuse-own' : 'export-reuse', class: 'export-reuse' },
      source,
      h('p', { class: 'export-status', text: own ? m(sourceFile ? 'reuseFileSteps' : 'reuseFolderSteps') : m('reuseFiles') }),
      code, select,
      h('p', { class: 'export-status', text: m('reuseReference') }));
    reuse.querySelector('summary')!.dataset.testid = 'reuse-toggle';
    panel.append(reuse);
  } else reuse = undefined;
  return panel;
 }};
}
