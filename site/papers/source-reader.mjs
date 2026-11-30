import {mathSpans} from './math-spans.mjs';
import {renderMathFormula} from './math-text.mjs';
import {scanSourceReferences,suggestedReference} from './source-references.mjs';
import {scanDraftClaims} from './draft-claims.mjs';

const roles={
  definition:'Defining passage', declaration:'Type declaration', introduction:'Introduction',
  entity:'Named mention', application:'Application', mention:'Use'
};
const categories=[['definition','Definitions'],['entity','Entities'],['symbol','Symbols'],['claims','Claims']];
function element(tag,text,className){
  const node=document.createElement(tag);
  if(text!==undefined)node.textContent=text;
  if(className)node.className=className;
  return node;
}
function button(label, action, className='btn ghost sm'){
  const node=element('button',label,className);
  node.type='button';node.onclick=action;
  return node;
}

export function mountSourceReader(root){
  const heading=element('h2','Read source references');
  const explanation=element('p','Review names, definitions and symbols in context before formalizing claims. The first pass suggests links from wording and notation.','small');
  const fileInput=element('input');
  fileInput.type='file';fileInput.accept='.md,.markdown,.txt,text/plain,text/markdown';
  const upload=element('label','Open a text or Markdown draft ','file-label');
  upload.append(fileInput);
  const status=element('p',undefined,'small muted');
  status.setAttribute('role','status');
  const layout=element('div',undefined,'reference-layout');
  const sourcePanel=element('section',undefined,'panel reference-pane');
  const sourceTitle=element('h3','Source');
  const sourceView=element('div',undefined,'reference-text');
  sourceView.tabIndex=0;sourceView.setAttribute('aria-label','Source draft');
  sourcePanel.append(sourceTitle,sourceView);
  const sidebar=element('section',undefined,'panel reference-pane');
  const controls=element('div',undefined,'reference-controls');
  const tabs=element('div',undefined,'reference-tabs');
  const search=element('input');
  search.type='search';search.placeholder='Find in review';search.setAttribute('aria-label','Find in review');
  controls.append(tabs,search);
  const list=element('div',undefined,'reference-list');
  sidebar.append(controls,list);
  layout.append(sourcePanel,sidebar);
  layout.hidden=true;
  root.replaceChildren(heading,explanation,upload,status,layout);

  let scan,text,math,claims,active,selected,records,loadNumber=0;
  let category='definition';
  const textNodeCache=new Map();

  function highlight(occurrence,scroll=false){
    const selectedFrom=occurrence?.formula?.start ?? occurrence?.start;
    const selectedTo=occurrence?.formula?.end ?? occurrence?.end;
    const fragment=document.createDocumentFragment();
    let focus;
    const appendText=(start,end)=>{
      if (selectedFrom===undefined || end<=selectedFrom || start>=selectedTo) {
        fragment.append(text.slice(start,end));return;
      }
      const from=Math.max(start,selectedFrom),to=Math.min(end,selectedTo);
      if(start<from)fragment.append(text.slice(start,from));
      const mark=element('mark',text.slice(from,to));
      focus??=mark;
      fragment.append(mark);
      if(to<end)fragment.append(text.slice(to,end));
    };
    let end=0;
    for(const span of math){
      appendText(end,span.start);
      const selectedFormula=span.start>=selectedFrom && span.end<=selectedTo;
      const wrapper=element(selectedFormula?'mark':'span',undefined,span.display?'reference-display':'');
      wrapper.replaceChildren(textNodeCache.get(span.start).cloneNode(true));
      fragment.append(wrapper);
      if(selectedFormula)focus??=wrapper;
      end=span.end;
    }
    appendText(end,text.length);
    const position=sourceView.scrollTop;
    sourceView.replaceChildren(fragment);
    sourceView.scrollTop=position;
    if(scroll && focus){
      const bounds=sourceView.getBoundingClientRect(),passage=focus.getBoundingClientRect();
      if(passage.top<bounds.top || passage.bottom>bounds.bottom)sourceView.scrollTop+=passage.top-bounds.top-18;
    }
  }

  function describe(o){
    return roles[o.role]+' · line '+o.line;
  }
  function symbol(o){
    const span=element('span');
    if(o.formula)span.innerHTML=renderMathFormula(o.quote);
    else span.textContent=o.quote;
    return span;
  }
  function referenceControl(entry,o){
    const panel=element('div',undefined,'reference-inspector');
    const selectedLabel=element('p',undefined,'small');
    selectedLabel.append(element('strong','Selected text '),symbol(o));
    panel.append(selectedLabel);
    panel.append(button('Show selected passage',()=>{
      highlight(o,true);
      sourcePanel.scrollIntoView({block:'nearest'});
    }));
    const sameForm=entry.anchors.includes(o.id);
    const suggestion=suggestedReference(entry,o.id);
    const existing=records[o.id];
    const description=existing?.target==='separate'?'Kept separate':
      existing?.target?'Reference reviewed':suggestion?'Suggested link · needs review':
        sameForm?'Source anchor':'Reference unresolved';
    panel.append(element('p',description,'small muted'));
    if(o.formula)panel.append(element('p','The source highlights the equation containing this exact text.','small muted'));

    const label=element('label','Refers to ');
    const select=element('select');
    select.append(new Option('Choose a source passage',''),new Option('Keep separate','separate'));
    const terms=[entry,...scan.entries.filter(other=>other!==entry)];
    for(const term of terms){
      const anchors=term.anchors.length?term.anchors:term.occurrences.slice(0,1).map(item=>item.id);
      for(const id of anchors){
        if(id===o.id)continue;
        const target=scan.mentions.get(id);
        select.append(new Option(term.label+' · '+target.quote+' · line '+target.line,id));
      }
    }
    select.value=existing?.target ?? suggestion ?? '';
    label.append(select);
    const inspect=button('Show reference',()=>highlight(scan.mentions.get(select.value),true));
    const save=button('Save reference',()=>{
      records[o.id]={target:select.value};
      try{
        localStorage.setItem('wmt.source-references.'+scan.reviewKey,JSON.stringify(records));
        status.textContent='Reference saved for this source.';
      }catch{status.textContent='Reference reviewed for this session.';}
      renderList();
    },'btn sm');
    const clear=button('Clear review',()=>{
      delete records[o.id];
      try{localStorage.setItem('wmt.source-references.'+scan.reviewKey,JSON.stringify(records));}catch{}
      status.textContent='Reference review cleared.';
      renderList();
    });
    const refresh=()=>{
      inspect.disabled=!scan.mentions.has(select.value);
      save.disabled=!select.value;
    };
    select.onchange=refresh;
    panel.append(label,inspect,save);
    if(existing)panel.append(clear);
    refresh();
    return panel;
  }

  function row(entry,o){
    const link=button('',()=>{
      selected=o.id;highlight(o,true);renderList(o.id);
    },'reference-locate');
    link.dataset.occurrence=o.id;
    link.onfocus=()=>highlight(o,true);
    link.setAttribute('aria-pressed',String(selected===o.id));
    link.append(symbol(o),element('span',describe(o)+(records[o.id]?' · reviewed':''),'small muted'));
    return link;
  }
  function renderClaims(query){
    list.replaceChildren(element('p',
      'Candidate passages from the exact draft. Labels suggest how to review them.',
      'small muted'));
    if(claims.truncated)list.append(element('p','Showing the first 256 passages. Split the draft to review the remainder.','small'));
    const items=claims.items.filter(p=>!query || (p.kind+' '+p.quote).toLowerCase().includes(query));
    if(!items.length)list.append(element('p','No matching passages.','small muted'));
    for(const passage of items){
      const card=element('article',undefined,'reference-card reference-claim');
      const locate=button(passage.kind+' · line '+passage.line,()=>{
        for(const control of list.querySelectorAll('[aria-pressed="true"]'))control.setAttribute('aria-pressed','false');
        locate.setAttribute('aria-pressed','true');
        highlight(passage,true);
      },'reference-locate');
      locate.onfocus=()=>highlight(passage,true);
      locate.setAttribute('aria-pressed','false');
      const quote=element('div',undefined,'reference-claim-quote');
      quote.append(document.createTextNode(passage.quote));
      const preview=element('div',undefined,'reference-claim-preview');
      // Render the same math ranges used by the source pane, including within
      // mixed prose. The disclosure below retains the exact manuscript slice.
      let end=passage.start;
      for(const span of math){
        if(span.start<passage.start||span.end>passage.end)continue;
        preview.append(text.slice(end,span.start),textNodeCache.get(span.start).cloneNode(true));
        end=span.end;
      }
      preview.append(text.slice(end,passage.end));
      const original=element('details');
      original.append(element('summary','Exact source text'),quote);
      card.append(locate,preview,original);list.append(card);
    }
  }
  function renderList(restoreFocus){
    const query=search.value.trim().toLowerCase();
    tabs.replaceChildren(...categories.map(([value,label])=>{
      const control=button(label,()=>{
        category=value;active=null;selected=null;highlight();renderList();
        tabs.querySelector('[aria-pressed="true"]')?.focus();
      });
      control.setAttribute('aria-pressed',String(category===value));
      return control;
    }));
    if(category==='claims'){renderClaims(query);return;}
    const entries=scan.entries.filter(entry=>(query || entry.kind===category) &&
      (!query || entry.label.toLowerCase().includes(query) || entry.occurrences.some(o=>o.quote.toLowerCase().includes(query))));
    list.replaceChildren();
    if(!entries.length){list.append(element('p','No matching references.','small muted'));return;}
    for(const entry of entries){
      const card=element('article',undefined,'reference-card');
      const title=button('',()=>{
        if(active===entry.key){active=null;selected=null;highlight();renderList();return;}
        active=entry.key;selected=entry.anchors[0]??entry.occurrences[0].id;
        highlight(scan.mentions.get(selected),true);renderList(selected);
      },'reference-title');
      title.setAttribute('aria-expanded',String(active===entry.key));
      title.append(symbol({quote:entry.label,formula:entry.math}),
        element('span',entry.occurrences.length+' passages','small muted'));
      card.append(title);
      if(active===entry.key){
        const chosen=scan.mentions.get(selected);
        const anchors=entry.anchors.map(id=>scan.mentions.get(id));
        const occurrences=entry.uses.map(id=>scan.mentions.get(id));
        if(anchors.length){
          card.append(element('h4',anchors.length>1?'Source forms to compare':'Source anchor'));
          for(const o of anchors)card.append(row(entry,o));
        }
        if(occurrences.length){
          const uses=element('details');
          uses.open=true;
          uses.append(element('summary',(anchors.length?'Uses':'Occurrences')+' ('+occurrences.length+')'));
          for(const o of occurrences)uses.append(row(entry,o));
          card.append(uses);
        }
        if(chosen)card.append(referenceControl(entry,chosen));
      }
      list.append(card);
    }
    if(restoreFocus)list.querySelector('[data-occurrence="'+restoreFocus+'"]')?.focus({preventScroll:true});
  }

  search.oninput=()=>renderList();
  async function load(source,title='Source'){
    const request=++loadNumber;
    try{
      const result=await scanSourceReferences(source);
      if(request!==loadNumber)return;
      scan=result;text=source;math=mathSpans(source);claims=scanDraftClaims(source,math);
      textNodeCache.clear();
      for(const span of math){
        const template=document.createElement('template');
        template.innerHTML=renderMathFormula(span.tex,span.display,text.slice(span.start,span.end));
        textNodeCache.set(span.start,template.content);
      }
      records={};
      try{
        const stored=JSON.parse(localStorage.getItem('wmt.source-references.'+scan.reviewKey) || '{}');
        for(const [id,record] of Object.entries(stored)){
          if(scan.mentions.has(id) && (record?.target==='separate' || (record?.target!==id && scan.mentions.has(record?.target)))) records[id]=record;
        }
      }catch{}
      active=null;selected=null;category=scan.entries.find(e=>e.kind==='definition')?'definition':scan.entries[0]?.kind??'definition';
      search.value='';sourceTitle.textContent=title;layout.hidden=false;
      status.textContent=scan.entries.length+' suggested terms and symbols'+(scan.truncated?' · occurrence limit reached.':'.');
      highlight();sourceView.scrollTop=0;renderList();
    }catch(error){if(request===loadNumber)status.textContent=error.message;}
  }
  fileInput.onchange=async()=>{
    const file=fileInput.files[0];fileInput.value='';
    if(!file)return;
    if(file.size>400000){status.textContent='Choose a text file up to 100,000 characters.';return;}
    try{await load(await file.text(),file.name.replace(/\.(md|markdown|txt)$/i,''));}
    catch(error){status.textContent=error.message;}
  };
  return {load};
}
