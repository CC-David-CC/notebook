import test from 'node:test';
import assert from 'node:assert/strict';
import {connectNotebookProgram} from '../../program.mjs';

function signal(){
  const handlers=new Set();
  return {connect:fn=>handlers.add(fn),disconnect:fn=>handlers.delete(fn),
    emit(sender,event){for(const fn of handlers)fn(sender,event);}};
}
function fixture(t) {
  const hostLife=new AbortController(),inputLife=new AbortController();
  const shell={currentChanged:signal()},app={shell};
  const frame={contentWindow:{jupyterapp:app},contentDocument:new EventTarget(),parentElement:new EventTarget()};
  const kernel={name:'python',status:'idle',connectionStatus:'connected'};
  const context={kernelChanged:signal(),session:{kernel}};
  const notebook={isVisible:true,activeCellChanged:signal(),selectionChanged:signal(),widgets:[],
    model:{defaultKernelLanguage:'python',cells:{changed:signal()}}};
  const widget={sessionContext:context,content:notebook,disposed:signal(),context:{pathChanged:signal(),model:{}},isVisible:true};
  const seen={reads:0,runs:0,writes:0,stops:0,inputs:0,released:0,checks:[],clears:0};
  let nextId=0;
  class CodeCell {
    constructor(){
      this.isVisible=true;
      this.outputArea={future:{registerMessageHook(fn){seen.hook=fn;}}};
      const outputs=[];
      outputs.get=i=>outputs[i];
      const shared={changed:signal(),undoManager:{stopCapturing(){seen.stops++;}},source:'print(2)',
        getSource(){seen.reads++;return this.source;},
        setSource(text){seen.writes++;this.source=text;this.changed.emit(this,{sourceChange:[{}]});}};
      this.model={id:'cell'+(++nextId),sharedModel:shared,outputs,type:'code',executionState:'idle',getMetadata:()=>undefined,
        clearExecution(){seen.clears++;outputs.length=0;}};
    }
    static execute(cell,session){
      assert.equal(session,context);
      seen.runs++;
      const shared=cell.model.sharedModel;
      shared.changed.emit(shared,{executionStateChange:{newValue:'running'}});
      return seen.reply??Promise.resolve({content:{status:'ok'}});
    }
  }
  notebook.widgets.push(new CodeCell(),new CodeCell());
  notebook.model.sharedModel={insertCell(index,row){
    const cell=new CodeCell();cell.model.id=row.id;cell.model.type=row.cell_type;
    cell.model.sharedModel.source=row.source;notebook.widgets.splice(index,0,cell);
    notebook.model.cells.changed.emit();notebook.selectionChanged.emit();
  }};
  function select(i) {
    notebook.activeCellIndex=i;
    notebook.activeCell=notebook.widgets[i];
    notebook.selectedCells=[notebook.activeCell];
    notebook.activeCellChanged.emit();
  }
  select(0);
  const host={signal:hostLife.signal,connectProgram(adapter,abort){
    seen.adapter=adapter;seen.signal=abort;
    adapter.onInput(()=>seen.inputs++,inputLife.signal);
    return ()=>seen.released++;
  }};
  seen.path='Docs/One.ipynb';
  const registration=connectNotebookProgram(host,{app,widget,frame,current:()=>!seen.blocked,path:()=>seen.path});
  t.after(registration.dispose);
  const a=seen.adapter;
  const check=Object.assign(()=>{seen.checks.push('check');if(seen.revoked)throw new DOMException('Stopped','AbortError');},
    {refresh:async()=>{seen.checks.push('refresh');await seen.refresh?.();}});
  const execute=(id,args={},stamp=a.stamp())=>a.execute('notebook-'+id,args,stamp,check);
  const cell=notebook.activeCell;
  return {seen,a,check,execute,select,registration,shell,frame,kernel,notebook,widget,inputLife,hostLife,cell,model:cell.model,shared:cell.model.sharedModel};
}

