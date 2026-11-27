import {test} from 'node:test';
import assert from 'node:assert/strict';
import {demoPaper,client} from './helpers.mjs';
import {BucketRepository,formalizeSubmission,reviewSubmission} from '../index.mjs';

const theory=binder=>{
  const constant=name=>({t:'app',name,args:[]}),eq=(a,b)=>({op:'eq',a,b});
  return {sorts:['Thing'],preds:[],funcs:['x','b'].map(name=>({name,args:[],ret:'Thing'})),claims:[
    {id:'singleton',source:'Every entity equals the distinguished constant.',
      formula:{op:'forall',vars:[{name:binder,sort:'Thing'}],body:eq({t:'var',name:binder},constant('x'))}},
    {id:'distinct',source:'Two entities differ.',formula:{op:'not',x:eq(constant('b'),constant('x'))}}
  ]};
};
test('bound-variable spelling cannot admit a contradictory paper through the Wasm compiler',async()=>{
  const base=await demoPaper(),sourceClaimId=base.extraction.claims[0].id;
  for(const binder of ['x','y','__wmt_bound_0']){
    const ir=theory(binder),before=JSON.stringify(ir);
    const paper=await reviewSubmission(await formalizeSubmission(base,{ir,mappings:[{sourceClaimId,formalClaimIds:['singleton','distinct']}]}),
      {actorId:'person:test',sourceClaimIds:[sourceClaimId]});
    const repository=new BucketRepository(client),bucket=await repository.create({id:'capture',name:'Capture regression',owner:'person:test'});
    const result=await repository.submit(bucket.id,{submission:paper,actorId:'person:test',expectedVersion:1,expectedDigest:bucket.digest,idempotencyKey:binder});
    assert.equal(result.receipt.outcome,'conflict',binder);
    assert.equal(result.bucket.version,1);assert.equal(repository.get(bucket.id).digest,bucket.digest);
    assert.deepEqual(result.receipt.analysis.conflicts.map(c=>[...c].sort()),[['distinct','singleton']]);
    assert.equal(JSON.stringify(ir),before);
    assert.equal(paper.review.ir.claims[0].formula.vars[0].name,binder);
  }
});
