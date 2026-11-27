import {closed,requireThat,clone,canonical,digest} from './hash.mjs';
import {makeProposal,reviewProposal} from './claims.mjs';
import {validateProof} from './proofs.mjs';

const FORMAT='wmt.evidence-history-entry/1';
const MAX_ENTRIES=32,MAX_BYTES=18000000;
function budget(history){
  requireThat(Array.isArray(history)&&history.length<=MAX_ENTRIES,'Evidence history exceeds its 32-entry limit.','resource_limit');
  requireThat(new TextEncoder().encode(canonical(history)).byteLength<=MAX_BYTES,'Evidence history exceeds its 18 MB limit.','resource_limit');
}

// These hashes check integrity and original bindings, not authority. Historical
// receipts are never fed to live proof checking or bucket admission.
export async function validateEvidenceHistory(submission,history=submission.evidenceHistory??[]){
  budget(history);const entries=new Map();
  for(const entry of history){
    closed(entry,['format','id','documentHash','proposal','review','proofs','proofReceipts'],'evidence history entry');
    const {id,...payload}=entry;
    requireThat(entry.format===FORMAT&&id==='evidence_'+await digest('evidence-history',payload),'Historical evidence digest mismatch.','binding_mismatch');
    requireThat(entry.documentHash===submission.document.sha256&&entry.documentHash===submission.extraction.documentHash,'Historical evidence belongs to another paper.','binding_mismatch');
    if(entry.proposal!==null){
      const proposal=await makeProposal(submission.extraction,entry.proposal);
      requireThat(canonical(proposal)===canonical(entry.proposal),'Historical proposal binding changed.','binding_mismatch');
    }
    if(entry.review!==null){
      closed(entry.review,['format','actorId','proposalDigest','sourceClaimIds','ir','irDigest','reviewedAt','boundary'],'historical review');
      requireThat(entry.proposal,'Historical review requires its proposal.');
      const review=await reviewProposal(entry.proposal,submission.extraction,entry.review);
      requireThat(entry.review.format===review.format&&review.proposalDigest===entry.review.proposalDigest&&review.irDigest===entry.review.irDigest&&canonical(review.ir)===canonical(entry.review.ir),'Historical review binding changed.','binding_mismatch');
    }
    requireThat(Array.isArray(entry.proofs)&&entry.proofs.length<=16&&Array.isArray(entry.proofReceipts)&&entry.proofReceipts.length<=16,'Invalid historical artifacts/receipts.','resource_limit');
    const proofs=new Map();
    for(const proof of entry.proofs){await validateProof(proof);proofs.set(await digest('proof',proof),proof);}
    for(const receipt of entry.proofReceipts){
      closed(receipt,['format','id','proofId','proofDigest','binding','checker','result','boundary','checkedAt'],'historical proof receipt');
      const {id:receiptId,...receiptPayload}=receipt,proof=proofs.get(receipt.proofDigest);
      requireThat(receipt.format==='wmt.proof-receipt/1'&&receiptId==='proof_receipt_'+await digest('proof-receipt',receiptPayload),'Historical receipt digest mismatch.','binding_mismatch');
      requireThat(proof&&proof.id===receipt.proofId&&canonical(proof.binding)===canonical(receipt.binding),'Historical receipt has no matching artifact.','binding_mismatch');
      requireThat(['checked','failed','unsupported','not_checked'].includes(receipt.result?.status),'Invalid historical proof status.');
    }
    // Display IDs can be reused across revisions. Deduplicate full snapshots.
    entries.set(id,clone(entry));
  }
  return [...entries.values()];
}

export async function archiveEvidence(submission){
  const history=await validateEvidenceHistory(submission);
  if(submission.proofs.length||submission.proofReceipts.length){
    const payload={format:FORMAT,documentHash:submission.document.sha256,proposal:clone(submission.proposal),review:clone(submission.review),proofs:clone(submission.proofs),proofReceipts:clone(submission.proofReceipts)};
    const entry={...payload,id:'evidence_'+await digest('evidence-history',payload)};
    if(!history.some(e=>e.id===entry.id))history.push(entry);
  }
  return validateEvidenceHistory(submission,history);
}
