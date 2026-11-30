import {test} from 'node:test';
import assert from 'node:assert/strict';
import {demoPaper,client} from './helpers.mjs';
import {archiveEvidence,validateEvidenceHistory} from '../evidence-history.mjs';
import {createKernelRequest,runPaperKernel,kernelObservationIR,prepareKernelObservation,reviewKernelObservation,submitKernelObservation,BucketRepository,clone,restoreSubmission,exportSidecar,digest,makeEntailmentProof,verifySubmissionProofs,controlledParser} from '../index.mjs';

const kernel={format:'wmt.kernel/1',id:'test:history',revision:'1',executorId:'test:history',language:'test',interface:'test/1',source:'threshold(inputs)',libraries:[]};
async function observe(paper,revision,executors){
  const request=await createKernelRequest(paper,{kernel:{...kernel,revision},inputs:{minimum:80},claimIds:[paper.review.ir.claims[0].id]});
  const run=await runPaperKernel(paper,request,{executors}),ir=await kernelObservationIR(request,run);
  return reviewKernelObservation(await prepareKernelObservation(paper,request,run,{ir,sourceClaimId:paper.proposal.mappings[0].sourceClaimId}),{actorId:'person:test'});
}
async function checkedPaper(){
  let paper=await demoPaper();const ids=paper.review.ir.claims.map(c=>c.id);
  paper.proofs=[await makeEntailmentProof(paper,{id:'proof:bird',targetClaimId:ids[3],premiseClaimIds:[ids[0],ids[2]]})];
  paper=await verifySubmissionProofs(paper,client);assert.equal(paper.proofReceipts[0].result.status,'checked');return paper;
}
const workspaceFrom=sidecar=>{
  const heads=new Map();for(const b of sidecar.buckets)if(!heads.has(b.id)||heads.get(b.id).version<b.version)heads.set(b.id,{id:b.id,version:b.version,digest:b.digest});
  return {format:'wmt.bucket-workspace/1',heads:[...heads.values()],versions:sidecar.buckets,receipts:sidecar.bucketReceipts,extensionReceipts:sidecar.extensionReceipts};
};

test('successive kernels preserve bound proof history, replay only the current computation and restore without authority',async()=>{
  const paper=await checkedPaper(),repo=new BucketRepository(client);let runs=0;
  const executors=new Map([[kernel.executorId,{id:kernel.executorId,revision:'1',execute:async()=>{runs++;return true;}}]]);
  const initial=await repo.create({id:'history',name:'History',owner:'person:test'});
  await repo.create({id:'unrelated',name:'Unrelated',owner:'person:test'});
  const firstDraft=await observe(paper,'1',executors);
  const admit=(draft,bucket,key)=>submitKernelObservation({draft,repository:repo,bucketId:bucket.id,expectedVersion:bucket.version,expectedDigest:bucket.digest,actorId:bucket.owner,idempotencyKey:key,executors});
  const first=await admit(firstDraft,initial,'first');
  assert.equal(first.bucket.version,2);assert.equal(runs,2);
  const firstSidecar=clone(exportSidecar(first.submission,{bucketReceipts:[first.receipt],buckets:repo.export().versions}));
  const second=await admit(await observe(first.submission,'2',executors),first.bucket,'second');
  assert.equal(second.bucket.version,3);assert.equal(runs,4); // each authored run + its replay, never the old kernels
  assert.deepEqual(exportSidecar(first.submission,{bucketReceipts:[first.receipt],buckets:repo.export().versions}),firstSidecar);
  const history=second.submission.evidenceHistory;
  assert.equal(history.length,2);
  assert.deepEqual(history[0].proofs,paper.proofs);assert.deepEqual(history[0].proofReceipts,paper.proofReceipts);
  assert.deepEqual(history[1].proofs,first.submission.proofs);assert.deepEqual(history[1].proofReceipts,first.submission.proofReceipts);
  assert.deepEqual(history[1].review,first.submission.review);
  assert.equal(second.submission.proofs.length,1);assert.equal(second.submission.proofReceipts[0].result.status,'checked');
  const sidecar=clone(exportSidecar(second.submission,{bucketReceipts:[second.receipt],buckets:repo.export().versions}));
  assert.deepEqual(sidecar.buckets.map(b=>b.version),[1,2,3]);assert(sidecar.buckets.every(b=>b.id==='history'));
  const restored=await restoreSubmission(sidecar.submission,client);
  assert.equal(restored.review,null);assert.deepEqual(restored.proofReceipts,[]);assert.equal(restored.evidenceHistory.length,3);assert.equal(runs,4);
  assert.deepEqual(restored.evidenceHistory.at(-1).proofReceipts,second.submission.proofReceipts);
  const twice=await restoreSubmission(restored,client);assert.deepEqual(twice.evidenceHistory,restored.evidenceHistory);
  const restoredRepo=new BucketRepository(client);await restoredRepo.restore(workspaceFrom(sidecar));
  assert.equal(restoredRepo.get('history').version,3);assert.throws(()=>restoredRepo.receipt(second.receipt.id),/not found/);
  await assert.rejects(restoredRepo.submit('history',{submission:restored,actorId:'person:test',expectedVersion:3,expectedDigest:second.bucket.digest,idempotencyKey:'history-is-not-review'}),/review/i);
  assert.equal(runs,4);
});

