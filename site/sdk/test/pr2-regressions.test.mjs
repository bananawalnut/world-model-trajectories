import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';
import {demoPaper} from './helpers.mjs';
import {createKernelRequest,runPaperKernel,BucketRepository,clone} from '../index.mjs';

const kernel={format:'wmt.kernel/1',id:'test:bytes',revision:'1',executorId:'test:host',language:'test-host',interface:'test/1',source:'test',libraries:[]};
test('tampered paper identities reject before bucket or extension solver calls',async()=>{
  const paper=await demoPaper();let calls=0;
  const fail=()=>{calls++;throw Error('Solver must not run');};
  const repository=new BucketRepository({consistency:fail,analyze:fail,extensions:fail});
  const bucket=await repository.create({id:'identity',name:'Identity',owner:'person:test'});
  for(const field of ['id','title','authors','rfcRef','publicationRef','documentHash']){
    const submission=clone(paper);submission[field]=field==='authors'?['Another author']:'changed';
    const options={actorId:bucket.owner,expectedVersion:bucket.version,expectedDigest:bucket.digest,submission};
    await assert.rejects(()=>repository.submit(bucket.id,{...options,idempotencyKey:field}),e=>e.code==='binding_mismatch');
    await assert.rejects(()=>repository.enumerateDefaults(bucket.id,{...options,request:{defaultClaimIds:[]}}),e=>e.code==='binding_mismatch');
  }
  assert.equal(calls,0);assert.equal(repository.get(bucket.id).digest,bucket.digest);
});
test('kernel JSON budgets count serialized strings including escapes and quotes',async()=>{
  const paper=await demoPaper(),claimIds=[paper.review.ir.claims[0].id];
  const request=await createKernelRequest(paper,{kernel,inputs:{},claimIds});
  for(const output of ['"'.repeat(100000),'\u0000'.repeat(33334),'a'.repeat(199999)]){
    await assert.rejects(()=>createKernelRequest(paper,{kernel,inputs:output,claimIds}),e=>e.code==='resource_limit');
    const executors=new Map([[kernel.executorId,{id:kernel.executorId,revision:'1',execute:async()=>output}]]);
    const run=await runPaperKernel(paper,request,{executors});
    assert.equal(run.result.status,'error');
  }
  const executors=new Map([[kernel.executorId,{id:kernel.executorId,revision:'1',execute:async()=> 'a'.repeat(199998)}]]);
  assert.equal((await runPaperKernel(paper,request,{executors})).result.status,'executed');
});

test('OCaml worker measures exact UTF-8 JSON payload bytes before returning output',async()=>{
  const source=await readFile(new URL('../ocaml-kernel-worker.mjs',import.meta.url),'utf8');
  for(const [output,ok] of [['é'.repeat(100000),false],['a'.repeat(199999),false],['a'.repeat(199998),true]]){
    let response;
    const self={fetch:async()=>{},postMessage:value=>{response=value;},wmtOCaml:{evaluate:code=>({ok:true,output:code.includes('let () =')?'WMT_PAPER_RESULT:'+JSON.stringify(output)+'\n':''})}};
    vm.runInNewContext(source,{self,TextEncoder,URL,importScripts:()=>{},setTimeout});
    await self.onmessage({data:{runtimeScriptURL:'https://example.test/runtime.js',libraries:[],source:'let run _ = Null',inputs:{},claims:[]}});
    assert.equal(response.ok,ok,`${Buffer.byteLength(JSON.stringify(output))} bytes`);
    if(!ok)assert.match(response.error,/byte budget/);
  }
});
