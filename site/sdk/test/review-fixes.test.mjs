import {test} from 'node:test';
import assert from 'node:assert/strict';
import {demoPaper,client} from './helpers.mjs';
import {clone,canonical,digest,attachCheckedProof,checkProof,makeWitnessProof,verifySubmissionProofs,restoreSubmission,reviewSubmission,makeEntailmentProof,currentProofReceipt,validateCurrentProofs,createKernelRequest,runPaperKernel,prepareKernelObservation,kernelObservationIR,reviewKernelObservation,submitKernelObservation,BucketRepository} from '../index.mjs';
import {archiveEvidence,validateEvidenceHistory} from '../evidence-history.mjs';
import {serializeWorkspace,parseWorkspace,rememberRestoredSubmission} from '../../papers/workspace.mjs';
const seal=async(value,prefix,domain)=>{const {id,...payload}=value;value.id=prefix+await digest(domain,payload);return value;};
async function checked(){
 const p=await demoPaper(),ids=p.review.ir.claims.map(c=>c.id);
 p.proofs=[await makeEntailmentProof(p,{id:'proof:original',targetClaimId:ids[3],premiseClaimIds:[ids[0],ids[2]]})];
 return verifySubmissionProofs(p,client);
}
const workspace=submission=>({format:'wmt.paper-workspace/1',submission,bucketWorkspace:{format:'wmt.bucket-workspace/1',heads:[],versions:[],receipts:[],extensionReceipts:[]}});

test('current artifacts reject duplicate IDs and cannot borrow another artifact receipt',async()=>{
 const p=await checked(),different=clone(p.proofs[0]);different.evidence.premiseClaimIds=[];
 assert.equal((await currentProofReceipt(p,p.proofs[0])).result.status,'checked');
 assert.equal(await currentProofReceipt(p,different),null);
 await assert.rejects(validateCurrentProofs([p.proofs[0],different]),/Duplicate current/);
 const tooMany={...p,proofs:Array.from({length:17},(_,i)=>({...p.proofs[0],id:'extra:'+i}))};
 assert.throws(()=>serializeWorkspace(workspace(tooMany)),/Proof artifacts exceed/);
 await assert.rejects(verifySubmissionProofs({...p,proofs:[p.proofs[0],different]},client),/Duplicate current/);
 await assert.rejects(restoreSubmission({...p,proofs:[p.proofs[0],different]},client),/Duplicate current/);
 const edited=clone(p);edited.review.irDigest='0'.repeat(64);
 assert.equal(await currentProofReceipt(edited,edited.proofs[0]),null);
});

test('historical checked receipts must bind the enclosing review and its actual target',async()=>{
 const p=await checked(),q=await reviewSubmission(p,{actorId:'person:test',sourceClaimIds:[p.proposal.mappings[0].sourceClaimId]});
 await assert.rejects(archiveEvidence({...q,proofReceipts:p.proofReceipts}),/enclosing review/);
 const history=await archiveEvidence(p),bad=clone(history);
 bad[0].proofs[0].evidence.targetClaimId='missing';
 bad[0].proofReceipts[0].proofDigest=await digest('proof',bad[0].proofs[0]);
 await seal(bad[0].proofReceipts[0],'proof_receipt_','proof-receipt');await seal(bad[0],'evidence_','evidence-history');
 await assert.rejects(validateEvidenceHistory(p,bad),/target binding/);
});

test('full legacy archive restores to one terminal slot, reopens, and stops kernels before execution',async()=>{
 const p=await checked();let history=[];
 for(let i=0;i<32;i++){
   const old={...p,proofs:[{...p.proofs[0],id:'old:'+i}],proofReceipts:[],evidenceHistory:history};
   history=await archiveEvidence(old);
 }
 p.evidenceHistory=history;
 const fresh=await restoreSubmission(p,client);
 assert.equal(fresh.evidenceHistory.length,32);assert(fresh.restoredEvidence);assert.equal(fresh.review,null);assert.deepEqual(fresh.proofReceipts,[]);
 assert.deepEqual(fresh.proofs,p.proofs);
 const again=await restoreSubmission(fresh,client);assert.deepEqual(again.restoredEvidence,fresh.restoredEvidence);
 const reviewed=await reviewSubmission(fresh,{actorId:'person:test',sourceClaimIds:p.review.sourceClaimIds});
 const witness=await makeWitnessProof(reviewed,{id:'fresh:witness',targetClaimId:p.proofs[0].binding.claimIds[0]});
 const witnessReceipt=await checkProof(witness,reviewed,client);
 assert.equal(witnessReceipt.result.status,'checked');
 const prior=canonical(reviewed);
 await assert.rejects(attachCheckedProof(reviewed,witness,witnessReceipt),/32-entry/);
 assert.equal(canonical(reviewed),prior);
 const emptySlot={...reviewed,evidenceHistory:[]};delete emptySlot.restoredEvidence;
 const attached=await attachCheckedProof(emptySlot,witness,witnessReceipt);
 assert.equal(attached.proofs.length,2);assert.equal((await currentProofReceipt(attached,witness)).result.status,'checked');
 const kernel={format:'wmt.kernel/1',id:'budget',revision:'1',executorId:'budget',language:'host',interface:'test/1',source:'true',libraries:[]};
 const request=await createKernelRequest(reviewed,{kernel,inputs:{},claimIds:[reviewed.review.ir.claims[0].id]});
 const repo=new BucketRepository(client),b=await repo.create({id:'budget',name:'Budget',owner:'person:test'});let calls=0;
 await assert.rejects(runPaperKernel(reviewed,request,{executors:new Map([['budget',{id:'budget',revision:'1',execute:()=>{calls++;return true;}}]])}),/32-entry/);
 assert.equal(calls,0);assert.equal(repo.get(b.id).digest,b.digest);
 rememberRestoredSubmission(fresh,p);
 const serialized=serializeWorkspace(workspace(fresh));
 const reloaded=await restoreSubmission(parseWorkspace(serialized).submission,client);
 assert.deepEqual(reloaded.restoredEvidence,fresh.restoredEvidence);assert.deepEqual(reloaded.proofReceipts,[]);
});

