import assert from 'node:assert/strict';
import test from 'node:test';
import {scanSourceReferences,suggestedReference} from '../site/papers/source-references.mjs';

const text = String.raw`We define signal as follows.
$$\text{Signal} \coloneqq \text{a measured value}$$
The signal is used by Ada Lovelace.
$$\mathcal{S} \coloneqq \{s\}$$
The sets $\mathcal{S}$ and $S$ differ.
$$\operatorname{Score}(X) \coloneqq x$$
$Score_a(x)$ $\coloneqq$ a reading taken by an observer.
We compute $Score_a(y)$.
`;

test('identifies source definitions and preserves exact spelling, occurrence offsets, and symbol case',async()=>{
  const scan=await scanSourceReferences(text);
  const entry=key=>scan.entries.find(group=>group.key===key);
  const signal=entry('name:signal');
  assert.equal(signal.kind,'definition');
  assert.deepEqual(signal.anchors.map(id=>scan.mentions.get(id).quote),[String.raw`\text{Signal}`]);
  const use=signal.occurrences.find(o=>o.role==='mention');
  assert.equal(suggestedReference(signal,use.id),signal.anchors[0]);
  assert.equal(entry('name:ada lovelace').kind,'entity');
  assert.notEqual(entry('mathcal:S').key,entry('symbol:S').key);
  assert(entry('symbol:s'));
  for(const o of scan.mentions.values()) assert.equal(text.slice(o.start,o.end),o.quote);
});

test('keeps competing definition anchors visible and leaves their application unresolved',async()=>{
  const scan=await scanSourceReferences(text);
  const score=scan.entries.find(group=>group.key==='name:score');
  assert.equal(score.anchors.length,2);
  const use=score.occurrences.find(o=>o.quote==='Score_a(y)');
  assert.equal(use.role,'application');
  assert.equal(suggestedReference(score,use.id),null);
  assert.notEqual((await scanSourceReferences(text+'\n')).reviewKey,scan.reviewKey);
});
