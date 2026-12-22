import {notebookCells} from './cell-mcp.mjs';

// This adapter is private to a signed-in Desktop grant. It never opens a file,
// changes the selection, runs a range or starts a kernel.
const LIMIT=6000;
const empty={type:'object',properties:{},required:[],additionalProperties:false};
const commands=[
  {id:'notebook-read',description:'Read the selected editable Python code cell.',parameters:empty},
  {id:'notebook-write',description:'Replace the selected Python cell and clear its old results. Normal notebook autosave applies. This does not run it.',
    parameters:{...empty,properties:{source:{type:'string',minLength:1,maxLength:LIMIT}},required:['source']}},
  {id:'notebook-run',description:'Run the selected Python cell once in its browser kernel without advancing. A running result does not mean completion.',parameters:empty},
  {id:'notebook-output',description:'Read plain text results from the selected Python cell. Rich output is omitted.',parameters:empty},
  {id:'notebook-cells',description:'Inspect and edit notebook cells by stable ID and revision.',parameters:{
    type:'object',properties:{action:{type:'string',enum:['list','read','write','insert','remove','run','output']},
      id:{type:'string',maxLength:64},revision:{type:'string',maxLength:64},
      source:{type:'string',maxLength:LIMIT},position:{type:'integer',minimum:1},
      type:{type:'string',enum:['code','markdown']}},required:['action'],additionalProperties:false}}
];
function bounded(parts,field) {
  let value='',count=0;
  for(const part of parts) {
    if(typeof part!=='string')continue;
    for(const char of part) {
      if(count===LIMIT)return {[field]:value,truncated:true};
      value+=/[\ud800-\udfff]/u.test(char)?'\ufffd':char;count++;
    }
  }
  return {[field]:value,truncated:false};
}
function* plainText(outputs) {
  for(let i=0;i<outputs.length;i++){
    const output=outputs.get(i);
    if(output.type==='stream')yield output.streamText?.text;
    else if(output.type==='error'){
      const error=output.toJSON();
      yield error.ename;yield ': ';yield error.evalue;
    }else if(output.type==='display_data'||output.type==='execute_result'){
      const text=output.data?.['text/plain'];
      if(Array.isArray(text))yield* text;
      else yield text;
    }
  }
}
function validate(id,args) {
  if(!commands.some(c=>c.id===id)||!args||typeof args!=='object'||Array.isArray(args)||
    ![Object.prototype,null].includes(Object.getPrototypeOf(args)))throw Error('Invalid notebook operation.');
  const keys=Reflect.ownKeys(args);
  if(id==='notebook-cells'){
    const allowed={list:['action'],read:['action','id','revision'],write:['action','id','revision','source'],
      insert:['action','revision','position','type','source'],remove:['action','id','revision'],
      run:['action','id','revision'],output:['action','id','revision']};
    const required=allowed[args.action];
    if(!required||keys.length!==required.length||required.some(key=>!keys.includes(key)))throw Error('Invalid notebook operation.');
    if(('id'in args&&(typeof args.id!=='string'||!/^[A-Za-z0-9_-]{1,64}$/.test(args.id)))||
      ('revision'in args&&(typeof args.revision!=='string'||!/^[0-9a-f-]{36}$/.test(args.revision)))||
      ('source'in args&&(typeof args.source!=='string'||args.source.length>LIMIT))||
      ('position'in args&&(!Number.isSafeInteger(args.position)||args.position<1))||
      ('type'in args&&!['code','markdown'].includes(args.type)))throw Error('Invalid notebook operation.');
    return args;
  }
  if(id!=='notebook-write'){
    if(keys.length)throw Error('This operation takes no arguments.');
    return;
  }
  const source=Object.getOwnPropertyDescriptor(args,'source')?.value;
  if(keys.length!==1||typeof source!=='string'||!source||source.length>2*LIMIT||
      /[\ud800-\udfff]/u.test(source)||[...source].length>LIMIT)throw Error('Use 1 to 6000 characters of Python source.');
  return source;
}
function stale() {throw new DOMException('The selected notebook cell changed. Select it again.','AbortError');}

