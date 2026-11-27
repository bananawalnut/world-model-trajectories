import {requireThat,clone,digest,text,isoNow,sha256,canonical,utf8Bytes} from './hash.mjs';
import {extractClaims,EXTRACTION_POLICY} from './pdf.mjs';
import {encodeBase64,decodeBase64,formalizeClaims,makeProposal,reviewProposal} from './claims.mjs';
import {checkProof,validateCurrentProofs,currentProofReceipt} from './proofs.mjs';
import {foldRestoredEvidence,restoreEvidence} from './evidence-history.mjs';
export async function createSubmission({bytes,fileName='paper.pdf',title,authors,rfcRef=null,publicationRef=null,proofs=[]},client,options={}) {
  requireThat(Array.isArray(authors) && authors.length>0 && authors.length<=30,'At least one author is required.');authors.forEach(a=>text(a,'Author name',200));
  for(const [label,value] of Object.entries({rfcRef,publicationRef}))if(value!==null)text(value,label,500);
  requireThat(Array.isArray(proofs) && proofs.length<=16,'Limit a submission to 16 proof artifacts.');
  requireThat(utf8Bytes(proofs)<=18000000,'Submission proof artifacts exceed the byte budget.','resource_limit');
  const source=new Uint8Array(bytes),document=await client.extract(source,fileName,options);
  requireThat(document.format==='wmt.pdf-document/1',document.message??'PDF extraction failed.',document.stopReason??'extraction_error');
  requireThat(document.sha256===await sha256(source),'Extraction source checksum mismatch.','binding_mismatch');
  const extraction=await extractClaims(document,options.claimExtractor?{policy:options.claimExtractor.id,selectCandidates:options.claimExtractor.select}:{});
  await validateCurrentProofs(proofs);
  const metadata={title:text(title,'Paper title',500),authors:clone(authors),rfcRef,publicationRef,documentHash:document.sha256};
  return {format:'wmt.paper-submission/1',id:'paper_'+await digest('submission',metadata),...metadata,document,extraction,
    source:{fileName,mediaType:'application/pdf',sha256:document.sha256,base64:encodeBase64(source)},
    proposal:null,review:null,proofs:clone(proofs),proofReceipts:[],createdAt:isoNow()};
}
// Recompute the content-addressed paper ID so an edited id/title/authors/refs
// cannot be attributed to receipts.
export async function verifySubmissionIdentity(submission){
  const s=submission??{};
  const metadata={title:s.title,authors:s.authors,rfcRef:s.rfcRef??null,publicationRef:s.publicationRef??null,documentHash:s.documentHash};
  requireThat(typeof s.id==='string' && s.document?.sha256===s.documentHash && s.source?.sha256===s.documentHash && s.id==='paper_'+await digest('submission',metadata),'Paper ID does not match its title, authors, references and source.','binding_mismatch');
}
export async function formalizeSubmission(submission,options={}) {
  const proposal=options.ir?await makeProposal(submission.extraction,options):await formalizeClaims(submission.extraction,options);
  return {...clone(submission),proposal,review:null,proofReceipts:[]};
}
export async function reviewSubmission(submission,options) {
  requireThat(submission.proposal,'Formalize the candidate claims first.');
  const review=await reviewProposal(submission.proposal,submission.extraction,options);
  return {...clone(submission),review,proofReceipts:[]};
}
export async function verifySubmissionProofs(submission,client,options={}) {
  submission=clone(submission);
  await validateCurrentProofs(submission.proofs);
  const evidenceHistory=await foldRestoredEvidence(submission);
  const receipts=[];
  for(const proof of submission.proofs)receipts.push(await checkProof(proof,submission,client,options));
  requireThat(new TextEncoder().encode(canonical(receipts)).byteLength<=18000000,'New proof receipts exceed the 18 MB UTF-8 budget.','resource_limit');
  const next={...submission,evidenceHistory,proofReceipts:receipts};delete next.restoredEvidence;return next;
}
export async function attachCheckedProof(submission,proof,receipt){
  const next=clone(submission),artifact=clone(proof),result=clone(receipt);
  const history=await foldRestoredEvidence(next);
  next.proofs=[...next.proofs,artifact];await validateCurrentProofs(next.proofs);
  next.proofReceipts=[...next.proofReceipts,result];
  requireThat(new TextEncoder().encode(canonical(next.proofReceipts)).byteLength<=18000000,'New proof receipts exceed the 18 MB UTF-8 budget.','resource_limit');
  requireThat((await currentProofReceipt(next,artifact))?.result.status==='checked','Attach a checked receipt for this exact artifact and current review.','binding_mismatch');
  next.evidenceHistory=history;delete next.restoredEvidence;return next;
}
export async function restoreSubmission(saved,client,options={}) {
  requireThat(saved?.format==='wmt.paper-submission/1' && saved.source?.mediaType==='application/pdf','Expected a saved paper submission.');
  saved=clone(saved);
  requireThat(saved.extraction?.policy===(options.claimExtractor?.id??EXTRACTION_POLICY),'Install and select the saved extraction policy before restoring this paper.','unsupported');
  let fresh=await createSubmission({bytes:decodeBase64(saved.source.base64),fileName:saved.source.fileName,title:saved.title,
    authors:saved.authors,rfcRef:saved.rfcRef,publicationRef:saved.publicationRef,proofs:saved.proofs},client,options);
  requireThat(fresh.id===saved.id && fresh.document.sha256===saved.source.sha256,'Saved paper source/metadata checksum mismatch.');
  requireThat(canonical(fresh.extraction)===canonical(saved.extraction),'Saved extraction identity changed; source claims cannot be rebound.','binding_mismatch');
  if(saved.proposal)fresh=await formalizeSubmission(fresh,saved.proposal);
  // Preserve saved verdicts as history, never as fresh authorization. Validate
  // against the re-extracted source without invoking an installed executor.
  const historical={...saved,document:fresh.document,extraction:fresh.extraction};
  Object.assign(fresh,await restoreEvidence(historical));
  return fresh; // Re-extracted, with no current review or proof-check verdict.
}