test('exact review does not access code, and rejects malformed source or extra fields',async t=>{
  const {a,execute,seen}=fixture(t);
  assert(Object.isFrozen(a));
  assert.deepEqual(a.commands.map(c=>c.id),['notebook-read','notebook-write','notebook-run','notebook-output','notebook-cells']);
  for(const {id,parameters} of a.commands){
    const args=id==='notebook-write'?{source:'secret'}:id==='notebook-cells'?{action:'list'}:{};
    const review=a.review(id,args,a.stamp());
    assert.equal(review.mutation,['notebook-write','notebook-run'].includes(id));
    assert.deepEqual(review.rows,[]);
    assert(!review.details.includes('secret'));
    assert.equal(parameters.additionalProperties,false);
    assert.throws(()=>a.review(id,{...args,index:2},a.stamp()));
  }
  for(const arg of ['','a'.repeat(6001),'\udfff',7,null])await assert.rejects(execute('write',{source:arg}));
  for(const bad of [null,[],{index:1},Object.create({source:'wrong'})])await assert.rejects(execute('run',bad));
  await assert.rejects(execute('run-all'));
  assert.equal(seen.reads+seen.runs+seen.writes,0);
});

test('only a single visible editable Python cell in the live widget is eligible',t=>{
  const {a,kernel,notebook,widget,model,cell,seen,frame}=fixture(t);
  for(const [object,key,value] of [[kernel,'name','javascript'],[kernel,'connectionStatus','disconnected'],
    [widget,'isVisible',false],[cell,'isVisible',false],[cell,'inputHidden',true],[widget.context.model,'readOnly',true],
    [model,'type','markdown'],[model,'getMetadata',()=>false],[cell,'readOnly',true],[notebook,'selectedCells',notebook.widgets],
    [seen,'blocked',true],[frame.contentWindow,'jupyterapp',{}]]){
    const prior=object[key];
    assert(a.stamp());object[key]=value;assert.equal(a.stamp(),null,key);object[key]=prior;
  }
});

test('resource identity follows notebook changes and ABA switches, never a working path',t=>{
  const {a,select,shell,seen,registration}=fixture(t);
  const before=a.resource(),stamp=a.stamp();
  assert.deepEqual(before,{path:'One.ipynb'});
  select(1);select(0);
  assert.equal(a.resource(),before);assert.notEqual(a.stamp(),stamp);
  shell.currentChanged.emit();shell.currentChanged.emit();
  assert.notEqual(a.resource(),before);
  const openStamp=a.stamp();
  seen.blocked=true;assert.equal(a.stamp(),null);
  seen.blocked=false;assert.notEqual(a.stamp(),openStamp);
  const second=a.resource();
  seen.path='Other/One.ipynb';registration.linkedPathChanged();
  assert.notEqual(a.resource(),second);
  seen.path='Docs/bad\nname.ipynb';assert.deepEqual(a.resource(),{path:null});
});

test('Stop, input, selection, edit and tab changes during permission refresh block dispatch',async t=>{
  const {execute,seen,select,shell,frame,shared,model}=fixture(t);
  for(const fn of [
    ()=>{seen.revoked=true;},
    ()=>frame.contentDocument.dispatchEvent(new Event('beforeinput')),
    ()=>{select(1);select(0);},
    ()=>shared.changed.emit(shared,{sourceChange:[{}]}),
    ()=>shell.currentChanged.emit(),
    ()=>{model.type='markdown';}
  ]){
    seen.revoked=false;model.type='code';seen.refresh=fn;
    for(const op of ['run','read','output','write']){
      model.type='code';
      await assert.rejects(execute(op,op==='write'?{source:'pass'}:{}),{name:'AbortError'});
      assert.deepEqual(seen.checks.splice(0),['refresh','check']);
    }
  }
  assert.equal(seen.reads+seen.writes+seen.runs,0);
});

test('bounded source is one undo group and clears stale output without scheduling a run',async t=>{
  const {a,seen,shared,model,execute}=fixture(t);
  const full='🎵'.repeat(6000);
  shared.source=full+'a';
  assert.deepEqual(await execute('read'),{cell:1,source:full,truncated:true});
  model.outputs.push({type:'stream',streamText:{text:'old'}});
  const prior=a.stamp();
  assert.deepEqual(await execute('write',{source:full}),{cell:1,status:'changed'});
  assert.equal(seen.stops,2);assert.equal(seen.writes,1);assert.equal(seen.inputs,0);
  assert.equal(model.outputs.length,0);assert.equal(seen.runs,0);
  await assert.rejects(execute('run',{},prior),{name:'AbortError'});
  await assert.rejects(execute('output'),/Run this cell again/);
  assert.equal((await execute('read')).truncated,false);
});