// Jupyter installs the output future synchronously. Limit rich messages from
// this execution to their plain fallback before they reach the output area.
function plainResult(msg) {
  if(!['execute_result','display_data','update_display_data'].includes(msg.header.msg_type))return true;
  const text=msg.content.data?.['text/plain'];
  if(typeof text!=='string')return false;
  msg.content.data={'text/plain':text};
  msg.content.metadata={};
  return true;
}
async function run(cell,context) {
  const result=cell.constructor.execute(cell,context);
  cell.outputArea.future?.registerMessageHook(plainResult);
  let timer;
  try {
    return await Promise.race([
      result.then(reply=>reply?.content?.status==='ok'?'completed':'error',()=>'error'),
      new Promise(resolve=>{timer=setTimeout(()=>resolve('running'),4000);})
    ]);
  } finally {clearTimeout(timer);}
}

export function connectNotebookProgram(host,{app,widget,frame,current,path}) {
  const life=new AbortController(), {signal}=life;
  const listeners=new Set(),disconnect=[],outdated=new WeakSet();
  const notebook=widget.content,context=widget.sessionContext;
  const cells=notebookCells(notebook,context);
  let serial=0,identity=null,linked=null,observed=null,writing=false,composing=false,release;
  function invalidate(){
    serial++;
    for(const callback of listeners)callback();
  }
  function switchNotebook(){identity=null;invalidate();}
  function linkedPathChanged(){
    if(identity&&linked!==path())switchNotebook();
  }
  function changed(sender,event){
    if(event.executionStateChange?.newValue==='running')outdated.delete(sender);
    if(event.sourceChange){
      outdated.add(sender);
      if(!writing)invalidate();
    }
  }
  function select(){
    observed?.changed.disconnect(changed);
    observed=notebook.activeCell?.model.sharedModel;
    observed?.changed.connect(changed);
    if(!writing)invalidate();
  }
  function selectionChanged(){if(!writing)invalidate();}
  function listen(source,fn){
    source.connect(fn);
    disconnect.push(()=>source.disconnect(fn));
  }
  function dispose(){
    if(signal.aborted)return;
    life.abort();
    observed?.changed.disconnect(changed);
    cells.dispose();
    for(const stop of disconnect)stop();
    listeners.clear();
    release?.();
    host.signal.removeEventListener('abort',dispose);
  }
  function resource(){
    if(signal.aborted||!current()||frame.contentWindow?.jupyterapp!==app||widget.isDisposed||
      !widget.isVisible||!notebook.isVisible||widget.context.model.readOnly){
      if(identity){identity=null;serial++;}
      return null;
    }
    const value=path();
    linkedPathChanged();
    if(!identity){
      linked=value;
      const title=value?.split('/').pop();
      identity=Object.freeze({path:title&&title.length<=255&&!/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069\\]/.test(title)?title:null});
    }
    return identity;
  }
  function selected(){
    if(!resource()||composing)return null;
    const cell=notebook.activeCell,kernel=context.session?.kernel;
    if(!cell||cell.isDisposed||!cell.isVisible||cell.inputHidden||cell.readOnly||cell.model.type!=='code'||
        cell.model.getMetadata('editable')===false||notebook.widgets[notebook.activeCellIndex]!==cell||
        notebook.selectedCells.length!==1||notebook.selectedCells[0]!==cell||
        cell.model.sharedModel!==observed||kernel?.name!=='python'||kernel.connectionStatus!=='connected'||
        !['idle','busy'].includes(kernel.status)||notebook.model.defaultKernelLanguage!=='python')return null;
    return cell;
  }
  const nonce=crypto.randomUUID();
  function stamp(){return selected()?nonce+':'+serial:null;}
  function target(expected){
    const cell=selected();
    if(!cell||expected!==nonce+':'+serial)stale();
    return cell;
  }
  function review(id,args,expected){
    validate(id,args);
    target(expected);
    if(id==='notebook-cells'){
      const mutation=['write','insert','remove','run'].includes(args.action);
      return {mutation,details:(mutation?'Change or run':'Read')+' notebook cells by ID.',rows:[]};
    }
    const index=notebook.activeCellIndex+1;
    const details={
      'notebook-read':'Share the source of Python cell '+index+' with this chat.',
      'notebook-write':'Replace Python cell '+index+' and clear its output. Linked files may autosave.',
      'notebook-run':'Run Python cell '+index+' in this notebook. Stopping chat cannot undo a run.',
      'notebook-output':'Share plain text output from Python cell '+index+' with this chat.'
    };
    return {mutation:id==='notebook-write'||id==='notebook-run',details:details[id],rows:[]};
  }
  async function execute(id,args,expected,check){
    const source=validate(id,args);
    target(expected);
    await check.refresh();
    check();
    if(id==='notebook-cells'){
      target(expected);
      // Synchronous edits can emit the same Jupyter signals as human input.
      // Advance the offer without reporting our own edit as a takeover. Do not
      // suppress input during an asynchronous execution or the user's edits.
      if(['write','insert','remove'].includes(args.action)){
        serial++;writing=true;
        try{return cells[args.action](args);}
        finally{writing=false;}
      }
      if(args.action==='run')serial++;
      return await cells[args.action](args);
    }
    const cell=target(expected),index=notebook.activeCellIndex+1;
    const model=cell.model, shared=model.sharedModel;
    if(id==='notebook-read')return {cell:index,...bounded([shared.getSource()],'source')};
    if(context.session.kernel.status!=='idle'||model.executionState!=='idle')throw Error('Wait for the Python cell to finish.');
    if(id==='notebook-output'){
      if(model.isDirty||outdated.has(shared))throw Error('Run this cell again before reading its output.');
      return {cell:index,...bounded(plainText(model.outputs),'text')};
    }
    if(id==='notebook-write'){
      const history=shared.undoManager;
      history.stopCapturing();
      serial++;writing=true;
      try {
        shared.setSource(source);
        model.clearExecution();
        outdated.add(shared);
      }finally{writing=false;history.stopCapturing();}
      if(shared.getSource()!==source)throw Error('The notebook could not confirm the edit.');
      return {cell:index,status:'changed'};
    }
    if(!shared.getSource().trim())throw Error('Select a nonempty Python cell.');
    // Consume this snapshot even when execution takes longer than our reply.
    // Never resubmit a pending request or redirect it to the next cell.
    const running=nonce+':'+(++serial);
    const status=await run(cell,context);
    if(target(running)!==cell)stale();
    return {cell:index,status};
  }
  function onInput(callback,abortSignal){
    const remove=()=>listeners.delete(callback);
    if(!signal.aborted&&!abortSignal?.aborted){
      listeners.add(callback);
      abortSignal?.addEventListener('abort',remove,{once:true});
    }
    return remove;
  }
  try {
    listen(app.shell.currentChanged,switchNotebook);
    listen(widget.context.pathChanged,switchNotebook);
    listen(context.kernelChanged,switchNotebook);
    listen(notebook.activeCellChanged,select);
    listen(notebook.selectionChanged,selectionChanged);
    listen(notebook.model.cells.changed,select);
    listen(widget.disposed,dispose);
    select();
    const input=event=>{
      if(event.type==='compositionstart')composing=true;
      if(event.type==='compositionend')composing=false;
      invalidate();
    };
    for(const node of [frame.contentDocument,frame.parentElement]){
      for(const name of ['pointerdown','keydown','beforeinput','paste','cut','drop','compositionstart','compositionend'])
        node.addEventListener(name,input,{capture:true,signal});
    }
    host.signal.addEventListener('abort',dispose,{once:true});
    release=host.connectProgram(Object.freeze({commands,resource,stamp,onInput,review,execute}),signal);
    return {dispose,linkedPathChanged};
  }catch(error){dispose();throw error;}
}
