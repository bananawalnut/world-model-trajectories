import {chromium} from 'playwright';
import assert from 'node:assert/strict';
const base=process.env.BASE||'http://127.0.0.1:8799/';
const browser=await chromium.launch({headless:true,...(process.env.PW_CHANNEL?{channel:process.env.PW_CHANNEL}:{})});
try{
  const page=await browser.newPage(),errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  await page.goto(base+'papers.html');
  await page.waitForFunction(()=>document.querySelector('#paper-ready')?.classList.contains('rdy'));
  const results=await page.evaluate(async()=>{
    const {createWorkerClient,createSubmission,formalizeSubmission,reviewSubmission,BucketRepository}=await import('./sdk/index.mjs');
    const client=createWorkerClient(()=>new Worker(new URL('./papers/worker.js',location.href)));
    const bytes=new Uint8Array(await(await fetch('./papers/demo.pdf')).arrayBuffer());
    const base=await createSubmission({bytes,title:'Quantifier capture regression',authors:['Synthetic fixture']},client);
    const sourceClaimId=base.extraction.claims[0].id,results=[];
    for(const binder of ['x','y','__wmt_bound_0']){
      const constant=name=>({t:'app',name,args:[]}),eq=(a,b)=>({op:'eq',a,b});
      const ir={sorts:['Thing'],preds:[],funcs:['x','b'].map(name=>({name,args:[],ret:'Thing'})),claims:[
        {id:'singleton',source:'Every entity equals the distinguished constant.',formula:{op:'forall',vars:[{name:binder,sort:'Thing'}],body:eq({t:'var',name:binder},constant('x'))}},
        {id:'distinct',source:'Two entities differ.',formula:{op:'not',x:eq(constant('b'),constant('x'))}}
      ]};
      const submission=await reviewSubmission(await formalizeSubmission(base,{ir,mappings:[{sourceClaimId,formalClaimIds:['singleton','distinct']}]}),{actorId:'reviewer',sourceClaimIds:[sourceClaimId]});
      const repo=new BucketRepository(client),bucket=await repo.create({id:'capture',name:'Capture',owner:'reviewer'});
      const result=await repo.submit(bucket.id,{submission,actorId:'reviewer',expectedVersion:1,expectedDigest:bucket.digest,idempotencyKey:binder,enumeratePositions:false});
      results.push({binder,outcome:result.receipt.outcome,version:result.bucket.version,unchanged:repo.get(bucket.id).digest===bucket.digest,sourceBinder:submission.review.ir.claims[0].formula.vars[0].name});
    }
    return results;
  });
  assert.deepEqual(results,['x','y','__wmt_bound_0'].map(binder=>({binder,outcome:'conflict',version:1,unchanged:true,sourceBinder:binder})));
  assert.deepEqual(errors,[]);
  console.log('PASS capture-free browser Wasm compilation: x/y/generated-prefix binders all conflict at v1; source IR unchanged');
}finally{await browser.close();}
