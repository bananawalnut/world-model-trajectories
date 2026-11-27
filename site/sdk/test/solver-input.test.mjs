import {test} from 'node:test';
import assert from 'node:assert/strict';
import {init} from 'z3-solver';
import {lowLevelEvaluator} from '../analysis.mjs';

test('SMT input stays alive until an asynchronous solve settles, including rejection',async()=>{
  for(const fails of [false,true]){
    const heap=new Uint8Array(4096),events=[];
    let finish;
    const Z3={mk_config:()=>1,mk_context:()=>2,del_context:()=>events.push('context'),del_config:()=>events.push('config'),
      eval_smtlib2_string:()=>{throw Error('Temporary-stack string path must not be used');}};
    const em={HEAPU8:heap,_malloc:()=>32,_free:p=>{assert.equal(p,32);events.push('free');heap.fill(0);},
      _async_Z3_eval_smtlib2_string:()=>{},async_call(fn,ctx,ptr){
        assert.equal(fn,em._async_Z3_eval_smtlib2_string);assert.equal(ctx,2);
        return new Promise((resolve,reject)=>{finish=()=>{
          const end=heap.indexOf(0,ptr);
          assert.equal(new TextDecoder().decode(heap.slice(ptr,end)),script);
          assert.deepEqual(events,[]);
          fails?reject(Error('solver failed')):resolve('sat');
        };});
      }};
    const script='(declare-const |vérité| Bool)\n(assert |vérité|)\n(check-sat)';
    const pending=lowLevelEvaluator(Z3,em)(script);
    assert.deepEqual(events,[]);finish();
    if(fails)await assert.rejects(pending,/solver failed/);else assert.equal(await pending,'sat');
    assert.deepEqual(events,['free','context','config']);
  }
});

test('real Z3 preserves Unicode SMT input across repeated asynchronous SAT and UNSAT calls',async()=>{
  const z=await init(),evaluate=lowLevelEvaluator(z.Z3,z.em);
  // Any return to the stock string ccall loses the explicit input lifetime.
  const original=z.em.ccall;
  z.em.ccall=(name,...args)=>{assert.notEqual(name,'async_Z3_eval_smtlib2_string');return original(name,...args);};
  try{
    for(let i=0;i<24;i++){
      const name='|vérité_'+i+'|',contradict=i%2===1;
      const result=await evaluate('(declare-const '+name+' Bool)\n(assert '+name+')\n'+(contradict?'(assert (not '+name+'))\n':'')+'(check-sat)');
      assert.equal(result.trim(),contradict?'unsat':'sat');
    }
  }finally{z.em.ccall=original;z.em.PThread.terminateAllThreads();}
});
