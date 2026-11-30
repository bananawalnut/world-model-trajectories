import {test} from 'node:test';
import assert from 'node:assert/strict';
import {BucketRepository,validateWorkspaceShape,digest,EMPTY_IR} from '../index.mjs';
import {serializeWorkspace,parseWorkspace,installedExtractionOptions,rememberRestoredSubmission,WORKSPACE_MAX_BYTES} from '../../papers/workspace.mjs';
import {PROOF_CANDIDATE_POLICY,EXTRACTION_POLICY} from '../index.mjs';

const deferred=()=>{let resolve;const promise=new Promise(r=>resolve=r);return {promise,resolve};};
const consistent=async ir=>({complete:true,status:'consistent',stopReason:'completed',runtime:{},inputDigest:await digest('ir',ir)});
async function saved(id='A') {const repo=new BucketRepository({consistency:consistent});await repo.create({id,name:id,owner:'owner'});return repo.export();}
const empty=()=>({format:'wmt.bucket-workspace/1',heads:[],versions:[],receipts:[],extensionReceipts:[]});
const nonempty={...EMPTY_IR,claims:[{id:'always',source:'A tautology.',formula:{op:'eq',a:{t:'int',v:1},b:{t:'int',v:1}}}]};

test('restore cannot erase a successful creation, and snapshots caller input before awaiting',async()=>{
  const entered=deferred(),release=deferred(),workspace=await saved();
  const repo=new BucketRepository({consistency:async ir=>{entered.resolve();await release.promise;return consistent(ir);}});
  const restoring=repo.restore(workspace);await entered.promise;
  const created=await repo.create({id:'B',name:'B',owner:'owner'});
  workspace.heads=[];workspace.versions=[]; // cannot change the validated input
  release.resolve();await assert.rejects(restoring,{code:'revision_conflict'});
  assert.deepEqual(repo.list().map(b=>b.id),['B']);assert.equal(repo.get('B').digest,created.digest);
});

test('a pending creation survives restore completion or rejects a restored ID collision',async()=>{
  for(const id of ['B','A']){
    const entered=deferred(),release=deferred();
    const repo=new BucketRepository({consistency:async ir=>{if(ir.claims.length){entered.resolve();await release.promise;}return consistent(ir);}});
    const creating=repo.create({id,name:id,owner:'owner',ir:nonempty});await entered.promise;
    await repo.restore(await saved());release.resolve();
    if(id==='A')await assert.rejects(creating,{code:'revision_conflict'});else await creating;
    assert.deepEqual(repo.list().map(b=>b.id),id==='A'?['A']:['A','B']);
  }
});

test('overlapping restores have one winner, including empty workspaces',async()=>{
  const entered=deferred(),release=deferred();let calls=0;
  const repo=new BucketRepository({consistency:async ir=>{if(++calls===2)entered.resolve();await release.promise;return consistent(ir);}});
  const a=repo.restore(await saved('A')),b=repo.restore(await saved('B'));
  await entered.promise;release.resolve();
  const results=await Promise.allSettled([a,b]);assert.equal(results.filter(r=>r.status==='fulfilled').length,1);
  assert.equal(results.find(r=>r.status==='rejected').reason.code,'revision_conflict');assert.equal(repo.list().length,1);
  const blank=new BucketRepository({consistency:consistent});
  const emptyResults=await Promise.allSettled([blank.restore(empty()),blank.restore(empty())]);
  assert.equal(emptyResults.filter(r=>r.status==='fulfilled').length,1);
  assert.equal(emptyResults.find(r=>r.status==='rejected').reason.code,'revision_conflict');
});

test('cancelled or incomplete restore has no partial state and does not reserve the repository forever',async()=>{
  const entered=deferred(),release=deferred(),controller=new AbortController();
  const repo=new BucketRepository({consistency:async ir=>{entered.resolve();await release.promise;return consistent(ir);}});
  const restoring=repo.restore(await saved(),{signal:controller.signal});await entered.promise;controller.abort();release.resolve();
  await assert.rejects(restoring,{code:'cancelled'});assert.deepEqual(repo.export(),empty());
  await repo.create({id:'B',name:'B',owner:'owner'});assert.equal(repo.get('B').id,'B');
  const invalid=new BucketRepository({consistency:async ir=>({...await consistent(ir),stopReason:'solver_unknown'})});
  await assert.rejects(invalid.restore(await saved()),/fresh consistency/);assert.deepEqual(invalid.export(),empty());
  const mutated=await saved();mutated.versions[0].name='Changed';
  await assert.rejects(invalid.restore(mutated),/digest mismatch/);assert.deepEqual(invalid.export(),empty());
});

