import {mountReasoningPanel} from './reasoning-panel.mjs';
import {mountPaperKernels,paperKernelVerifiers} from './kernel-panel.mjs';
import {createKernelExampleSubmission} from './kernel-example.mjs';
const kernelState={};
const reasoningState={};
import {selectProofSpans,PROOF_CANDIDATE_POLICY,buildCandidateReview,effectiveCandidateRole} from '../sdk/proof-candidates.mjs';
import {mountCandidateReview,restoreCandidateFeedback} from './candidate-review.mjs';
import {renderMathText} from './math-text.mjs';
import {createWorkerClient,BucketRepository,createSubmission,formalizeSubmission,reviewSubmission,restoreSubmission,
  controlledParser,DEMO_VOCABULARY,EMPTY_IR,mergeIR,formalizerPrompt,makeEntailmentProof,validateProof,verifySubmissionProofs,
  compareBuckets,exportSidecar,requireThat,clone,KERNEL_PROOF_KIND,currentProofReceipt,validateCurrentProofs,attachCheckedProof,archiveEvidence,canonical} from '../sdk/index.mjs';
import {mountCoherenceView,mountTrajectoryView} from './coherence-view.mjs';
import {WORKSPACE_MAX_BYTES,serializeWorkspace,parseWorkspace,installedExtractionOptions,rememberRestoredSubmission} from './workspace.mjs';

