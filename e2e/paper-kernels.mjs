import {chromium} from 'playwright';
import assert from 'node:assert/strict';
import {readFile,mkdir} from 'node:fs/promises';
const base=process.env.BASE||'http://127.0.0.1:8799/';
const browser=await chromium.launch({headless:true,...(process.env.PW_CHANNEL?{channel:process.env.PW_CHANNEL}:{})});
const page=await browser.newPage({viewport:{width:1440,height:1100}}),errors=[];
page.on('pageerror',e=>errors.push(e.message));
async function idle({error=false}={}){await page.waitForFunction(()=>document.querySelector('#cancel-paper-operation')?.disabled===true,null,{timeout:90000});if(!error)assert.equal(await page.locator('#paper-error').textContent(),'');}
async function click(selector,options){await page.click(selector);await idle(options);}
try{
 await page.goto(base+'papers.html#paper-kernel-panel');await page.waitForFunction(()=>document.querySelector('#paper-ready')?.classList.contains('rdy'));
 assert(await page.locator('[data-kernel-run]').isDisabled());
 await click('#load-kernel-paper');assert.equal(await page.locator('[data-review-source]:enabled').count(),1);
 await page.locator('[data-review-source]:enabled').check();await click('#confirm-paper-review');
 await page.locator('summary').filter({hasText:'Create a named bucket'}).click();
 await page.fill('#new-bucket-name','Unrelated bucket');await click('#create-bucket');
 await page.fill('#new-bucket-name','Kernel walkthrough');await click('#create-bucket');
 await click('[data-kernel-run]');assert.match(await page.locator('[data-kernel-run-status]').textContent(),/executed.*true/);
 assert(await page.locator('[data-kernel-admit]').isDisabled());
 await page.locator('[data-kernel-ack]').check();await click('[data-kernel-review]');assert.match(await page.locator('[data-kernel-review-status]').textContent(),/Reviewed by person:me/);
 await click('[data-kernel-admit]');assert.match(await page.locator('[data-kernel-last]').textContent(),/inserted.*v1 → v2/,await page.locator('#bucket-receipt').textContent());
 assert.match(await page.locator('#paper-proofs').textContent(),/wmt.kernel-execution\/1.*checked/s);
 const receipt=JSON.parse(await page.locator('#bucket-receipt').textContent());assert.equal(receipt.outcome,'inserted');assert.equal(receipt.addedClaimIds.length,2);
 const [download]=await Promise.all([page.waitForEvent('download'),page.click('[data-kernel-sidecar]')]);
 const sidecar=JSON.parse(await readFile(await download.path(),'utf8'));
 assert.equal(sidecar.submission.proofReceipts[0].result.status,'checked');assert.equal(sidecar.submission.proofReceipts[0].result.run.result.output,true);
 assert.equal(sidecar.submission.proofs[0].evidence.request.kernel.source.includes('let run'),true);
 assert.deepEqual(sidecar.buckets.map(b=>b.version),[1,2]);
 assert(sidecar.buckets.every(b=>b.id===receipt.after.id));
 assert.equal(sidecar.buckets[0].digest,receipt.before.digest);
 assert.equal(sidecar.buckets[1].parent.digest,sidecar.buckets[0].digest);
 if(process.env.PAPER_ARTIFACTS){await mkdir(process.env.PAPER_ARTIFACTS,{recursive:true});await page.locator('#paper-kernel-panel').screenshot({path:process.env.PAPER_ARTIFACTS+'/paper-kernels-admitted.png',style:'.nav { visibility:hidden !important; }'});}
 await page.setViewportSize({width:390,height:844});await page.waitForFunction(()=>document.documentElement.scrollWidth<=innerWidth,null,{timeout:5000});
 if(process.env.PAPER_ARTIFACTS)await page.locator('#paper-kernel-panel').screenshot({path:process.env.PAPER_ARTIFACTS+'/paper-kernels-mobile.png',style:'.nav { visibility:hidden !important; }'});
 await page.setViewportSize({width:1440,height:1100});
 // A second computation preserves the first artifact, but only the newest
 // execution is a live proof of the current reviewed submission.
 await page.locator('[data-kernel-revision]').fill('2');
 await click('[data-kernel-run]');await page.locator('[data-kernel-ack]').check();await click('[data-kernel-review]');await click('[data-kernel-admit]');
 assert.match(await page.locator('[data-kernel-last]').textContent(),/inserted.*v2 → v3/);
 const [secondFile]=await Promise.all([page.waitForEvent('download'),page.click('[data-kernel-sidecar]')]);
 const second=JSON.parse(await readFile(await secondFile.path(),'utf8'));
 assert.deepEqual(second.buckets.map(b=>b.version),[1,2,3]);
 assert.deepEqual(second.submission.evidenceHistory[0].proofs,sidecar.submission.proofs);
 assert.deepEqual(second.submission.evidenceHistory[0].proofReceipts,sidecar.submission.proofReceipts);
 assert.equal(second.submission.proofs.length,1);
 assert.match(await page.locator('[data-evidence-history]').textContent(),/Checked on an earlier revision/);
 await page.locator('[data-review-source]:enabled').uncheck();
 await page.locator('[data-review-source]:enabled').check();await click('#confirm-paper-review');
 // Switching repositories must not alter the last admission's download.
 const empty={format:'wmt.paper-workspace/1',bucketWorkspace:{format:'wmt.bucket-workspace/1',heads:[],versions:[],receipts:[]},submission:null};
 await page.setInputFiles('#workspace-file',{name:'empty-workspace.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(empty))});await idle();
 const [afterSwitchFile]=await Promise.all([page.waitForEvent('download'),page.click('[data-kernel-sidecar]')]);
 assert.deepEqual(JSON.parse(await readFile(await afterSwitchFile.path(),'utf8')),second);
 const restored={format:'wmt.paper-workspace/1',bucketWorkspace:{format:'wmt.bucket-workspace/1',heads:[second.bucketReceipts[0].after],versions:second.buckets,receipts:second.bucketReceipts},submission:second.submission};
 await page.setInputFiles('#workspace-file',{name:'kernel-workspace.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(restored))});await idle();
 assert.match(await page.locator('#paper-review-status').textContent(),/No confirmed/);
 assert.match(await page.locator('#paper-proofs [data-proof-id]').textContent(),/attached, not checked/);
 assert.equal(await page.locator('[data-kernel-run-status]').count(),0);
 assert.match(await page.locator('[data-evidence-history]').textContent(),/Historical records/);
 await page.locator('[data-review-source]:enabled').check();await click('#confirm-paper-review');
 if(process.env.PAPER_ARTIFACTS)await page.locator('#paper-proofs').screenshot({path:process.env.PAPER_ARTIFACTS+'/paper-kernel-history.png'});
 console.log('PASS two kernels retain original evidence, v1/v2/v3 ancestry, unrelated-bucket exclusion, stable download after workspace switch and restore without live authority');
 // Duplicate display IDs cannot let one checked kernel stand in for another.
 // Observe the actual OCaml worker; restore and review must not execute it.
 await page.evaluate(()=>{
  const NativeWorker=window.Worker;window.__kernelNativeWorker=NativeWorker;
  window.__kernelReplayCalls=0;window.__changeKernelOutput=false;
  window.Worker=class extends NativeWorker{
   constructor(url,options){super(url,options);this.kernel=String(url).includes('ocaml-kernel-worker.mjs');if(this.kernel)window.__kernelReplayCalls++;}
   set onmessage(handler){super.onmessage=event=>{
    if(this.kernel&&window.__changeKernelOutput&&event.data?.ok){
     handler.call(this,new MessageEvent('message',{data:{...event.data,output:false}}));
    }else handler.call(this,event);
   };}
  };
 });
 const duplicate=structuredClone(restored);duplicate.submission.proofReceipts=[];
 duplicate.submission.proofs.push({...structuredClone(duplicate.submission.proofs[0]),evidence:{...structuredClone(duplicate.submission.proofs[0].evidence),expectedOutput:false}});
 await page.setInputFiles('#workspace-file',{name:'duplicate-current-kernels.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(duplicate))});await idle({error:true});
 assert.match(await page.locator('#paper-error').textContent(),/Duplicate current proof IDs/);
 assert.equal(await page.locator('#bucket-summary [data-version]').getAttribute('data-version'),'3');
 assert.equal(await page.locator("#bucket-summary .bucket-snapshot > code").textContent(),"SHA-256 "+second.bucketReceipts[0].after.digest);
 assert.equal(await page.evaluate(()=>window.__kernelReplayCalls),0);
 // Reopen the first observation in its original empty bucket. Fresh local
 // review restores the mapping, never the saved check's authority.
 const initialBucket=sidecar.buckets[0];
 const replayWorkspace={format:'wmt.paper-workspace/1',bucketWorkspace:{format:'wmt.bucket-workspace/1',
  heads:[{id:initialBucket.id,version:initialBucket.version,digest:initialBucket.digest}],versions:[initialBucket],receipts:[]},submission:sidecar.submission};
 await page.setInputFiles('#workspace-file',{name:'kernel-replay-v1.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(replayWorkspace))});await idle();
 await page.locator('[data-review-source]:enabled').check();await click('#confirm-paper-review');
 assert.equal(await page.evaluate(()=>window.__kernelReplayCalls),0);
 await page.evaluate(()=>{window.__changeKernelOutput=true;});
 await click('#submit-to-bucket',{error:true});
 assert.match(await page.locator('#paper-error').textContent(),/Kernel results did not reproduce/);
 assert.equal(await page.evaluate(()=>window.__kernelReplayCalls),1);
 const [rejectedExport]=await Promise.all([page.waitForEvent('download'),page.click('#download-workspace')]);await idle();
 const rejectedWorkspace=JSON.parse(await readFile(await rejectedExport.path(),'utf8'));
 assert.equal(rejectedWorkspace.bucketWorkspace.heads[0].version,1);
 assert.equal(rejectedWorkspace.bucketWorkspace.heads[0].digest,initialBucket.digest);
 assert.equal(rejectedWorkspace.bucketWorkspace.receipts.length,0);
 assert.equal(rejectedWorkspace.submission.proofReceipts[0].result.status,'failed');
 // A subsequent matching execution is the positive control. The interception
 // always starts the real worker, but changes its output only for the failure.
 await page.evaluate(()=>{window.__changeKernelOutput=false;});
 await click('#submit-to-bucket');assert.equal(await page.evaluate(()=>window.__kernelReplayCalls),2);
 assert.equal(JSON.parse(await page.locator('#bucket-receipt').textContent()).outcome,'inserted');
 assert.equal(await page.locator('#bucket-summary [data-version]').getAttribute('data-version'),'2');
 await page.evaluate(()=>{window.Worker=window.__kernelNativeWorker;});
 await page.setInputFiles('#workspace-file',{name:'kernel-workspace-continued.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(restored))});await idle();
 await page.locator('[data-review-source]:enabled').check();await click('#confirm-paper-review');
 console.log('PASS duplicate kernel IDs reject restore unchanged; ordinary Submit freshly replays restored code, rejects changed output at v1 and admits only matching output');
 const imported={kernel:sidecar.submission.proofs[0].evidence.request.kernel,inputs:sidecar.submission.proofs[0].evidence.request.inputs};
 await page.setInputFiles('[data-kernel-import]',{name:'my-kernel.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(imported))});await idle();
 assert.equal(await page.locator('[data-kernel-run-status]').count(),0);assert.match(await page.locator('[data-kernel-notice]').textContent(),/No code has run/);
 console.log('PASS real PDF → reviewed claim → local OCaml/Wasm execution → explicit IR review → fresh replay → SAT bucket append → complete sidecar');
 await click('[data-kernel-example="embedding"]');await click('[data-kernel-run]');assert.match(await page.locator('[data-kernel-run-status]').textContent(),/executed.*true/);
 await page.locator('[data-kernel-ack]').check();await click('[data-kernel-review]');
 await page.locator('[data-kernel-observation]').fill('{"sorts":[],"preds":[],"funcs":[],"claims":[]}');assert(await page.locator('[data-kernel-admit]').isDisabled());assert(!(await page.locator('[data-kernel-ack]').isChecked()));
 const inputs=JSON.parse(await page.locator('[data-kernel-inputs]').inputValue());inputs.rightSpace.revision='incompatible';await page.locator('[data-kernel-inputs]').fill(JSON.stringify(inputs));assert.equal(await page.locator('[data-kernel-admit]').count(),0);
 await click('[data-kernel-run]');assert.match(await page.locator('[data-kernel-run-status]').textContent(),/error.*Embedding spaces must match/s);assert.equal(await page.locator('[data-kernel-admit]').count(),0);
 await click('[data-kernel-example="reference"]');await click('[data-kernel-run]');assert.match(await page.locator('[data-kernel-run-status]').textContent(),/executed.*kilograms.*100.*1/);
 console.log('PASS custom embedding equality, incompatible embedding rejection, edit-invalidated review and real pinned veri7vn quantity execution');
 await page.locator('[data-kernel-code]').fill('let run = syntax error ;;;');await click('[data-kernel-run]');assert.match(await page.locator('[data-kernel-run-status]').textContent(),/error/);assert.equal(await page.locator('[data-kernel-admit]').count(),0);
 await page.locator('[data-kernel-code]').fill('let run (_:Wmt_Paper_Kernel.json) : Wmt_Paper_Kernel.json = while true do () done; Bool true;;');
 await page.click('[data-kernel-run]');await page.waitForFunction(()=>!document.querySelector('#cancel-paper-operation').disabled);await page.click('#cancel-paper-operation');await idle();
 assert.match(await page.locator('[data-kernel-run-status]').textContent(),/cancelled/);assert.equal(await page.locator('#bucket-summary [data-version]').getAttribute('data-version'),'3');
 const [file]=await Promise.all([page.waitForEvent('download'),page.click('[data-kernel-sidecar]')]);
 const prior=JSON.parse(await readFile(await file.path(),'utf8'));assert.equal(prior.submission.proofReceipts[0].result.status,'checked');
 const runtimeChecks=await page.evaluate(async()=>{
  const sdk=await import('./sdk/index.mjs'),{createBrowserOCamlExecutor}=await import('./sdk/kernel-browser.mjs'),{createKernelExampleSubmission}=await import('./papers/kernel-example.mjs');
  const client=sdk.createWorkerClient(()=>new Worker(new URL('./papers/worker.js',location.href)));
  let paper=await createKernelExampleSubmission(client);paper=await sdk.reviewSubmission(paper,{actorId:'test',sourceClaimIds:paper.proposal.mappings.map(m=>m.sourceClaimId)});
  const buildReceipt=await fetch('./kernels/build-receipt.json').then(r=>r.json()),results=[];
  for(const runtime of ['wasm','js']){
   const executor=await createBrowserOCamlExecutor({runtimeBaseURL:new URL('./kernels/',location.href),buildReceipt,runtime}),executors=new Map([[executor.id,executor]]);
   const inputs={text:'é λ 🐦 "\\\n);; failwith "data is not code";;',values:[null,true,false,-2,0.125],nested:{foo:'bar'}};
   // User constructors and print functions must not change the host wrapper.
   const kernel={format:'wmt.kernel/1',id:'test:echo',revision:'1',executorId:executor.id,language:'ocaml',interface:'wmt.json-kernel/1',source:'type local = String of int | Number of bool | Object of int;; let print_endline _ = failwith "shadowed printer";; let run request = Wmt_Paper_Kernel.field "inputs" request;;',libraries:[]};
   const request=await sdk.createKernelRequest(paper,{kernel,inputs,claimIds:[paper.review.ir.claims[0].id]}),run=await sdk.runPaperKernel(paper,request,{executors});
   results.push({runtime,status:run.result.status,identical:run.result.status==='executed'&&sdk.canonical(run.result.output)===sdk.canonical(inputs)});
   // Exercise the worker's own output boundary independently of SDK input validation.
   for(const output of ['é'.repeat(100000),'a'.repeat(199999)]){
    let rejected=false;
    try{await executor.execute({...request,inputs:output},{signal:AbortSignal.timeout(20000)});}
    catch(error){rejected=/byte budget/.test(error.message);}
    if(!rejected)throw Error(runtime+' accepted an oversized JSON output');
   }
   const boundary=await executor.execute({...request,inputs:'a'.repeat(199998)},{signal:AbortSignal.timeout(20000)});
   if(boundary.length!==199998)throw Error(runtime+' rejected the exact JSON byte boundary');
   if(runtime==='wasm'){
    const looping=await sdk.createKernelRequest(paper,{kernel:{...kernel,source:'let run (_:Wmt_Paper_Kernel.json) : Wmt_Paper_Kernel.json = while true do () done; Bool true;;'},inputs,claimIds:request.claimIds});
    results.push({timeout:(await sdk.runPaperKernel(paper,looping,{executors,wallTimeMs:2000})).result.status});
   }
  }
  return results;
 });
 assert.deepEqual(runtimeChecks,[{runtime:'wasm',status:'executed',identical:true},{timeout:'timeout'},{runtime:'js',status:'executed',identical:true}]);
 if(process.env.PAPER_ARTIFACTS){await mkdir(process.env.PAPER_ARTIFACTS,{recursive:true});await page.locator('#paper-kernel-panel').screenshot({path:process.env.PAPER_ARTIFACTS+'/paper-kernels.png'});}
 assert.deepEqual(errors,[]);console.log('PASS compile errors/cancellation cannot append; Wasm and JS preserve Unicode/JSON exactly; real infinite worker times out; no browser exceptions');
}finally{await browser.close();}
