import {test} from 'node:test';
import assert from 'node:assert/strict';
import {demoPaper} from './helpers.mjs';
import {createKernelRequest,clone,utf8Bytes,validateCurrentProofShape,verifySubmissionIdentity} from '../index.mjs';
const kernel={format:'wmt.kernel/1',id:'test:threshold',revision:'1',executorId:'test:host',language:'test-host',interface:'test/1',source:'threshold(inputs)',libraries:[]};
test('edited paper id, title, authors or references cannot bind kernel evidence',async()=>{
  const paper=await demoPaper(),claimIds=[paper.review.ir.claims.at(-1).id];
  await verifySubmissionIdentity(paper);
  await createKernelRequest(paper,{kernel,inputs:{minimum:80},claimIds});
  for(const edit of [p=>p.id='paper_other',p=>p.title='A different paper',p=>p.authors=['Someone else'],p=>p.publicationRef='doi:10.0/forged',p=>p.documentHash='0'.repeat(64)]){
    const p=clone(paper);edit(p);
    await assert.rejects(()=>createKernelRequest(p,{kernel,inputs:{minimum:80},claimIds}),e=>e.code==='binding_mismatch');
  }
});
test('byte budgets count UTF-8 bytes, not UTF-16 characters',()=>{
  assert.equal(utf8Bytes('é'),2);assert.equal(utf8Bytes({a:'日本'}),utf8Bytes('{"a":"日本"}'));
  const big=[{id:'x',kind:'k',pad:'é'.repeat(9_000_001)}];
  assert.throws(()=>validateCurrentProofShape(big),e=>e.code==='resource_limit');
});