test('successful restore retains its own immutable input snapshot',async()=>{
  const entered=deferred(),release=deferred(),workspace=await saved(),original=structuredClone(workspace);
  const repo=new BucketRepository({consistency:async ir=>{entered.resolve();await release.promise;return consistent(ir);}});
  const restoring=repo.restore(workspace);await entered.promise;workspace.versions[0].name='Changed';workspace.heads=[];release.resolve();await restoring;
  assert.equal(repo.get('A').name,'A');assert.deepEqual(repo.export(),original);
});

test('workspace downloads share restore structural and exact UTF-8 byte limits',()=>{
  const workspace={format:'wmt.paper-workspace/1',bucketWorkspace:empty(),submission:null};
  assert.deepEqual(parseWorkspace(serializeWorkspace(workspace)),workspace);
  const tooMany={...workspace,bucketWorkspace:{...empty(),heads:Array.from({length:33},(_,i)=>({id:String(i)}))}};
  assert.throws(()=>serializeWorkspace(tooMany),{code:'resource_limit'});
  assert.throws(()=>validateWorkspaceShape({...empty(),extensionReceipts:Array(257).fill({})}),{code:'resource_limit'});
  workspace.submission={padding:''};
  const overhead=new TextEncoder().encode(serializeWorkspace(workspace)).length;
  const remaining=WORKSPACE_MAX_BYTES-overhead;
  workspace.submission.padding='é'.repeat(Math.floor(remaining/2))+'x'.repeat(remaining%2);
  const exact=serializeWorkspace(workspace);assert.equal(new TextEncoder().encode(exact).byteLength,WORKSPACE_MAX_BYTES);
  assert.equal(parseWorkspace(exact).submission.padding,workspace.submission.padding);
  workspace.submission.padding+='x';assert.throws(()=>serializeWorkspace(workspace),{code:'resource_limit'});
  assert.throws(()=>parseWorkspace(exact+' '),{code:'resource_limit'});
});

test('workspace extractor registry uses installed implementations and rejects unknown policies',()=>{
  assert.deepEqual(installedExtractionOptions({extraction:{policy:EXTRACTION_POLICY}}),{});
  const options=installedExtractionOptions({extraction:{policy:PROOF_CANDIDATE_POLICY}});
  assert.equal(options.claimExtractor.id,PROOF_CANDIDATE_POLICY);assert.equal(typeof options.claimExtractor.select,'function');
  assert.throws(()=>installedExtractionOptions({extraction:{policy:'uninstalled:code'}}),{code:'unsupported'});
});

test('unchanged restored submissions re-export their validated source representation without duplicating large evidence',async()=>{
  const proof={id:'large-attachment',assets:[{base64:'A'.repeat(8000000)}]};
  const receipt={proofId:proof.id,result:{status:'checked',reason:'r'.repeat(25000000)}};
  const original={format:'wmt.paper-submission/1',review:{irDigest:'original'},proofs:[proof],proofReceipts:[receipt]};
  const fresh={...structuredClone(original),review:null,proofReceipts:[],restoredEvidence:{proofs:[structuredClone(proof)],proofReceipts:[structuredClone(receipt)]}};
  const workspace={format:'wmt.paper-workspace/1',bucketWorkspace:empty(),submission:fresh};
  assert.throws(()=>serializeWorkspace(workspace),{code:'resource_limit'});
  rememberRestoredSubmission(fresh,original);
  original.proofReceipts[0].result.reason='mutated by caller'; // remembered source is immutable
  const serialized=serializeWorkspace(workspace),reopened=parseWorkspace(serialized);
  assert(new TextEncoder().encode(serialized).length<WORKSPACE_MAX_BYTES);
  assert.equal(reopened.submission.proofs[0].assets[0].base64.length,8000000);
  assert.equal(reopened.submission.proofReceipts[0].result.reason.length,25000000);
  workspace.bucketWorkspace=await saved('new-head');
  assert.equal(parseWorkspace(serializeWorkspace(workspace)).bucketWorkspace.heads[0].id,'new-head');
  fresh.review={irDigest:'new-review'};
  assert.throws(()=>serializeWorkspace(workspace),{code:'resource_limit'},'review changes invalidate compact old representation');
  fresh.review=null;fresh.proofs[0].id='edited-artifact';
  assert.throws(()=>serializeWorkspace(workspace),{code:'resource_limit'},'in-place evidence edits invalidate old representation');
});
