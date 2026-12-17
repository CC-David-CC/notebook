import './style.css';
import {connectNotebookProgram} from './program.mjs';
import {pythonKernelArgs,waitForNotebookApp,waitForPython,waitForPythonSpec} from './kernel-start.mjs';
import {createJupytextClient,notebookFormat,authoredContent,authoredModel,textLoss} from './jupytext-client.mjs';
export function mount(host) {
 const body=host.ui.make('div','window-content notebook-app');
 let view;
 function begin() {
  const launch=host.w.launchContext;
  const attempt=mountNotebook(host,body,error=>{
   if(view!==attempt || !attempt.valid()) return;
   const hadFocus=body.contains(document.activeElement);
   attempt.dispose();
   host.w.launchContext=launch;
   const detail=error?.message;
   const text=detail ? 'Notebook could not start. '+detail : 'Notebook could not start.';
   const message=host.ui.make('div','app-status notebook-start-message',text);
   message.setAttribute('role','status');
   const retry=host.ui.textButton('Retry Notebook',begin);
   const actions=host.ui.make('div','notebook-start-actions');
   actions.append(retry);
   body.replaceChildren(message,actions);
   if(hadFocus) retry.focus();
  });
  view=attempt;
 }
 begin();
 return {element:body,dispose(){view.dispose();}};
}

