const fs=require('fs');
const src=fs.readFileSync('/downloads/v53/index.html','utf8');

function objAt(startIdx){
  // startIdx points at '{'
  let d=0,i=startIdx,inStr=null,esc=false;
  for(;i<src.length;i++){
    const ch=src[i];
    if(inStr){
      if(esc){esc=false;continue}
      if(ch==='\\'){esc=true;continue}
      if(ch===inStr)inStr=null;
      continue;
    }
    if(ch==="'"||ch==='"'||ch==='`'){inStr=ch;continue}
    if(ch==='{')d++;
    else if(ch==='}'){d--;if(d===0)return src.slice(startIdx,i+1)}
  }
  throw new Error('unbalanced');
}
function grab(marker){
  const i=src.indexOf(marker);
  if(i<0)throw new Error('no '+marker);
  const b=src.indexOf('{',i);
  const body=objAt(b);
  return new Function('return ('+body+')')();
}
const L=grab('const L={');
const I18N=grab('const I18N=');
const en=L.en;
const codes=Object.keys(I18N);
const tok=s=>{const a=[];const re=/\{([A-Za-z0-9_]+)\}/g;let m;while((m=re.exec(s)))a.push(m[1]);const n=(s.match(/%s/g)||[]).length;for(let i=0;i<n;i++)a.push('%s');const re2=/%(\d+)\$s/g;while((m=re2.exec(s)))a.push('%'+m[1]);return a.sort().join(',')};
const out={enKeys:Object.keys(en).length,langs:codes.length,per:{},mismatch:{},missing:{}};
for(const c of codes){
  const d=Object.assign({},en,I18N[c]);
  let tr=0,miss=[],mm=[];
  for(const k of Object.keys(en)){
    if(I18N[c][k]===undefined)miss.push(k);
    else if(I18N[c][k]!==en[k])tr++;
  }
  for(const k of Object.keys(I18N[c])){
    if(en[k]!==undefined&&tok(en[k])!==tok(I18N[c][k]))mm.push(k);
  }
  out.per[c]={translated:tr,missing:miss.length,tokens:Object.keys(en).length};
  if(miss.length)out.missing[c]=miss;
  if(mm.length)out.mismatch[c]=mm;
}
// also ar from L.ar (shell's own)
const ar=L.ar||{};
out.arInL=(()=>{let tr=0,miss=[];for(const k of Object.keys(en)){if(ar[k]===undefined)miss.push(k);else if(ar[k]!==en[k])tr++}return {translated:tr,missing:miss.length,keys:miss}})();
fs.writeFileSync('/tmp/langcheck.json',JSON.stringify(out,null,1));
console.log('en keys',out.enKeys,'langs',out.langs);
console.log('translated range',Math.min(...Object.values(out.per).map(x=>x.translated)),Math.max(...Object.values(out.per).map(x=>x.translated)));
console.log('token mismatch langs',Object.keys(out.mismatch).length);
console.log('ar in L:',out.arInL.translated,'translated, missing',out.arInL.missing);
console.log('ar missing keys:',out.arInL.keys.slice(0,20).join(' '));
console.log('worst mismatch sample:',Object.entries(out.mismatch).slice(0,2));