test('old submissions without history restore; archived snapshots deduplicate by digest, not display proof ID',async()=>{
  const old=await demoPaper();assert.equal(old.evidenceHistory,undefined);
  assert.deepEqual((await restoreSubmission(old,client)).evidenceHistory,[]);
  const paper=await checkedPaper();const history=await archiveEvidence(paper);
  assert.deepEqual(await archiveEvidence({...paper,evidenceHistory:history}),history);
  const changed=clone(paper);changed.proofs[0].evidence.premiseClaimIds=[];changed.proofReceipts=[];
  const next=await archiveEvidence({...changed,evidenceHistory:history});assert.equal(next.length,2);
  assert.equal(next[0].proofs[0].id,next[1].proofs[0].id);assert.notEqual(next[0].id,next[1].id);
  assert.deepEqual(next[1].proofReceipts,[]);
});

test('history rejects tampered/foreign artifacts, orphaned receipts and budgets without silently dropping evidence',async()=>{
  const paper=await checkedPaper(),history=await archiveEvidence(paper);
  const seal=async entry=>{const {id,...payload}=entry;entry.id='evidence_'+await digest('evidence-history',payload);};
  const tampered=clone(history);tampered[0].proofs[0].evidence.premiseClaimIds=[];
  await assert.rejects(validateEvidenceHistory(paper,tampered),/digest/);
  await seal(tampered[0]);await assert.rejects(validateEvidenceHistory(paper,tampered),/matching artifact/);
  const foreign=clone(history);foreign[0].documentHash='0'.repeat(64);await seal(foreign[0]);
  await assert.rejects(validateEvidenceHistory(paper,foreign),/another paper/);
  const wrongReview=clone(history);wrongReview[0].review.ir.claims=[];await seal(wrongReview[0]);
  await assert.rejects(validateEvidenceHistory(paper,wrongReview),/review binding/);
  await assert.rejects(validateEvidenceHistory(paper,Array(33).fill(history[0])),/32-entry/);
  const big=clone(history);big[0].proofs[0].evidence.padding='x'.repeat(18000001);
  await assert.rejects(validateEvidenceHistory(paper,big),/18 MB/);
  const noBinding=clone(paper);noBinding.proofs[0].binding=null;noBinding.proofReceipts=[];
  assert.equal((await archiveEvidence(noBinding))[0].proofs[0].binding,null);
});

test('exact admission sidecars retain cross-bucket ancestry and exclude later heads and unrelated buckets',async()=>{
  const paper=await demoPaper(),repo=new BucketRepository(client),owner='person:test';
  const ir=await controlledParser()({id:'c_opposite',statement:'Tweety is not a bird.'});
  const parent=await repo.create({id:'parent',name:'Parent',owner,ir});
  await repo.create({id:'private-unrelated',name:'Unrelated',owner});
  const conflict=await repo.submit(parent.id,{submission:paper,actorId:owner,expectedVersion:1,expectedDigest:parent.digest,idempotencyKey:'conflict'});
  const keepIds=conflict.receipt.analysis.positions.find(p=>!p.keep.includes('c_opposite')).keep;
  const fork=await repo.fork(parent.id,{receiptId:conflict.receipt.id,keepIds,newId:'child',name:'Child',actorId:owner,expectedVersion:1,expectedDigest:parent.digest});
  const result=await repo.submit(fork.id,{submission:paper,actorId:owner,expectedVersion:1,expectedDigest:fork.digest,idempotencyKey:'child'});
  const sidecar=clone(exportSidecar(result.submission??paper,{bucketReceipts:[result.receipt],buckets:repo.export().versions}));
  assert.deepEqual(sidecar.buckets.map(b=>b.id),['parent','child']);
  assert.equal(sidecar.buckets[1].parent.digest,parent.digest);
  const restored=new BucketRepository(client);await restored.restore(workspaceFrom(sidecar));
  assert.equal(restored.get('child').digest,fork.digest);assert.throws(()=>restored.receipt(result.receipt.id),/not found/);
  // A later unrelated head must not change the previously captured bundle.
  const serialized=JSON.stringify(sidecar);await repo.create({id:'later',name:'Later',owner});
  assert.equal(JSON.stringify(sidecar),serialized);
});