test('cell writes and insertions advance the offer without cancelling themselves',async t=>{
  const {a,seen,execute,shared}=fixture(t);
  const initial=await execute('cells',{action:'list'}),id=initial.cells[0].id;
  const prior=a.stamp();
  const written=await execute('cells',{action:'write',id,revision:initial.revision,source:'x=1'});
  assert.equal(seen.inputs,0);assert.notEqual(a.stamp(),prior);
  const inserted=await execute('cells',{action:'insert',revision:written.revision,position:2,type:'code',source:'print(x)'});
  assert.equal(inserted.status,'inserted');assert.equal(seen.inputs,0);
  shared.setSource('human');assert.equal(seen.inputs,1);
  await assert.rejects(execute('cells',{action:'read',id,revision:inserted.revision}),/changed/);
});

test('run consumes the snapshot, never advances and shares only bounded plain text',async t=>{
  const {seen,a,model,execute,notebook}=fixture(t);
  const prior=a.stamp();
  assert.deepEqual(await execute('run'),{cell:1,status:'completed'});
  assert.equal(notebook.activeCellIndex,0);assert.equal(seen.inputs,0);
  await assert.rejects(execute('run',{},prior),{name:'AbortError'});
  const rich={header:{msg_type:'display_data'},content:{data:{'text/html':'private','text/plain':'ok'},metadata:{raw:'private'}}};
  assert(seen.hook(rich));assert.deepEqual(rich.content,{data:{'text/plain':'ok'},metadata:{}});
  assert.equal(seen.hook({header:rich.header,content:{data:{'text/html':'private'}}}),false);
  model.outputs.push({type:'stream',streamText:{text:'hi'}},{type:'display_data',data:{'text/html':'private'}},
    {type:'execute_result',data:{'text/plain':'★'.repeat(6000)}});
  assert.deepEqual(await execute('output'),{cell:1,text:'hi'+'★'.repeat(5998),truncated:true});
  model.isDirty=true;await assert.rejects(execute('output'),/Run this cell again/);
  assert.equal(seen.runs,1);
});

test('in-flight runs discard results on human takeover and never queue a second execution',async t=>{
  const {execute,seen,kernel,select}=fixture(t);
  kernel.status='busy';
  for(const op of ['run','output','write'])await assert.rejects(execute(op,op==='write'?{source:'x'}:{}),/Wait/);
  assert.equal(seen.runs,0);
  kernel.status='idle';
  const wait=Promise.withResolvers();seen.reply=wait.promise;
  const running=execute('run');await new Promise(resolve=>setImmediate(resolve));
  assert.equal(seen.runs,1);select(1);select(0);
  wait.resolve({content:{status:'ok'}});
  await assert.rejects(running,{name:'AbortError'});
  seen.reply=Promise.resolve({content:{status:'error'}});
  assert.deepEqual(await execute('run'),{cell:1,status:'error'});
  assert.equal(seen.runs,2);
});

test('host abort removes listeners, disconnects once and invalidates outstanding stamps',async t=>{
  const {a,seen,execute,frame,inputLife,hostLife,registration}=fixture(t);
  frame.contentDocument.dispatchEvent(new Event('compositionstart'));
  assert.equal(a.stamp(),null);
  frame.contentDocument.dispatchEvent(new Event('compositionend'));
  assert.equal(seen.inputs,2);
  inputLife.abort();frame.parentElement.dispatchEvent(new Event('pointerdown'));
  assert.equal(seen.inputs,2);
  const prior=a.stamp();assert(prior);
  hostLife.abort();registration.dispose();
  assert.equal(a.resource(),null);assert.equal(a.stamp(),null);
  assert.equal(seen.released,1);assert(seen.signal.aborted);
  await assert.rejects(execute('read',{},prior),{name:'AbortError'});
});