function mountNotebook(host,body,onStartupFailure) {
 const {w}=host,{make,textButton,appInput}=host.ui,{workspaceMirrorContext,workspaceOwner}=host.storage,owner=w.launchContext?.owner||workspaceOwner();w.ownerSub=owner;
 const bar=make('div','notebook-bar'),path=appInput('Notebook file path',w.launchContext?.path||'/Notebook.ipynb'),status=make('div','app-status'),fileWarning=make('p','notebook-file-warning'),frame=document.createElement('iframe'),retry=textButton('Retry saved notebook',()=>{if(recoveryTarget)void open(recoveryTarget);});retry.hidden=true;retry.disabled=true;
 status.textContent='Loading Notebook editor…';
 status.setAttribute('role','status');
 frame.inert=bar.inert=true;
 fileWarning.hidden=true;fileWarning.setAttribute('role','status');frame.title='JupyterLite';frame.sandbox='allow-scripts allow-same-origin allow-modals';
 const mobile=make('div','notebook-mobile-controls');mobile.hidden=true;mobile.inert=true;mobile.setAttribute('aria-label','Notebook controls');
 let mobileApp=null,removeMobile=()=>{},showMobileTools=false;
 const runCell=textButton('Run cell',()=>runMobileNotebookCommand('notebook:run-cell'));
 const addCell=textButton('Add cell',()=>runMobileNotebookCommand('notebook:insert-cell-below'));
 const more=textButton('More controls',()=>{if(!valid()||!mobileApp)return;showMobileTools=!showMobileTools;setMobileTools();});more.setAttribute('aria-expanded','false');
 const cellTools=make('div','notebook-mobile-row');
 cellTools.append(runCell,addCell,more);
 const fileTools=make('div','notebook-mobile-row');
 fileTools.append(textButton('Open notebook',chooseOpen),textButton('Save notebook',saveLinked));
 const dataFiles=make('details','notebook-mobile-data');
 dataFiles.append(make('summary','','Data files'));
 const dataTools=make('div','notebook-mobile-row');
 dataTools.append(textButton('Import data',importData),textButton('Save Python output',exportData));
 dataFiles.append(dataTools);
 fileTools.append(dataFiles);
 mobile.append(cellTools,fileTools);
 function isCurrentNotebook(app,widget) {
  const shell=app?.shell;
  if(!shell||!widget)return false;
  if(shell.currentWidget)return shell.currentWidget===widget;
  const visible=[...shell.widgets('main')].filter(item=>item.isVisible);
  return visible.length===1&&visible[0]===widget;
 }
 function runMobileNotebookCommand(command) {
  if(!valid()||!mobileApp)return;
  const {shell,commands}=mobileApp;
  if(!shell.currentWidget&&isCurrentNotebook(mobileApp,linkedWidget))shell.activateById(linkedWidget.id);
  if(commands.isEnabled(command))void commands.execute(command);
 }
 function setMobileTools(){if(!mobileApp)return;body.classList.toggle('notebook-show-tools',showMobileTools&&!mobile.hidden);const shell=mobileApp.shell,toolbar=linkedWidget?.toolbar;if(toolbar&&!mobile._toolbars.has(toolbar))mobile._toolbars.set(toolbar,toolbar.isHidden);for(const [item,originallyHidden] of mobile._toolbars){if(item.isDisposed){mobile._toolbars.delete(item);continue;}if(!originallyHidden){if(showMobileTools)item.show();else item.hide();}}const panel=mobile._topPanel;if(panel&&!panel.originallyHidden){if(showMobileTools)panel.item.show();else panel.item.hide();}for(const side of ['left','right']){const wasVisible=mobile._sideVisible?.[side];if(wasVisible&&shell.isSideTabBarVisible(side)!==showMobileTools)shell.toggleSideTabBarVisibility(side);}if(!showMobileTools){shell.collapseLeft();shell.collapseRight();}more.setAttribute('aria-expanded',String(showMobileTools));}
 function installMobileLayout(app){
  removeMobile();const shell=app?.shell;if(typeof ResizeObserver!=='function'||!shell||['widgets','collapseLeft','collapseRight','expandLeft','expandRight','isSideTabBarVisible','toggleSideTabBarVisibility'].some(name=>typeof shell[name]!=='function'))return;
  mobileApp=app;mobile._toolbars=new Map();let narrow=false,restore=null;const doc=frame.contentDocument,style=doc.createElement('style');
  style.textContent='@media (pointer:coarse){.lm-MenuBar-item,.jp-SideBar .lm-TabBar-tab{min-height:44px}.lm-Menu-item[data-type=command]{height:44px!important}#jp-menu-panel{min-width:0;max-width:100%;overflow-x:auto}}';doc.head.append(style);
  const refresh=()=>{if(!valid())return;const width=frame.getBoundingClientRect().width;if(width<=0)return;const next=width<600;if(next===narrow)return;narrow=next;mobile.hidden=!narrow;body.classList.toggle('notebook-narrow',narrow);
   if(narrow){const shell=app.shell;restore={left:shell.leftCollapsed,right:shell.rightCollapsed};const top=[...shell.widgets('top')].find(x=>x.id==='jp-menu-panel')?.parent;mobile._topPanel=top?{item:top,originallyHidden:top.isHidden}:null;mobile._sideVisible={left:shell.isSideTabBarVisible('left'),right:shell.isSideTabBarVisible('right')};showMobileTools=false;setMobileTools();}
   else if(restore){showMobileTools=true;setMobileTools();if(!restore.left)app.shell.expandLeft();if(!restore.right)app.shell.expandRight();restore=null;showMobileTools=false;}
  };
  const observer=new ResizeObserver(refresh);observer.observe(frame);refresh();removeMobile=()=>{observer.disconnect();if(narrow){showMobileTools=true;setMobileTools();}style.remove();mobile.hidden=true;body.classList.remove('notebook-narrow','notebook-show-tools');mobile._topPanel=null;mobile._sideVisible=null;mobileApp=null;};
 }
 const guide=make('details','notebook-guide'),summary=document.createElement('summary'),guideText=document.createElement('p');summary.textContent='Getting started and Python environments';guideText.textContent='Run the example cell with Shift+Enter or the Run button, then change the measurements and run it again. File → Save to My files stores a Python text notebook in My files by default. Text notebooks save code and text, not output or notebook metadata; save as .ipynb and use Save to My files after running to keep output and metadata. Running alone does not save output. Unsaved changes and output can be lost on a crash or window close;  Jupyter’s own save keeps its temporary working copy. File → Import data from My files copies a data file into this notebook’s temporary Python workspace and shows its working name. File → Save working file to My files copies a Python output back, including files in folders such as results/plot.svg. These are separate copies, not automatic synchronization. Choose the same working filename when importing on another device so your Python code can use it unchanged. Working files stay browser-local until removed or browser data is cleared; Python outputs need explicit saving to My files. Python here runs in your browser; native Linux programs and subprocesses require the separate Linux Terminal. Use your Files home in Linux Terminal for shared workspace documents.';guide.append(summary,guideText);
 let disposed=false,manager=null,storageName=null,localPath='codi-'+crypto.randomUUID()+'.ipynb',version=null,linkedPath=null,busy=false,startupTimer,starting=true,linkedWidget=null,debounce=null,changing=false,unwatchFile=()=>{},fileWatchSerial=0,fileCheckSerial=0,removeMenu=()=>{},menuApp=null,choosingSave=false,recoveryTarget=null,saveRetryAttempts=0,autoSaveSuspended=false;const conversion=createJupytextClient(host.signal);let lastSource=null,savedSource=null,textMetadataAtRisk=false;const state=w.notebook??={dirty:false},ownedPaths=new Set([localPath]);
 const valid=()=>!disposed&&!host.signal.aborted&&body.isConnected&&owner===workspaceOwner(),tell=s=>{if(valid())status.textContent=s;};
 function updateTitle(p){program?.linkedPathChanged();const title=p.split('/').pop()+' — Python Notebook';if(w.title===title)return;w.title=title;host.desktop.render();}
 function pendingSave(){const wasDirty=state.dirty,revision=state.revision||0;let committed=false;state.dirty=true;return {committed(){committed=true;},finish(){if(!committed&&(state.revision||0)===revision)state.dirty=wasDirty;}};}
 async function discardChanges(message){const before=state.revision||0;try{const confirmed=await host.ui.confirm(message,{title:'Unsaved changes',confirmLabel:'Discard changes',cancelLabel:'Keep editing',danger:true,signal:host.signal});if(!confirmed||!valid())return false;if((state.revision||0)!==before){tell('The notebook changed while the confirmation was open. Try again.');return false;}return true;}catch(e){if(valid())tell('Could not confirm opening: '+e.message);return false;}}
 function watchFile(c,p){unwatchFile();const serial=++fileWatchSerial;fileWarning.hidden=true;fileWarning.textContent='';const check=async()=>{const expected=version,checkId=++fileCheckSerial;if(!valid()||!c.valid()||!expected||linkedPath!==p)return;let message='';try{const f=await c.files.stat(p);if(f.status==='conflict')message='This notebook has conflicting copies. Your current notebook remains open; resolve the conflict in Files.';else if(f.version!==expected)message='The saved notebook changed. Your current notebook remains open; save a copy or reopen it.';}catch{message='The saved notebook is unavailable. Your current notebook remains open.';}if(valid()&&c.valid()&&serial===fileWatchSerial&&checkId===fileCheckSerial&&linkedPath===p&&version===expected){fileWarning.textContent=message;fileWarning.hidden=!message;}};unwatchFile=c.files.subscribe(check);queueMicrotask(check);}
 async function start(){const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(owner));if(!valid())return;const id=Array.from(new Uint8Array(bytes),n=>n.toString(16).padStart(2,'0')).join('');storageName='Codi notebooks '+id;const url=new URL('./node_modules/jupyterlite/lab/index.html',import.meta.url);url.searchParams.set('codi_owner',id);frame.src=url.href;}
 let programWidget=null,program=null;
 function setKernelBusy(on){
  frame.inert=mobile.inert=on||starting;
  if(on) tell('Starting browser Python…');
  if(!on&&!starting&&valid()&&linkedWidget&&linkedWidget!==programWidget&&host.connectProgram){
   program?.dispose();
   programWidget=linkedWidget;
   const app=frame.contentWindow.jupyterapp,widget=linkedWidget;
   try{
    program=connectNotebookProgram(host,{app,widget,frame,path:()=>linkedPath,current:()=>
     valid()&&!frame.inert&&fileWarning.hidden&&!autoSaveSuspended&&!choosingSave&&
     widget===linkedWidget&&widget.context.path===localPath&&isCurrentNotebook(app,widget)});
   }catch{console.warn('Notebook chat controls unavailable.');}
  }
 }
 async function readNotebookFile(context,path,selectedRevision) {
  // Files uploads directly to the account. Its selection can be ahead of the
  // browser mirror, so refresh once before checking the selected revision.
  if(!selectedRevision || context.storage==='temporary') return context.files.read(path);
  let file;
  try {
   file=await context.files.read(path);
  } catch(error) {
   if(error?.message!=='File not found.') throw error;
  }
  if(!valid() || !context.valid()) throw new DOMException('Notebook closed.','AbortError');
  if(file?.status==='conflict' || file?.sha256===selectedRevision) return file;
  await context.files.sync();
  if(!valid() || !context.valid()) throw new DOMException('Notebook closed.','AbortError');
  return context.files.read(path);
 }

 async function open(target=path.value,{initialLoad=false,approvedRevision=null}={}){if(!manager||busy||!valid())return;busy=true;let candidatePath=null,candidateWidget=null,committed=false,readFailed=false,startingEditor=false;try{if(state.dirty&&(approvedRevision===null||(state.revision||0)!==approvedRevision)&&!await discardChanges('Discard unsaved notebook changes?'))return;const before=state.revision||0;const c=await workspaceMirrorContext(),p=c.path(target);const fmt=notebookFormat(p);if(!fmt&&!/\.py$/i.test(p))throw Error('Choose a .light.py, .percent.py, .py, or .ipynb notebook.');const selectedRevision=initialLoad?w.launchContext?.sha256:null;let f;try{f=await readNotebookFile(c,p,selectedRevision);}catch(error){readFailed=error.message!=='File not found.';throw error;}if(f.status!=='conflict' && selectedRevision && f.sha256!==selectedRevision){readFailed=true;throw Error('This notebook changed after it was selected. Reopen it from Files.');}if(f.status==='conflict'){readFailed=true;throw Error('Resolve the notebook conflict in Files first.');}const raw=new TextDecoder('utf-8',{fatal:true}).decode(f.data),content=JSON.parse(fmt==='ipynb'?raw:await conversion.convert('read',raw,fmt||'py:light'));if(!content||content.nbformat!==4||!Array.isArray(content.cells)||!content.metadata||typeof content.metadata!=='object')throw Error('This is not a supported Jupyter notebook.');const importedMetadataAtRisk=fmt!=='ipynb'&&textLoss(content);if(fmt!=='ipynb'&&!content.metadata.kernelspec)content.metadata.kernelspec={display_name:'Python (Pyodide)',language:'python',name:'python'};if(!valid()||!c.valid())return;candidatePath='codi-'+crypto.randomUUID()+'.ipynb';ownedPaths.add(candidatePath);startingEditor=true;await manager.save(candidatePath,{type:'notebook',format:'json',content});if(!valid()||!c.valid())return;const app=frame.contentWindow.jupyterapp;if(pythonKernelArgs(content,fmt!=='ipynb').kernelPreference){setKernelBusy(true);await waitForPythonSpec(()=>app.serviceManager.kernelspecs.specs,{valid});if(!valid()||!c.valid())return;}candidateWidget=await app.commands.execute('docmanager:open',{path:candidatePath,...pythonKernelArgs(content,fmt!=='ipynb')});if(!valid()||!c.valid())return;await candidateWidget.context.ready;if(pythonKernelArgs(content,fmt!=='ipynb').kernelPreference)await waitForPython(candidateWidget,{valid});if(!valid()||!c.valid())return;if((state.revision||0)!==before&&!await discardChanges('Discard edits made while the notebook was opening?'))return;if(!valid()||!c.valid())return;const oldWidget=linkedWidget,oldPath=localPath;watch(candidateWidget);localPath=candidatePath;version=f.version;linkedPath=p;recoveryTarget=null;retry.hidden=true;path.value=p;state.path=p;state.version=f.version;state.dirty=false;textMetadataAtRisk=importedMetadataAtRisk;lastSource=savedSource=authoredContent(content);saveRetryAttempts=0;autoSaveSuspended=false;w.launchContext=Object.freeze({version:1,storage:c.storage||'mirror',path:p,owner,sha256:f.sha256});committed=true;clearTimeout(debounce);if(oldWidget&&oldWidget!==candidateWidget){oldWidget.dispose();discardWorkingCopy(oldPath);}updateTitle(p);watchFile(c,p);tell('Notebook opened from My files.');}catch(e){if(initialLoad&&startingEditor)throw e;if(initialLoad&&readFailed&&valid()){recoveryTarget=target;retry.hidden=false;}tell('Could not open notebook: '+e.message);}finally{setKernelBusy(false);if(!committed&&candidatePath){candidateWidget?.dispose();discardWorkingCopy(candidatePath);}busy=false;}return committed;}
 // JupyterLite uses localForage's IndexedDB stores. Cleanup runs in the
 // parent after the child frame is gone, and only deletes this window's random
 // working-copy key. Unknown storage layouts are left untouched.
 function discardWorkingCopy(copy){if(manager)manager.delete(copy).then(()=>ownedPaths.delete(copy)).catch(()=>{});}
 function removeWorkingCopy(database,copy){
  if(!/^Codi notebooks [0-9a-f]{64}$/.test(database||'')||!/^codi-[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.ipynb$/.test(copy||''))return;
  let request;try{request=indexedDB.open(database)}catch{return;}request.onupgradeneeded=()=>request.transaction.abort();request.onerror=()=>{};request.onsuccess=()=>{const db=request.result;if(!db.objectStoreNames.contains('files')||!db.objectStoreNames.contains('checkpoints')){db.close();return;}try{const tx=db.transaction(['files','checkpoints'],'readwrite');tx.objectStore('files').delete(copy);tx.objectStore('checkpoints').delete(copy);tx.oncomplete=()=>db.close();tx.onabort=tx.onerror=()=>db.close();}catch{db.close();}};
 }
 function watch(widget){linkedWidget?.context.model.contentChanged.disconnect(onChange);linkedWidget=widget;lastSource=authoredModel(widget.context.model);widget.context.model.contentChanged.connect(onChange);if(mobileApp&&!mobile.hidden)setMobileTools();}
 function scheduleSave(delay=1200){clearTimeout(debounce);debounce=setTimeout(()=>{debounce=null;save(true)},delay);}
 function onChange(){if(!valid())return;const current=authoredModel(linkedWidget.context.model);if(current===lastSource)return;lastSource=current;state.dirty=true;state.revision=(state.revision||0)+1;if(busy)changing=true;clearTimeout(debounce);debounce=null;if(linkedPath&&!autoSaveSuspended)scheduleSave();}
 function notebookSavePath(value) {
  const nameOrPath=value.trim();
  if(!nameOrPath)return nameOrPath;
  const absolute=nameOrPath.startsWith('/')?nameOrPath:'/'+nameOrPath;
  const filename=absolute.split('/').pop();
  return filename&&!filename.includes('.')?absolute+'.ipynb':absolute;
 }
 async function save(automatic=false){if(!valid()||(automatic&&autoSaveSuspended))return;if(!manager||busy){if(automatic)scheduleSave(1000);return;}const target=automatic?linkedPath:notebookSavePath(path.value);busy=true;changing=false;const guard=pendingSave();let saved=false,retryDelay=0;try{const app=frame.contentWindow.jupyterapp;const widget=linkedWidget||app.shell.currentWidget;if(widget?.context?.path!==localPath||(!automatic&&!isCurrentNotebook(app,widget)))throw Error('Select the linked notebook before saving, or open another desktop notebook window.');const content=widget.context.model.toJSON(),c=await workspaceMirrorContext(),p=c.path(target);const fmt=notebookFormat(p)||(p===linkedPath&&/\.py$/i.test(p)?'py:light':null);if(!fmt)throw Error('Use .ipynb for a notebook, .light.py or .percent.py for Python text, or enter a name without an extension.');if(automatic&&fmt!=='ipynb'&&authoredContent(content)===savedSource){state.dirty=false;guard.committed();saved=true;return;}let expected=p===linkedPath?version:null;if(p!==linkedPath){let existing;try{existing=await c.files.stat(p);}catch(e){if(e.message!=='File not found.')throw e;}if(existing){if(existing.status==='conflict')throw Error('Resolve the existing notebook conflict in Files first.');if(automatic)throw Error('Automatic save cannot replace a different notebook.');if(!await host.ui.confirm('Replace '+p+'?',{title:'Replace notebook',confirmLabel:'Replace',cancelLabel:'Keep existing notebook',danger:true,signal:host.signal})){tell('Notebook save cancelled.');return;}expected=existing.version;}}if(!valid()||!c.valid())return;if(widget!==linkedWidget||widget.context.path!==localPath||(!automatic&&!isCurrentNotebook(app,widget)))throw Error('The active notebook changed while saving. Select the linked notebook and try again.');let payload;if(fmt==='ipynb')payload=JSON.stringify(content);else{if((content.cells||[]).some(cell=>cell.cell_type==='raw'||cell.attachments&&Object.keys(cell.attachments).length))throw Error('Raw cells or embedded attachments need .ipynb; save as .ipynb to preserve them.');if(automatic&&p===linkedPath&&textMetadataAtRisk)throw Error('This text notebook contains metadata that would be removed. Use Save to My files as to save a text copy under a new name, or save as .ipynb to preserve the metadata.');if(!automatic&&((p===linkedPath&&textMetadataAtRisk)||(p!==linkedPath&&textLoss(content)))&&!await host.ui.confirm('Python text notebooks do not save outputs or notebook and cell metadata. Save as .ipynb to keep them. Continue with a text copy?',{title:'Save as Python text',confirmLabel:'Save text copy',cancelLabel:'Cancel',signal:host.signal}))return;payload=await conversion.convert('write',JSON.stringify(content),fmt);const roundtrip=JSON.parse(await conversion.convert('read',payload,fmt));if(authoredContent(roundtrip)!==authoredContent(content))throw Error('This notebook cannot be represented safely in that text format. Save as .ipynb instead.');}if(!valid()||!c.valid())return;const r=await c.files.write(p,payload,expected);if(!valid()||!c.valid())return;version=r.version;linkedPath=p;recoveryTarget=null;retry.hidden=true;state.path=p;state.version=r.version;w.launchContext=Object.freeze({version:1,storage:c.storage||'mirror',path:p,owner,sha256:r.sha256});updateTitle(p);savedSource=authoredContent(content);textMetadataAtRisk=false;state.dirty=changing;guard.committed();changing=false;saved=true;saveRetryAttempts=0;autoSaveSuspended=false;watchFile(c,p);tell(r.status==='conflict'?'Saved locally, but this notebook has conflicting copies. Resolve them in Files.':state.dirty?'Saved earlier edits; newer changes are unsaved.':c.storage==='temporary'?'Saved to Files in this guest session.':'Saved to Files on this device; syncing with server…');}catch(e){if(automatic){clearTimeout(debounce);debounce=null;}if(automatic&&linkedPath&&valid()&&['AbortError','NetworkError','TimeoutError'].includes(e?.name)&&saveRetryAttempts<3){retryDelay=1000*2**saveRetryAttempts++;tell('Could not save notebook: '+e.message+'. Retrying automatically in '+retryDelay/1000+' seconds.');}else{if(automatic)autoSaveSuspended=true;tell('Could not save notebook: '+e.message+'. Use Save to My files to try again.');}}finally{guard.finish();busy=false;if(saved&&!state.dirty){clearTimeout(debounce);debounce=null;}if(retryDelay&&state.dirty&&linkedPath&&valid())scheduleSave(retryDelay);else if(saved&&state.dirty&&linkedPath&&valid())scheduleSave();}}
 async function initializeNotebook() {
  startupTimer=setTimeout(()=>onStartupFailure(Error('Startup took too long.')),150000);
  try {
   await start();
   if(!valid()) return;
   const app=await waitForNotebookApp(()=>frame.contentWindow?.jupyterapp,{valid});
   if(!valid()) return;
   await app.started;
   if(!valid()) return;
   await app.serviceManager.ready;
   if(!valid()) return;
   manager=app.serviceManager.contents;
   installMobileLayout(app);
   if(installMenu(app)) {
    bar.hidden=true;
    bar.style.display='none';
   }

   let launchError='';
   if(w.launchContext) {
    if(await open(path.value,{initialLoad:true})) return;
    if(!valid()) return;
    launchError=status.textContent;
    if(!recoveryTarget) w.launchContext=null;
    path.value=recoveryTarget==='/Notebook.ipynb'?'/Notebook-recovery.ipynb':'/Notebook.ipynb';
   }

   setKernelBusy(true);
   await waitForPythonSpec(()=>app.serviceManager.kernelspecs.specs,{valid});
   if(!valid()) return;
   await manager.save(localPath,{type:'notebook',format:'json',content:{
    cells:[{cell_type:'code',execution_count:null,metadata:{},outputs:[],
     source:'# Example: calculate the mean of repeated measurements\nmeasurements = [12.1, 11.9, 12.3, 12.1]\nmean = sum(measurements) / len(measurements)\nprint(f"Mean: {mean:.2f}")'}],
    metadata:{kernelspec:{display_name:'Python (Pyodide)',language:'python',name:'python'}},nbformat:4,nbformat_minor:5
   }});
   if(!valid()) return;
   const widget=await app.commands.execute('docmanager:open',{path:localPath,kernelPreference:{name:'python',autoStartDefault:true}});
   if(!valid()) return;
   await widget.context.ready;
   await waitForPython(widget,{valid});
   if(!valid()) return;
   watch(widget);
   retry.disabled=false;
   tell(launchError?launchError+' A new example is ready; save it to My files.':
    'Browser Python notebook ready. Run the example, or edit it. Use File → Save to My files to save.');
  } catch(error) {
   onStartupFailure(error);
  } finally {
   clearTimeout(startupTimer);
   if(valid()) {
    starting=false;
    bar.inert=false;
    setKernelBusy(false);
   }
  }
 }

 async function chooseOpen(){if(busy||!valid())return;const before=state.revision||0;let selected=null;busy=true;try{selected=await host.storage.pickFile({extensions:['.ipynb','.light.py','.percent.py','.py'],signal:host.signal});}catch(e){tell('Could not choose notebook: '+e.message);}finally{busy=false;}if(!selected||!valid())return;let approvedRevision=null;if((state.revision||0)!==before){if(!await discardChanges('Discard edits made while choosing a file?'))return;approvedRevision=state.revision||0;}await open(selected,{approvedRevision});}
 async function chooseFolder(){if(busy||!valid())return;try{const folder=await host.storage.pickFolder({signal:host.signal});if(folder===null||!valid())return;const c=await workspaceMirrorContext();if(!valid()||!c.valid())return;const name=path.value.trim().split('/').filter(Boolean).pop()||'Notebook.ipynb';path.value=c.path((folder==='/'?'':folder)+'/'+c.name(name));}catch(e){tell('Could not choose folder: '+e.message);}}
 // JupyterLite's contents drive is separate from My files. These commands
 // exchange explicit copies without granting the guest or kernel account access.
 let dataTransfer=false,lastWorkingFile='';
 const dataCopies=make('details','notebook-data-copies'),dataCopiesTitle=document.createElement('summary');dataCopiesTitle.textContent='Imported data copies';dataCopies.hidden=true;dataCopies.append(dataCopiesTitle,make('p','','These are browser-local working copies. Saving the notebook does not sync them; remove unneeded copies in Jupyter or clear browser data.'));
 async function importData(){if(dataTransfer||busy||!manager||!valid())return;dataTransfer=true;try{const selected=await host.storage.pickFile({signal:host.signal});if(!selected||!valid())return;const c=await workspaceMirrorContext(),p=c.path(selected),file=await c.files.read(p);if(!valid()||!c.valid())return;if(file.status==='conflict')throw Error('Resolve the file conflict in Files first.');if(file.data.byteLength>128*1024*1024)throw Error('Files are limited to 128 MiB.');const name=c.name(p.split('/').pop()),chosen=await host.ui.prompt('Choose a working filename for Python (use the same name when importing on another device):',{title:'Import data',value:name,confirmLabel:'Import',signal:host.signal});if(chosen===null||!valid()||!c.valid())return;const working=c.name(chosen);if(!navigator.locks)throw Error('This browser cannot safely coordinate simultaneous data imports.');const checkSource=async()=>{let current;try{current=await c.files.stat(p);}catch{throw Error('The source file changed or is unavailable. Choose it again.');}if(!valid()||!c.valid())throw Error('The file session changed. Choose the source again.');if(current.status==='conflict'||current.version!==file.version)throw Error('The source file changed or has a conflict. Choose it again.');};await navigator.locks.request('codi-notebook-import:'+owner+':'+working,{mode:'exclusive',signal:host.signal},async()=>{if(!valid()||!c.valid())return;await checkSource();try{await manager.get(working,{content:false});throw Error('A temporary working file with that name already exists. Choose a different name or remove it in Jupyter first.');}catch(e){if(e?.response?.status!==404&&e?.status!==404)throw e;}if(!valid()||!c.valid())return;let binary='';for(let i=0;i<file.data.length;i+=32768)binary+=String.fromCharCode(...file.data.subarray(i,i+32768));const content=btoa(binary);await checkSource();if(!valid()||!c.valid())return;await manager.save(working,{type:'file',format:'base64',content});});if(!valid()||!c.valid())return;lastWorkingFile=working;const line=make('p','','Python file: '),code=document.createElement('code');code.textContent=working;line.append(code);dataCopies.append(line);dataCopies.hidden=false;dataCopies.open=true;tell('Data copied to the temporary Python workspace. Changes do not sync until saved to My files.');}catch(e){tell('Could not import data: '+e.message);}finally{dataTransfer=false;}}
 async function exportData(){if(dataTransfer||busy||!manager||!valid())return;dataTransfer=true;try{const working=await host.ui.prompt('Path of the file created by Python in the temporary notebook workspace (for example, results/plot.svg):',{title:'Save working file to My files',value:lastWorkingFile,confirmLabel:'Next',signal:host.signal});if(working===null||!valid())return;if(!working||working.length>4096||/[\\:\x00-\x1f]/.test(working)||working.split('/').some(part=>!part||part==='.'||part==='..'||part.length>255))throw Error('Use a relative working path, such as results/plot.svg, without . or .. folders.');const file=await manager.get(working,{type:'file',format:'base64',content:true});if(file.type!=='file'||typeof file.content!=='string')throw Error('Choose a working file.');const c=await workspaceMirrorContext();if(!valid()||!c.valid())return;const suggested='/'+c.name(working.split('/').pop().replace(/^codi-data-[0-9a-f-]{36}-/,'')),target=await host.ui.prompt('Save this snapshot in My files:',{title:'Save working file',value:suggested,confirmLabel:'Save',signal:host.signal});if(target===null||!valid()||!c.valid())return;const p=c.path(target);let expected=null;try{const old=await c.files.stat(p);if(old.status==='conflict')throw Error('Resolve the existing file conflict in Files first.');if(!await host.ui.confirm('Replace '+p+'?',{title:'Replace file',confirmLabel:'Replace',cancelLabel:'Keep existing',danger:true,signal:host.signal}))return;expected=old.version;}catch(e){if(e.message!=='File not found.')throw e;}if(!valid()||!c.valid())return;const raw=atob(file.content);if(raw.length>128*1024*1024)throw Error('Files are limited to 128 MiB.');const bytes=new Uint8Array(raw.length);for(let i=0;i<raw.length;i++)bytes[i]=raw.charCodeAt(i);const saved=await c.files.write(p,bytes,expected);if(!valid()||!c.valid())return;await confirmExport(c,p,saved);}catch(e){tell('Could not save working file: '+e.message);}finally{dataTransfer=false;}}
 async function confirmExport(context,target,saved) {
  const conflict='Saved a conflicting copy on this device. Resolve the conflict in Files.';
  if(saved.status==='conflict'){tell(conflict);return;}
  if(context.storage==='temporary'){tell('Saved snapshot to '+target+' in guest Files.');return;}
  tell('Saved snapshot to '+target+' on this device. Syncing with the server…');
  try {
   await context.files.sync();
   if(!valid()||!context.valid())return;
   const current=await context.files.stat(target);
   if(current.status==='conflict')tell(conflict);
   else if(current.status==='synced'&&current.sha256===saved.sha256)tell('Saved snapshot to '+target+' in My files and synced to the server.');
   else tell('Saved snapshot to '+target+' on this device. Check sync status in Files.');
  } catch {
   if(valid()&&context.valid())tell('Saved snapshot to '+target+' on this device. Server sync has not been confirmed.');
  }
 }
 async function saveAs(){if(busy||choosingSave||!valid())return;const app=frame.contentWindow?.jupyterapp,widget=linkedWidget,copy=localPath;if(!isCurrentNotebook(app,widget)){tell('Select the linked notebook before saving, or open another desktop notebook window.');return;}choosingSave=true;let target;try{target=await host.ui.prompt('Choose a name or path in My files. New notebooks use .ipynb by default.',{title:'Save notebook as',value:path.value,confirmLabel:'Save',signal:host.signal});}catch(e){tell('Could not choose a path: '+e.message);return;}finally{choosingSave=false;}if(target===null||!valid())return;if(widget!==linkedWidget||copy!==localPath||!isCurrentNotebook(app,widget)){tell('The active notebook changed while choosing a path. Select the linked notebook and try again.');return;}if(busy){tell('The notebook is still saving. Try again.');return;}path.value=target;await save(false);}
 function saveLinked(){if(!linkedPath)return saveAs();path.value=linkedPath;return save(false);}
 function installMenu(app){if(menuApp===app)return true;removeMenu();menuApp=null;try{const menubar=app.shell?._menuHandler?._items?.map(item=>item.widget||item).find(widget=>widget.id==='jp-MainMenu'),menu=menubar?.menus?.find(item=>item.id==='jp-mainmenu-file'||item===menubar._fileMenu);if(!menu||typeof menu.addItem!=='function'||typeof menu.removeItem!=='function')return false;const key='codi-notebook-'+crypto.randomUUID(),items=[],commands=[];try{for(const [suffix,label,execute] of [['open','Open from My files…',chooseOpen],['save','Save to My files',saveLinked],['save-as','Save to My files as…',saveAs],['import-data','Import data from My files…',importData],['export-data','Save working file to My files…',exportData],['terminal','Open Linux Terminal',()=>host.desktop.launch('terminal')]]){const id=key+':'+suffix;commands.push(app.commands.addCommand(id,{label,execute}));items.push(menu.addItem({command:id,rank:-1000+items.length}));}const doc=frame.contentDocument,style=doc.createElement('style');style.textContent='@media (pointer:coarse){#jp-mainmenu-file .lm-Menu-item{min-height:44px}}';doc.head.append(style);let touch=null;const down=event=>{if(event.pointerType!=='touch')return;const entry=event.target.closest?.('#jp-mainmenu-file [data-command]'),id=entry?.dataset.command;if(!id?.startsWith(key+':'))return;touch={id,x:event.clientX,y:event.clientY,pointerId:event.pointerId};event.preventDefault();},up=event=>{const t=touch;touch=null;if(!t||event.pointerId!==t.pointerId||Math.hypot(event.clientX-t.x,event.clientY-t.y)>10)return;const entry=event.target.closest?.('#jp-mainmenu-file [data-command]');if(entry?.dataset.command!==t.id)return;event.preventDefault();event.stopPropagation();menu.close();app.commands.execute(t.id);},cancel=()=>{touch=null;};doc.addEventListener('pointerdown',down,true);doc.addEventListener('pointerup',up,true);doc.addEventListener('pointercancel',cancel,true);menuApp=app;removeMenu=()=>{doc.removeEventListener('pointerdown',down,true);doc.removeEventListener('pointerup',up,true);doc.removeEventListener('pointercancel',cancel,true);for(const item of items)menu.removeItem(item);for(const command of commands)command.dispose();style.remove();menuApp=null;};return true;}catch(e){for(const item of items)menu.removeItem(item);for(const command of commands)command.dispose();throw e;}}catch(e){console.warn('Notebook menu integration unavailable',e);return false;}}
 bar.append(path,textButton('Open path',()=>open()),textButton('Open from My files',chooseOpen),textButton('Choose save folder',chooseFolder),textButton('Save to Files',()=>save(false)),textButton('Import data from My files',importData),textButton('Save working file to My files',exportData),textButton('Linux Terminal',()=>host.desktop.launch('terminal')));body.replaceChildren(bar,mobile,guide,dataCopies,fileWarning,retry,frame,status);void initializeNotebook();return{valid,dispose(){if(disposed)return;disposed=true;program?.dispose();conversion.close();fileWatchSerial++;unwatchFile();clearTimeout(startupTimer);clearTimeout(debounce);linkedWidget?.context.model.contentChanged.disconnect(onChange);removeMobile();removeMenu();const db=storageName,copies=[...ownedPaths];ownedPaths.clear();frame.remove();setTimeout(()=>{for(const copy of copies)removeWorkingCopy(db,copy);},50);}};
}