test('legacy large attachment plus 25 MB receipt reopens and re-exports without duplication or authority',async()=>{
 const p=await checked();
 const bytes=new Uint8Array(4500000).fill(65);
 const {sha256,encodeBase64}=await import('../index.mjs');
 // Existing asset limit is 2 MB per asset; three independent assets stay legal.
 p.proofs[0].assets=[];
 for(let i=0;i<3;i++){const part=bytes.slice(i*1500000,(i+1)*1500000);p.proofs[0].assets.push({fileName:'large-'+i,mediaType:'application/octet-stream',base64:encodeBase64(part),sha256:await sha256(part)});}
 p.proofReceipts[0].proofDigest=await digest('proof',p.proofs[0]);
 p.proofReceipts[0].result.legacyDetail='x'.repeat(25000000);
 await seal(p.proofReceipts[0],'proof_receipt_','proof-receipt');
 const saved=serializeWorkspace(workspace(p));assert(new TextEncoder().encode(saved).length<34000000);
 const restored=await restoreSubmission(p,client);assert(restored.restoredEvidence);
 assert.deepEqual(restored.proofs,p.proofs);assert.deepEqual(restored.proofReceipts,[]);assert.equal(restored.review,null);
 rememberRestoredSubmission(restored,p);
 const roundtrip=serializeWorkspace(workspace(restored));assert.equal(roundtrip,saved);
 const twice=await restoreSubmission(parseWorkspace(roundtrip).submission,client);
 assert.equal(twice.restoredEvidence.id,restored.restoredEvidence.id);assert.equal(twice.review,null);assert.deepEqual(twice.proofReceipts,[]);
});

test('history byte limit counts UTF-8 and accepts its exact boundary',async()=>{
 const p=await checked(),entry=(await archiveEvidence(p))[0];
 entry.proofReceipts[0].result.legacyDetail='';
 const remaining=18000000-new TextEncoder().encode(canonical([entry])).byteLength;
 entry.proofReceipts[0].result.legacyDetail='é'.repeat(Math.floor(remaining/2))+(remaining%2?'x':'');
 await seal(entry.proofReceipts[0],'proof_receipt_','proof-receipt');await seal(entry,'evidence_','evidence-history');
 assert.equal(new TextEncoder().encode(canonical([entry])).byteLength,18000000);
 await validateEvidenceHistory(p,[entry]);
 entry.proofReceipts[0].result.legacyDetail+='x';
 await assert.rejects(validateEvidenceHistory(p,[entry]),/18 MB/);
});

test('new oversized checker receipts fail explicitly without altering the submission',async()=>{
 const p=await checked();p.proofs[0].kind='large-checker';p.proofReceipts=[];
 const before=canonical(p);
 await assert.rejects(verifySubmissionProofs(p,client,{verifiers:new Map([['large-checker',{id:'test',revision:'1',verify:async()=>({status:'checked',reason:'large',inputDigest:p.review.irDigest,padding:'x'.repeat(18000001)})}]])}),/18 MB/);
 assert.equal(canonical(p),before);
});

test('resealed observation drafts cannot drop earlier evidence before replay',async()=>{
 const p=await checked(),kernel={format:'wmt.kernel/1',id:'history',revision:'1',executorId:'history',language:'host',interface:'test/1',source:'true',libraries:[]};
 let calls=0;const executors=new Map([['history',{id:'history',revision:'1',execute:()=>{calls++;return true;}}]]);
 const request=await createKernelRequest(p,{kernel,inputs:{},claimIds:[p.review.ir.claims[0].id]});
 const run=await runPaperKernel(p,request,{executors});
 const draft=await reviewKernelObservation(await prepareKernelObservation(p,request,run,{ir:await kernelObservationIR(request,run),sourceClaimId:p.proposal.mappings[0].sourceClaimId}),{actorId:'person:test'});
 draft.submission.evidenceHistory=[];
 const {digest:old,format,...payload}=draft;draft.digest=await digest(format,payload);
 const repo=new BucketRepository(client),b=await repo.create({id:'tampered',name:'Tampered',owner:'person:test'});
 await assert.rejects(submitKernelObservation({draft,repository:repo,bucketId:b.id,expectedVersion:1,expectedDigest:b.digest,actorId:'person:test',idempotencyKey:'drop',executors}),/history changed/);
 assert.equal(calls,1);assert.equal(repo.get(b.id).version,1);
});