const $=id=>document.getElementById(id),escape=s=>String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const client=createWorkerClient(()=>new Worker(new URL('./worker.js',import.meta.url)));
let candidateReview=null,candidateNotice='',candidateView={order:'review',filter:'all',search:'',page:0};
let repository=new BucketRepository(client),paper=null,rendered=[],receipt=null,busy=false,controller;
function activeBucket(){return $('bucket-select').value?repository.get($('bucket-select').value):null;}
function renderKernels(){mountPaperKernels($('paper-kernels'),{getSubmission:()=>paper,getBucket:activeBucket,getActorId:()=>$('actor-id').value,repository,task,state:kernelState,onResult:async(result,signal)=>{
 paper=result.submission;const meta=await client.request('render',{ir:paper.proposal.ir},{signal});requireThat(Array.isArray(meta.claims),'Could not render the kernel observation.');rendered=meta.claims;renderPaper();receipt=result.receipt;renderBuckets(result.bucket.id);renderReceipt();
}});}
function updateControls() {
  $('formalize-paper').disabled=busy||!paper;$('extract-structured').disabled=busy||!paper;
  $('apply-authored-proposal').disabled=busy||!paper;
  $('build-paper-prompt').disabled=busy||!paper;
  $('confirm-paper-review').disabled=busy||!paper?.proposal?.ir.claims.length||rendered.length!==paper.proposal.ir.claims.length;
  $('submit-to-bucket').disabled=busy||!paper?.review||!$('bucket-select').value;
  $('build-entailment').disabled=busy||!paper?.review;
  $('check-paper-proofs').disabled=busy||!paper?.proofs.length;
  $('download-paper-sidecar').disabled=busy||!paper;
  $('cancel-paper-operation').disabled=!busy;
  $('cancel-paper-operation').hidden=!busy;
}
async function task(label,fn) {
  if(busy)return;busy=true;controller=new AbortController();$('paper-error').textContent='';$('paper-progress').textContent=label;
  const disabled=[...document.querySelectorAll('button,input,select,textarea')].map(e=>[e,e.disabled]);
  disabled.forEach(([e])=>e.disabled=true);$('cancel-paper-operation').disabled=false;$('cancel-paper-operation').hidden=false;
  try {await fn(controller.signal);}catch(error){$('paper-error').textContent=String(error.message??error);}
  finally {busy=false;disabled.forEach(([e,was])=>{if(e.isConnected)e.disabled=was;});$('paper-progress').textContent='';updateControls();}
}
function clearResult() {
  receipt=null;$('bucket-verdict').dataset.status='not_run';$('bucket-verdict').className='statusbar muted';
  $('bucket-verdict').textContent='No current check — review the paper and submit it to this exact bucket version.';
  $('bucket-positions').replaceChildren();$('bucket-conflicts').replaceChildren();$('bucket-receipt').textContent='';
  $('bucket-coherence').replaceChildren();
}
function renderBuckets(preferred=$('bucket-select').value) {
  const buckets=repository.list();
  $('bucket-select').innerHTML='<option value="">Choose a bucket</option>'+buckets.map(b=>`<option value="${escape(b.id)}">${escape(b.name)} · ${b.scope} · v${b.version}</option>`).join('');
  $('bucket-select').value=buckets.some(b=>b.id===preferred)?preferred:buckets[0]?.id??'';
  const compare=$('bucket-compare').value;
  $('bucket-compare').innerHTML='<option value="">Choose a version to compare</option>'+repository.export().versions.map(b=>`<option value="${escape(JSON.stringify({id:b.id,version:b.version}))}">${escape(b.name)} · v${b.version}</option>`).join('');
  $('bucket-compare').value=compare;renderBucketSummary();updateControls();renderKernels();
}
function renderBucketSummary() {
  mountTrajectoryView($('bucket-trajectories'),{workspace:repository.export(),activeId:$('bucket-select').value,onSelect:version=>{
    $('bucket-select').value=version.id;
    $('bucket-compare').value=JSON.stringify({id:version.id,version:version.version});
    renderBucketSummary();clearResult();updateControls();
  }});
  const b=activeBucket();
  if(!b){$('bucket-summary').innerHTML='<p class="muted">Create a bucket or load the two demo models.</p>';$('bucket-comparison').replaceChildren();return;}
  const versions=repository.export().versions.filter(v=>v.id===b.id);
  $('bucket-summary').innerHTML=`<div class="bucket-snapshot" data-bucket="${escape(b.id)}" data-version="${b.version}"><b>${escape(b.name)}</b> · ${escape(b.scope)} · version ${b.version}<p class="small">Owner: ${escape(b.owner)}${b.rfcRef?' · '+escape(b.rfcRef):''}</p><code>SHA-256 ${escape(b.digest)}</code>${b.parent?`<p class="small">From ${escape(b.parent.id)} @ v${b.parent.version}</p>`:''}<ul>${b.ir.claims.map(c=>`<li>${escape(c.source)}</li>`).join('')||'<li>No assumptions yet.</li>'}</ul><details><summary>${versions.length} immutable version${versions.length===1?'':'s'}</summary>${versions.map(v=>`<p class="small">v${v.version} · ${v.ir.claims.length} claims · ${escape(v.provenance.operation)} · <code>${escape(v.digest.slice(0,16))}</code></p>`).join('')}</details></div>`;
  renderComparison();
}
function renderComparison() {
  const b=activeBucket(),value=$('bucket-compare').value;
  if(!b||!value){$('bucket-comparison').replaceChildren();return;}
  const ref=JSON.parse(value),other=repository.get(ref.id,ref.version),d=compareBuckets(b,other);
  const sources=new Map([...b.ir.claims,...other.ir.claims].map(c=>[c.id,c.source]));
  $('bucket-comparison').innerHTML=`<div class="bucket-snapshot"><b>${escape(b.name)} v${b.version} ↔ ${escape(other.name)} v${other.version}</b><p class="small">Only in the active bucket: ${d.onlyLeft.map(id=>escape(sources.get(id))).join(' · ')||'none'}</p><p class="small">Only in the comparison: ${d.onlyRight.map(id=>escape(sources.get(id))).join(' · ')||'none'}</p><p class="small">Changed claim IDs: ${d.changed.map(escape).join(', ')||'none'}</p></div>`;
}
function renderPaper() {
  renderKernels();
  if(!paper){candidateReview=null;$('structured-review').replaceChildren();$('paper-source-summary').replaceChildren();$('paper-claims').innerHTML='<p class="muted">Load a PDF to extract candidate claims.</p>';$('paper-review-status').textContent='';updateControls();return;}
  const doc=paper.document,reviewed=new Set(paper.review?.sourceClaimIds??[]),mappings=new Map(paper.proposal?.mappings.map(m=>[m.sourceClaimId,m.formalClaimIds])??[]);
  const renders=new Map(rendered.map(c=>[c.id,c.render])),reasons=new Map(paper.proposal?.unsupported.map(u=>[u.sourceClaimId,u.reason])??[]);
  $('paper-source-summary').innerHTML=`<div class="bucket-snapshot"><b>${escape(paper.title)}</b><p class="small">${doc.pageCount} page${doc.pageCount===1?'':'s'} · ${paper.extraction.claims.length} candidate claims · <b>candidate_partial</b></p><code>PDF SHA-256 ${escape(doc.sha256)}</code>${doc.extraction.imageOnlyPages.length?`<p class="small unsupported">OCR required for pages ${doc.extraction.imageOnlyPages.join(', ')}.</p>`:''}</div>`;
  $('paper-claims').innerHTML=paper.extraction.claims.map(c=>{
    const ids=mappings.get(c.id),mapped=!!ids?.length;
    return `<article class="source-claim" data-source-id="${c.id}"><label class="review-line"><input type="checkbox" data-review-source="${c.id}" ${mapped?'':'disabled'} ${reviewed.has(c.id)?'checked':''}><span>Confirm this source → formalization mapping</span></label><blockquote>${renderMathText(c.statement)}</blockquote><div class="locator">Page ${c.locator.page} · text ${c.locator.start}–${c.locator.end} · ${escape(candidateReview?effectiveCandidateRole(candidateReview.entries.find(e=>e.candidateId===c.id)):c.kind)} · source-stated candidate</div>${mapped?ids.map(id=>`<div class="formal-render"><b>WMT reads:</b> ${escape(renders.get(id)??'Awaiting typed rendering…')}</div>`).join(''):`<p class="small unsupported">${escape(reasons.get(c.id)??'Not formalized yet.')}</p>`}<code>${c.id}</code></article>`;
  }).join('')||'<p class="muted">No text-layer claim candidates found. Supply OCR or a source-aware extraction adapter before formalizing.</p>';
  document.querySelectorAll('[data-review-source]').forEach(box=>box.onchange=()=>{paper.review=null;paper.proofReceipts=[];clearResult();renderReview();renderProofs();updateControls();});
  $('prompt-candidate').innerHTML=paper.extraction.claims.map(c=>`<option value="${c.id}">${escape(c.statement.slice(0,100))}</option>`).join('');
  renderReview();renderProofControls();renderProofs();updateControls();if(candidateReview)mountCandidateReview($('structured-review'),{document:paper.document,extraction:paper.extraction,review:candidateReview,view:candidateView,notice:candidateNotice,onChange:r=>{candidateReview=r;},onLocate:c=>{const card=document.querySelector(`[data-source-id="${c.id}"]`);card?.scrollIntoView({block:'start'});}});
}
function renderReview() {
  $('paper-review-status').textContent=paper?.review?`${paper.review.sourceClaimIds.length} source mappings confirmed by ${paper.review.actorId}; ${paper.review.ir.claims.length} formal claims selected. Extraction remains partial.`:'No confirmed formalization subset. Select mappings after reading their WMT renders.';
}
function renderProofControls() {
  const claims=paper?.review?.ir.claims??[];
  $('proof-target').innerHTML=claims.map(c=>`<option value="${c.id}">${escape(c.source)}</option>`).join('');
  if(claims.length)$('proof-target').value=claims.at(-1).id;
  $('proof-premises').innerHTML=claims.map((c,i)=>`<option value="${c.id}" ${i<claims.length-1?'selected':''}>${escape(c.source)}</option>`).join('');
}
let proofRenderVersion=0;
async function renderProofs() {
  const epoch=++proofRenderVersion,target=paper;
  renderKernels();
  mountReasoningPanel($('paper-reasoning'),{client,submission:paper,state:reasoningState,repository,onWorkspace:(workspace,id)=>{renderBuckets(id);},onAttach:async(artifact,receipt)=>{if(!paper.proofs.some(p=>p.id===artifact.id)){const target=paper,fingerprint=canonical(paper),next=await attachCheckedProof(paper,artifact,receipt);requireThat(target===paper&&fingerprint===canonical(paper),'Paper changed before attachment.');paper=next;renderProofs();updateControls();}}});
  const proofs=paper?.proofs??[],results=new Map(await Promise.all(proofs.map(async p=>[p.id,await currentProofReceipt(target,p)])));
  if(epoch!==proofRenderVersion||target!==paper)return;
  $('paper-proofs').innerHTML=proofs.map(p=>{const r=results.get(p.id);return `<div class="evidence-card ${r?.result.status==='checked'?'checked':''}" data-proof-id="${escape(p.id)}"><b>${escape(p.id)}</b> · ${escape(p.kind)}<p class="small"><b>${escape(r?.result.status??'attached, not checked')}</b> · ${escape(r?.result.reason??'No checker has run for this artifact.')}</p>${r?.checker?`<code>${escape(r.checker.id)} · ${escape(r.checker.revision??'no completed revision')}</code>`:''}</div>`;}).join('')||'<p class="muted">No computational evidence attached.</p>';
  const history=[...(paper?.evidenceHistory??[]),...(paper?.restoredEvidence?[paper.restoredEvidence]:[])];
  if(history.length)$('paper-proofs').insertAdjacentHTML('beforeend',`<section data-evidence-history><h3>Earlier computational evidence</h3><p class="small">Historical records under their original bindings. These results have not been rechecked for this admission; they do not authorize a new append.</p>${history.map(entry=>`<details><summary>${entry.proofs.length} artifact(s) · original review ${escape(entry.review?.irDigest.slice(0,12)??'not recorded')}</summary>${entry.proofs.map(p=>`<p>${escape(p.id)} · ${escape(p.kind)}</p>`).join('')}${entry.proofReceipts.map(r=>`<p class="small"><b>${r.result.status==='checked'?'Checked on an earlier revision':'Historical result: '+escape(r.result.status)}</b> · ${escape(r.proofId)} · ${escape(r.result.reason)}</p>`).join('')}${entry.proofReceipts.length?'':'<p class="small">Artifacts retained without a check receipt.</p>'}<details><summary>Original formulas, code, inputs and receipts</summary><pre>${escape(JSON.stringify(entry,null,2))}</pre></details></details>`).join('')}</section>`);
}
async function setPaper(next,signal) {
  paper=next;rendered=[];clearResult();const freshReview=await buildCandidateReview(paper.document,paper.extraction),restored=await restoreCandidateFeedback(freshReview,paper.document,paper.extraction);candidateReview=restored.review;candidateNotice=restored.notice;
  $('paper-title').value=paper.title;$('paper-authors').value=paper.authors.join(', ');
  if(paper.proposal){const meta=await client.request('render',{ir:paper.proposal.ir},{signal});requireThat(Array.isArray(meta.claims),meta.message??'Could not render the typed formalization.');rendered=meta.claims;}
  renderPaper();
}
function renderReceipt() {
  const r=receipt,a=r.analysis,status=r.consistency?.complete?r.consistency.status:a.complete?a.status:'unknown';
  $('bucket-verdict').dataset.status=status;$('bucket-verdict').className='statusbar '+(status==='consistent'?'ok':status==='inconsistent'?'warn':'muted');
  $('bucket-verdict').textContent=r.outcome==='inserted'?`Coherent — appended ${r.addedClaimIds.length} claims. Bucket ${r.after.id} is now version ${r.after.version}.`:r.outcome==='conflict'?`Conflict — bucket ${r.before.id} is unchanged at version ${r.before.version}.` : r.outcome==='unchanged'?'Coherent — these claims are already present. Bucket unchanged.':`No append — ${a.stopReason}: ${a.message??'No complete verdict.'}`;
  $('bucket-receipt').textContent=JSON.stringify(r,null,2);
  const source=new Map(r.inputIR.claims.map(c=>[c.id,c.source]));
  mountCoherenceView($('bucket-coherence'),{receipt:r,submission:paper,beforeBucket:repository.get(r.before.id,r.before.version),onPosition:index=>{
    document.querySelectorAll('[data-position-card]').forEach(card=>card.classList.toggle('selected-position',Number(card.dataset.positionCard)===index));
  }});
  $('bucket-conflicts').innerHTML=a.conflicts.map((ids,i)=>`<div class="bucket-snapshot"><b>Irreducible conflict ${i+1}</b><ul>${ids.map(id=>`<li>${escape(source.get(id))}</li>`).join('')}</ul></div>`).join('');
  if(!a.complete){$('bucket-positions').replaceChildren();return;}
  $('bucket-positions').innerHTML=`<h3 class="position-cards-heading">Choose a coherent trajectory</h3><div class="position-grid">${a.positions.map((p,i)=>`<article class="coherent-position" data-position-card="${i}"><h3>Position ${i+1}</h3><p>Keeps ${p.keep.length}/${r.inputIR.claims.length} claims.</p><b class="small">Concedes</b><ul>${p.drop.map(id=>`<li>${escape(source.get(id))}</li>`).join('')||'<li>Nothing.</li>'}</ul><details><summary>Retained claims</summary><ul>${p.keep.map(id=>`<li>${escape(source.get(id))}</li>`).join('')}</ul></details>${r.outcome==='conflict'?`<label>Fork name<input data-fork-name="${i}" value="Alternative ${i+1}"></label><button class="btn ghost sm" data-adopt-position="${i}">Adopt as a new bucket fork</button>`:''}</article>`).join('')}</div>`;
  document.querySelectorAll('[data-adopt-position]').forEach(button=>button.onclick=()=>task('Creating a fork of this solver-verified position…',async()=>{
    const i=Number(button.dataset.adoptPosition),name=document.querySelector(`[data-fork-name="${i}"]`).value;
    const fork=await repository.fork(r.before.id,{receiptId:r.id,keepIds:r.analysis.positions[i].keep,newId:'bucket:'+crypto.randomUUID(),name,
      actorId:$('actor-id').value,expectedVersion:r.before.version,expectedDigest:r.before.digest});
    renderBuckets(fork.id);clearResult();$('bucket-verdict').textContent=`Created ${fork.name} from ${r.before.id} v${r.before.version}. The original bucket is unchanged.`;
  }));
}
function download(value,name) {
  const url=URL.createObjectURL(new Blob([JSON.stringify(value,null,2)],{type:'application/json'})),a=document.createElement('a');a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
}
async function parseInitial(lines) {
  let ir=clone(EMPTY_IR);const parse=controlledParser(JSON.parse($('paper-vocabulary').value));
  for(const [i,line] of lines.split('\n').map(s=>s.trim()).filter(Boolean).entries())ir=mergeIR(ir,await parse({id:'c_bucket_'+crypto.randomUUID().replaceAll('-','')+'_'+i,statement:line}));return ir;
}
$('paper-vocabulary').value=JSON.stringify(DEMO_VOCABULARY,null,2);
$('load-bucket-demo').onclick=()=>task('Checking the two demo bucket baselines…',async signal=>{
  const owner=$('actor-id').value;
  if(!repository.list().some(b=>b.id==='bucket:personal-demo')) {
    const ir=await controlledParser()({id:'c_background',statement:'All birds are fliers.'});
    await repository.create({id:'bucket:personal-demo',name:'My flight assumptions',owner,ir,signal});
  }
  if(!repository.list().some(b=>b.id==='bucket:rfc-demo'))await repository.create({id:'bucket:rfc-demo',name:'RFC paper model',scope:'rfc',owner,rfcRef:'RFC-0041@demo-revision',signal});
  renderBuckets('bucket:personal-demo');clearResult();
});
$('create-bucket').onclick=()=>task('Creating and checking this named bucket…',async signal=>{
  const bucket=await repository.create({id:'bucket:'+crypto.randomUUID(),name:$('new-bucket-name').value,scope:$('new-bucket-scope').value,
    owner:$('actor-id').value,rfcRef:$('new-bucket-scope').value==='rfc'?$('new-bucket-rfc').value:null,ir:await parseInitial($('initial-bucket-claims').value),signal});
  renderBuckets(bucket.id);clearResult();
});
$('bucket-select').onchange=()=>{renderBucketSummary();clearResult();updateControls();renderKernels();};$('bucket-compare').onchange=renderComparison;
$('load-kernel-paper').onclick=()=>task('Extracting the synthetic computation PDF…',async signal=>{const example=await createKernelExampleSubmission(client,{signal});$('paper-title').value=example.title;$('paper-authors').value=example.authors.join(', ');await setPaper(example,signal);$('paper-kernel-panel').scrollIntoView({block:'start'});});
$('load-paper-demo').onclick=()=>task('Extracting candidates from the real demo PDF…',async signal=>{
  const response=await fetch('./papers/demo.pdf',{credentials:'omit'});requireThat(response.ok,'Demo PDF unavailable.');
  $('paper-title').value='A small paper with a disputed flight model';$('paper-authors').value='WMT SDK demonstration';
  await setPaper(await createSubmission({bytes:await response.arrayBuffer(),fileName:'demo.pdf',title:$('paper-title').value,authors:[$('paper-authors').value]},client,{signal}),signal);
});
$('extract-paper').onclick=()=>task('Extracting PDF text and source-located candidates…',async signal=>{
  const file=$('pdf-file').files[0];requireThat(file,'Choose a PDF file first.');requireThat(file.size<=12000000,'PDF exceeds the 12 MB byte budget.');
  await setPaper(await createSubmission({bytes:await file.arrayBuffer(),fileName:file.name,title:$('paper-title').value,
    authors:$('paper-authors').value.split(',').map(s=>s.trim()).filter(Boolean)},client,{signal}),signal);
});
for(const id of ['pdf-file','paper-title','paper-authors'])$(id).addEventListener('input',()=>{paper=null;rendered=[];clearResult();renderPaper();renderProofs();});
$('extract-structured').onclick=()=>task('Selecting structured proof candidates from this exact PDF…',async signal=>{requireThat(paper,'Load a PDF first.');const bytes=Uint8Array.from(atob(paper.source.base64),c=>c.charCodeAt(0));await setPaper(await createSubmission({bytes,fileName:paper.source.fileName,title:paper.title,authors:paper.authors,rfcRef:paper.rfcRef,publicationRef:paper.publicationRef},client,{signal,claimExtractor:{id:PROOF_CANDIDATE_POLICY,select:selectProofSpans}}),signal);});
$('formalize-paper').onclick=()=>task('Parsing supported candidates and rendering their WMT formulas…',async signal=>{
  requireThat(paper,'Load a PDF first.');await setPaper(await formalizeSubmission(paper,{parse:controlledParser(JSON.parse($('paper-vocabulary').value))}),signal);
});
$('apply-authored-proposal').onclick=()=>task('Validating the authored WMT IR and source mappings…',async signal=>{requireThat(paper,'Load a paper first.');await setPaper(await formalizeSubmission(paper,JSON.parse($('authored-proposal').value)),signal);});
$('confirm-paper-review').onclick=()=>task('Recording your confirmation of the selected mappings…',async()=>{
  const sourceClaimIds=[...document.querySelectorAll('[data-review-source]:checked')].map(e=>e.dataset.reviewSource);
  paper=await reviewSubmission(paper,{actorId:$('actor-id').value,sourceClaimIds});clearResult();renderReview();renderProofControls();renderProofs();
});
$('build-paper-prompt').onclick=()=>{
  const candidate=paper?.extraction.claims.find(c=>c.id===$('prompt-candidate').value);if(candidate)$('paper-model-prompt').value=formalizerPrompt(candidate,paper.proposal?.ir??activeBucket()?.ir??EMPTY_IR);
};
// Like every other proof replacement: archive checked evidence before clearing receipts.
async function replaceProofs(proofs){
  const evidenceHistory=await archiveEvidence(paper);
  paper={...paper,proofs,proofReceipts:[],evidenceHistory};delete paper.restoredEvidence;renderProofs();
}
$('build-entailment').onclick=()=>task('Binding computational evidence to the exact PDF and reviewed formulas…',async()=>{
  const targetClaimId=$('proof-target').value,premiseClaimIds=[...$('proof-premises').selectedOptions].map(o=>o.value).filter(id=>id!==targetClaimId);
  const proof=await makeEntailmentProof(paper,{id:'proof:'+crypto.randomUUID(),targetClaimId,premiseClaimIds});
  const proofs=[...paper.proofs,proof];await validateCurrentProofs(proofs);await replaceProofs(proofs);
});
$('proof-file').onchange=()=>task('Attaching proof artifacts without running submitted code…',async()=>{
  requireThat(paper,'Load a paper first.');const file=$('proof-file').files[0];requireThat(file && file.size<=18000000,'Choose a proof sidecar JSON below 18 MB.');
  const value=JSON.parse(await file.text()),proofs=Array.isArray(value)?value:value.submission?.proofs??value.proofs??[value];
  await validateCurrentProofs(proofs);
  requireThat(new Set(proofs.map(p=>p.id)).size===proofs.length,'Duplicate proof IDs.');await replaceProofs(proofs);
});
$('check-paper-proofs').onclick=()=>task('Running installed checkers on the exact bound inputs…',async signal=>{paper=await verifySubmissionProofs(paper,client,{signal,...(paper.proofs.some(p=>p.kind===KERNEL_PROOF_KIND)?{verifiers:await paperKernelVerifiers()}:{})});renderProofs();});
$('submit-to-bucket').onclick=()=>task('Checking the full combined claim set and enumerating coherent positions…',async signal=>{
  const bucket=activeBucket();requireThat(bucket && paper?.review,'Choose a bucket and confirm the paper mappings first.');clearResult();
  if(paper.proofs.some(p=>p.kind===KERNEL_PROOF_KIND)){
    paper=await verifySubmissionProofs(paper,client,{signal,verifiers:await paperKernelVerifiers()});
    requireThat(!signal.aborted&&(await Promise.all(paper.proofs.filter(p=>p.kind===KERNEL_PROOF_KIND).map(p=>currentProofReceipt(paper,p)))).every(r=>r?.result.status==='checked'),'Kernel results did not reproduce; run and review them again.');renderProofs();
  }
  const result=await repository.submit(bucket.id,{expectedVersion:bucket.version,expectedDigest:bucket.digest,actorId:$('actor-id').value,
    submission:paper,idempotencyKey:crypto.randomUUID(),signal});receipt=result.receipt;renderBuckets(bucket.id);renderReceipt();
});
$('download-paper-sidecar').onclick=()=>{if(paper)download(exportSidecar(paper,{bucketReceipts:repository.export().receipts,buckets:repository.export().versions,extensionReceipts:repository.export().extensionReceipts}),'wmt-paper-sidecar.json');};
$('download-workspace').onclick=()=>task('Preparing a restorable workspace download…',async()=>{
  const serialized=serializeWorkspace({format:'wmt.paper-workspace/1',bucketWorkspace:repository.export(),submission:paper});
  const url=URL.createObjectURL(new Blob([serialized],{type:'application/json'})),a=document.createElement('a');a.href=url;a.download='wmt-paper-workspace.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
});
$('workspace-file').onchange=()=>task('Restoring and rechecking bucket heads and PDF sources…',async signal=>{
  const file=$('workspace-file').files[0];requireThat(file && file.size<=WORKSPACE_MAX_BYTES,'Choose a workspace JSON at most 34 MB.');
  const workspace=parseWorkspace(await file.text());
  const options=workspace.submission?installedExtractionOptions(workspace.submission):{};
  const next=new BucketRepository(client);await next.restore(workspace.bucketWorkspace,{signal});
  const fresh=workspace.submission?await restoreSubmission(workspace.submission,client,{signal,...options}):null;
  // Prepare source feedback and rendered formulas before replacing any current
  // workspace state. Failed imports leave both paper and buckets untouched.
  let nextReview=null,nextNotice='',nextRendered=[];
  if(fresh){
    const initial=await buildCandidateReview(fresh.document,fresh.extraction),feedback=await restoreCandidateFeedback(initial,fresh.document,fresh.extraction);
    nextReview=feedback.review;nextNotice=feedback.notice;
    if(fresh.proposal){const meta=await client.request('render',{ir:fresh.proposal.ir},{signal});requireThat(Array.isArray(meta.claims),meta.message??'Could not render the typed formalization.');nextRendered=meta.claims;}
  }
  requireThat(!signal.aborted,'Workspace restore cancelled before commit.','cancelled');
  if(fresh)rememberRestoredSubmission(fresh,workspace.submission);
  repository=next;paper=fresh;candidateReview=nextReview;candidateNotice=nextNotice;rendered=nextRendered;
  if(fresh){$('paper-title').value=fresh.title;$('paper-authors').value=fresh.authors.join(', ');}
  renderBuckets();renderPaper();clearResult();
});
$('paper-vocabulary').oninput=()=>{if(paper){paper.proposal=null;paper.review=null;paper.proofReceipts=[];rendered=[];clearResult();renderPaper();}};
$('cancel-paper-operation').onclick=()=>controller?.abort();
addEventListener('pagehide',()=>controller?.abort());
$('paper-ready').textContent='SDK ready · local · not published';$('paper-ready').classList.add('rdy');renderBuckets();renderPaper();updateControls();
