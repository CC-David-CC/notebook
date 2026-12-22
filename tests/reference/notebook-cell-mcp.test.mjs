import test from 'node:test';
import assert from 'node:assert/strict';
import {webcrypto} from 'node:crypto';
import {notebookCells, safeDisplayResult} from '../../cell-mcp.mjs';

globalThis.crypto ??= webcrypto;
test('agent execution preserves bounded PNG plots and removes active output', () => {
  const png='iVBORw0KGgoAAAANSUhEUg==';
  const message={header:{msg_type:'display_data'},content:{data:{'text/plain':'Figure','image/png':png,'text/html':'<script>bad()</script>'},metadata:{unsafe:true}}};
  assert.equal(safeDisplayResult(message),true);
  assert.deepEqual(message.content,{data:{'text/plain':'Figure','image/png':png},metadata:{}});
  for(const invalid of ['not-a-png','iVBORw0KGgo'+ 'A'.repeat(8*1024*1024)]){
    const m={header:{msg_type:'display_data'},content:{data:{'image/png':invalid}}};
    assert.equal(safeDisplayResult(m),false);
  }
  const rich={header:{msg_type:'display_data'},content:{data:{'text/html':'<script>bad()</script>'}}};
  assert.equal(safeDisplayResult(rich),false);
});
function fixture() {
  class Cell {
    constructor(row) {
      const listeners=new Set();
      const changed={connect(fn){listeners.add(fn);},disconnect(fn){listeners.delete(fn);}};
      const sharedModel = {changed,source: row.source, getSource(){return this.source;}, setSource(value){this.source=value;for(const fn of listeners)fn(this,{sourceChange:true});}, undoManager:{stopCapturing(){}}};
      const outputs=[];outputs.get=i=>outputs[i];
      this.model = {id: row.id, type: row.cell_type, sharedModel, outputs, getMetadata(){}, clearExecution(){}};
    }
    static async execute() { return {content:{status:'ok'}}; }
  }
  const book = {widgets:[new Cell({id:'one',cell_type:'code',source:'a = 1'}),new Cell({id:'two',cell_type:'markdown',source:'Title'})],activeCellIndex:1,model:{}};
  book.model.sharedModel={
    insertCell(index,row){book.widgets.splice(index,0,new Cell(row));},
    deleteCell(index){book.widgets.splice(index,1);},
  };
  return {book, api:notebookCells(book,{session:{kernel:{status:'idle',connectionStatus:'connected'}}})};
}
test('stable IDs, revisions and independent human selection across edits', async () => {
  const {book,api} = fixture();
  const start=api.list();
  assert.deepEqual(start.cells.map(c=>[c.id,c.type,c.position]),[['one','code',1],['two','markdown',2]]);
  assert.equal(api.read({id:'one',revision:start.revision}).source,'a = 1');
  const written=api.write({id:'one',revision:start.revision,source:'a = 2'});
  assert.equal(book.activeCellIndex,1);
  assert.throws(()=>api.write({id:'one',revision:start.revision,source:'wrong'}),/changed/);
  const inserted=api.insert({revision:written.revision,position:2,type:'code',source:'print(a)'});
  assert.equal(api.list().cells[1].id,inserted.id);
  assert.equal(book.activeCellIndex,1);
  const result=await api.run({id:inserted.id,revision:inserted.revision});
  assert.equal(result.status,'completed');
  const removed=api.remove({id:inserted.id,revision:result.revision});
  assert.deepEqual(api.list().cells.map(c=>c.id),['one','two']);
  assert.equal(removed.status,'removed');
});
test('human edits invalidate a revision and a run cannot target markdown', async () => {
  const {book,api}=fixture();
  const start=api.list();
  book.widgets[0].model.sharedModel.setSource('human edit');
  assert.throws(()=>api.read({id:'one',revision:start.revision}),/changed/);
  await assert.rejects(api.run({id:'two',revision:api.list().revision}),/Python cell/);
});
test('an edit that is undone still invalidates the prior revision', () => {
  const {book,api}=fixture();
  const old=api.list();
  const cell=book.widgets[0].model.sharedModel;
  cell.setSource('temporary change');
  cell.setSource('a = 1');
  assert.throws(()=>api.read({id:'one',revision:old.revision}),/changed/);
  api.dispose();
});
test('execution status is visible without changing the source revision', () => {
  const {book,api}=fixture();
  const first=api.list();
  book.widgets[0].model.executionState='running';
  book.widgets[0].model.executionCount=3;
  const next=api.list();
  assert.equal(next.cells[0].execution,'running');
  assert.equal(next.cells[0].executionCount,3);
  assert.equal(next.revision,first.revision);
  assert.equal(next.cells[1].execution,null);
  api.dispose();
});
test('read_plot returns only the selected current PNG and refuses stale or invalid output', () => {
  const {book,api}=fixture();
  const cell=book.widgets[0],png='iVBORw0KGgoAAAANSUhEUg==';
  cell.model.outputs.push({toJSON:()=>({output_type:'display_data',data:{'image/png':png,'text/html':'private'}})});
  const state=api.list(),result=api.image({id:'one',revision:state.revision,index:1});
  assert.deepEqual(result,{id:'one',revision:state.revision,index:1,mimeType:'image/png',data:png});
  assert.throws(()=>api.image({id:'one',revision:state.revision,index:2}),/No PNG/);
  assert.throws(()=>api.image({id:'one',revision:state.revision,index:0}),/index/);
  cell.model.isDirty=true;assert.throws(()=>api.image({id:'one',revision:state.revision,index:1}),/Run this cell/);
  cell.model.isDirty=false;cell.model.sharedModel.setSource('human edit');
  assert.throws(()=>api.image({id:'one',revision:state.revision,index:1}),/changed/);
  api.dispose();
});
