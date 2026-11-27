import {requireThat,isObject,clone,canonical} from '../sdk/hash.mjs';
import {validateWorkspaceShape} from '../sdk/buckets.mjs';
import {EXTRACTION_POLICY} from '../sdk/pdf.mjs';
import {PROOF_CANDIDATE_POLICY,selectProofSpans} from '../sdk/proof-candidates.mjs';
import {validateCurrentProofShape} from '../sdk/proofs.mjs';

export const WORKSPACE_MAX_BYTES=34000000;
const restoredSnapshots=new WeakMap();
// Only the staged restore path calls this after source/evidence validation.
// Preserve the already valid persisted representation while the restored
// submission is untouched, avoiding duplicated large historical attachments.
// This is an export optimization, never a source of live review/check status.
export function rememberRestoredSubmission(fresh,saved) {
  requireThat(fresh?.review===null && Array.isArray(fresh.proofReceipts) && fresh.proofReceipts.length===0,'Remember only a restored submission with cleared live authority.');
  restoredSnapshots.set(fresh,{saved:clone(saved),fingerprint:canonical(fresh)});
}
const extractors=new Map([
  [EXTRACTION_POLICY,null],
  [PROOF_CANDIDATE_POLICY,{id:PROOF_CANDIDATE_POLICY,select:selectProofSpans}]
]);
export function installedExtractionOptions(submission) {
  const policy=submission?.extraction?.policy;
  requireThat(extractors.has(policy),`Extraction policy ${String(policy)} is not installed. Open this workspace in a host with that extractor; imported code will not be executed.`,'unsupported');
  const extractor=extractors.get(policy);
  return extractor?{claimExtractor:extractor}:{};
}
function shape(workspace) {
  requireThat(isObject(workspace) && workspace.format==='wmt.paper-workspace/1' && (workspace.submission===null || isObject(workspace.submission)),'Expected a paper workspace with its submission or null.');
  validateWorkspaceShape(workspace.bucketWorkspace);
  if(workspace.submission?.proofs!==undefined)validateCurrentProofShape(workspace.submission.proofs);
  return workspace;
}
export function serializeWorkspace(workspace) {
  shape(workspace);
  const remembered=workspace.submission&&restoredSnapshots.get(workspace.submission);
  const submission=remembered&&canonical(workspace.submission)===remembered.fingerprint?remembered.saved:workspace.submission;
  const serialized=JSON.stringify({...workspace,submission});
  requireThat(new TextEncoder().encode(serialized).byteLength<=WORKSPACE_MAX_BYTES,'Workspace exceeds the 34 MB download/import limit. No download was created.','resource_limit');
  return serialized;
}
export function parseWorkspace(serialized) {
  requireThat(typeof serialized==='string' && new TextEncoder().encode(serialized).byteLength<=WORKSPACE_MAX_BYTES,'Choose a workspace JSON at most 34 MB.','resource_limit');
  return shape(JSON.parse(serialized));
}
