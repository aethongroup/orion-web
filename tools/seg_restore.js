const LOGO='<img class="omk-img" alt="" draggable="false" data-orb-fallback="84" src="orion-tile-256.png?v=76" srcset="orion-tile-64.png?v=76 64w,orion-tile-128.png?v=76 128w,orion-tile-256.png?v=76 256w,orion-tile-512.png?v=76 512w" sizes="96px" style="display:block;width:100%;height:100%;object-fit:contain">';
function wallEl(i){const w=document.createElement('div');w.className='wall w'+i;
 w.innerHTML='<svg class="const" viewBox="0 0 400 400" preserveAspectRatio="xMidYMid slice"><g fill="#fff" opacity=".85"><circle cx="130" cy="110" r="3.2" fill="#ffb454"/><circle cx="270" cy="300" r="3.2" fill="#bfe6ff"/><circle cx="190" cy="205" r="2"/><circle cx="205" cy="210" r="2"/><circle cx="220" cy="215" r="2"/><circle cx="265" cy="120" r="1.6"/><circle cx="150" cy="290" r="1.6"/></g><path d="M130 110L190 205M270 300L220 215M190 205L220 215M265 120L220 215M150 290L190 205" stroke="#fff" stroke-opacity=".18" fill="none"/>'+Array.from({length:40},(_,k)=>'<circle cx="'+((k*97)%400)+'" cy="'+((k*173)%400)+'" r="'+(.4+(k%3)*.3)+'" fill="#fff" opacity="'+(.2+(k%4)*.15)+'"/>').join('')+'</svg>';return w}
/* ---------- default system tree ---------- */
const APPS=['files','term','notes','set','mon','calc','about','edit'];
function baseOps(u,host){
 const ops=[];const W=(p,d,x)=>ops.push([p,d,x]);const Dr=p=>ops.push([p,null]);
 for(const d of ['/bin','/boot','/dev','/etc','/home','/mnt','/opt/datum','/proc','/root','/tmp','/usr/bin','/usr/lib/orion','/usr/share/applications','/usr/share/wallpapers','/usr/share/fonts','/usr/share/locale','/var/log','/var/lib/orion','/home/'+u.name+'/Documents','/home/'+u.name+'/Pictures','/home/'+u.name+'/Downloads','/home/'+u.name+'/Notes','/home/'+u.name+'/Desktop','/home/'+u.name+'/Music'])Dr(d);
 W('/etc/os-release','NAME="ORION"\nVERSION="'+VER+'"\nID=orion\nPRETTY_NAME="ORION '+VER+' (browser runtime)"\nVENDOR="DATUM Technology Group"\n');
 W('/etc/hostname',host+'\n');W('/etc/hosts','127.0.0.1 localhost\n127.0.1.1 '+host+'\n');
 W('/etc/passwd','root:x:0:0:root:/root:/bin/orion-sh\n'+u.name+':x:1000:1000:'+u.full+':/home/'+u.name+':/bin/orion-sh\n');
 W('/etc/fstab','# <file system> <mount> <type> <options>\n/dev/vda1 / orionfs defaults 0 1\n/dev/vda2 /boot orionfs defaults 0 2\n');
 W('/etc/orion.conf','lang='+S.lang+'\ntheme=dark\nvendor=DATUM\n');
 W('/boot/vmlinuz-orion','(placeholder, ORION web runtime has no real kernel image)\n');W('/boot/initramfs-orion.img','(placeholder)\n');W('/boot/orion-boot.cfg','default=orion\ntimeout=2\nentry orion { kernel /boot/vmlinuz-orion }\n');
 for(const c of ['ls','cd','cat','echo','mkdir','rm','mv','cp','touch','grep','find','tree','ps','kill','free','df','uname','date','uptime','whoami','hostname','neofetch','clear','history','open','theme','lang','wallpaper','calc','reboot','poweroff','help','head','wc','pwd','apps'])W('/usr/bin/'+c,'#!orion-builtin '+c+'\n');
 for(const a of APPS)W('/usr/share/applications/'+a+'.desktop','[Desktop Entry]\nName='+a+'\nExec=orion-app '+a+'\nType=Application\n');
 for(let i=0;i<4;i++)W('/usr/share/wallpapers/wallpaper-'+(i+1)+'.txt','wallpaper '+(i+1)+'\n');
 W('/usr/lib/orion/README','ORION system libraries (symbolic).\n');
 for(let i=1;i<=24;i++)W('/usr/lib/orion/liborion-'+['core','ui','gfx','fs','net','audio','input','crypto','text','shell','theme','i18n','wm','ipc','log','sched','mem','pkg','boot','power','dev','sec','api','sdk'][i-1]+'.so','(symbolic) '+i+'\n');
 for(let i=1;i<=12;i++)W('/usr/share/fonts/orion-sans-'+i+'.ttf','(symbolic font)\n');
 W('/usr/share/locale/en.lang','English\n');W('/usr/share/locale/ar.lang','Arabic, right to left\n');
 W('/opt/datum/README.txt','ORION is a product of DATUM Technology Group.\n');
 W('/proc/cpuinfo','',{gen:'cpuinfo'});W('/proc/meminfo','',{gen:'meminfo'});W('/proc/uptime','',{gen:'uptime'});W('/proc/version','',{gen:'version'});
 const H='/home/'+u.name;
 W(H+'/Documents/welcome.txt','Welcome to ORION, '+u.full+'.\n\nThis is a real file in your ORION home folder. Open it from Files, edit it, and the change is kept after a reload.\n\nTry the Terminal: type help.\n');
 W(H+'/Notes/First note.txt','Notes are stored as files in ~/Notes.\n');
 W(H+'/Pictures/orion-nebula.svg','<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 200"><defs><radialGradient id="a" cx=".3" cy=".3"><stop offset="0" stop-color="#7c8cff"/><stop offset="1" stop-color="#080b17"/></radialGradient></defs><rect width="320" height="200" fill="url(#a)"/><circle cx="110" cy="100" r="3" fill="#fff"/><circle cx="130" cy="104" r="3" fill="#fff"/><circle cx="150" cy="108" r="3" fill="#fff"/></svg>');
 W(H+'/Pictures/aurora.svg','<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 200"><rect width="320" height="200" fill="#06100f"/><ellipse cx="220" cy="40" rx="140" ry="70" fill="#0f7a68" opacity=".7"/><ellipse cx="60" cy="170" rx="120" ry="60" fill="#1d4f9c" opacity=".7"/></svg>');
 W(H+'/Music/readme.txt','Audio playback is not part of this build yet.\n');
 return ops}
function applyOp(root,o){if(o[1]===null)mkdirp(o[0],root);else writeFile(o[0],o[1],root,o[2])}
/* ---------- first run: a stranger lands on the desktop, no account, no wizard ---------- */
function isGuest(){return !!(S&&S.user&&S.user.name==='guest')}
function firstRun(){
 const root=dir();
 for(const op of baseOps({name:'guest',full:t('guest'),pass:''},'orion-pc')){try{applyOp(root,op)}catch(e){}}
 S.fs=root;S.installed=true;S.installedAt=Date.now();
 S.user={name:'guest',full:t('guest'),ph:''};
 S.disk={name:'vda',total:1e11,size:64,mode:'erase',host:'orion-pc'};
 S.boots=0;save(true);
 clearSplash();desktop();
 try{toast(t('first_run_toast'))}catch(e){}
}
/* ---------- boot ---------- */
let bootToken=0;
async function boot(){
 const my=++bootToken;show('boot');const el=$('#boot');bootAt=Date.now();
 if(S.installed&&location.hash!=='#setup'){
  try{S.boots++;save(true)}catch(e){}
  clearSplash();show('desktop');
  try{if(deskBuilt)desktop();else desktop()}catch(e){try{show('login')}catch(e2){}}
  return;
 }
 setTimeout(function(){if(my!==bootToken)return;const b=$('#boot');if(b&&!b.classList.contains('hidden')){clearSplash();if(S.installed)desktop();else installer(true)}},12000);
 el.innerHTML='<div class="bios"><pre id="bl"></pre></div><div class="splash" id="sp"><div style="width:84px;height:84px">'+LOGO+'</div><div class="wordmark">ORION</div><div class="pbar"><i id="pb"></i></div><div class="bydatum">'+DMARK+'by DATUM</div></div><div class="skip">'+esc(t('tap_skip'))+'</div>';
 let skip=false;const sk=()=>{skip=true};el.addEventListener('pointerdown',sk,{once:true});
 const bl=$('#bl');const line=s=>{bl.innerHTML+=s+'\n'};
 const w=ms=>skip?0:sleep(D(ms));
 line(esc(t('bios_1')));await w(350);line(esc(t('bios_2')));await w(400);
 line('cpu: '+(navigator.hardwareConcurrency||'?')+' cores   mem: '+(navigator.deviceMemory?navigator.deviceMemory+' GB':'n/a')+'   disk: '+(S.installed?'vda ('+S.disk.name+')':'live'));await w(350);
 const msgs=S.installed?['[ <span class=ok>OK</span> ] Mounted / (orionfs)','[ <span class=ok>OK</span> ] Loaded kernel modules','[ <span class=ok>OK</span> ] Started window manager','[ <span class=ok>OK</span> ] Started session services','[ <span class=ok>OK</span> ] Reached target graphical']:['[ <span class=ok>OK</span> ] Mounted live image','[ <span class=ok>OK</span> ] Loaded kernel modules','[ <span class=ok>OK</span> ] Started installer service'];
 for(const m of msgs){if(my!==bootToken)return;line(m);await w(220)}
 line(esc(S.installed?t('boot_sys'):t('boot_live')));await w(300);
 if(my!==bootToken)return;
 $('#sp').classList.add('on');const pb=$('#pb');let p=0;
 while(p<100){if(my!==bootToken)return;p+=skip?100:(8+Math.random()*14);if(p>100)p=100;pb.style.width=p+'%';await sleep(skip?0:D(120))}
 await sleep(D(350));if(my!==bootToken)return;
 if(location.hash==='#setup'){try{installer(true)}catch(e){clearSplash();try{show('installer')}catch(e2){}}return}
 if(S.installed){try{S.boots++;save(true);desktop()}catch(e){clearSplash();try{show('login')}catch(e2){}}}
 else{try{firstRun()}catch(e){clearSplash();try{show('installer')}catch(e2){}}}}
/* ---------- installer ---------- */
let inst=null;
function newInst(){return {step:0,lang:S.lang,disk:0,mode:'erase',size:0,name:'',uname:'',unameEdited:false,host:'orion-pc',pass:'',pass2:'',err:{},running:false,cancelled:false}}
async function diskInfo(){let q=0,u=0;try{const e=await navigator.storage.estimate();q=e.quota||0;u=e.usage||0}catch(e){}return q?{q,u}:{q:0,u:0}}
async function installer(fresh){
 clearSplash();if(fresh||!inst)inst=newInst();show('installer');
 if(inst.size===0){inst.size=32}
 inst.real=await diskInfo();renderInst()}
const STEPS=['ins_lang','ins_license','ins_network','ins_disk','ins_user','ins_personal','ins_lucid','ins_review','ins_install','ins_done'];
const SK=i=>STEPS[i].slice(4);
const DISKS=()=>[{id:0,name:t('d_disk1'),total:64},{id:1,name:t('d_disk2'),total:Math.max(8,Math.round((inst.real.q||0)/1073741824))||16}];
function renderInst(){
 const el=$('#installer');const st=inst.step;
 const side='<div class="iside"><div class="brand"><div style="width:34px;height:34px">'+LOGO+'</div><b>ORION</b></div><div class="steps">'+STEPS.map((k,i)=>'<div class="istep '+(i===st?'on':i<st?'done':'')+'"><i>'+(i<st?'✓':i+1)+'</i><span>'+esc(t(k))+'</span></div>').join('')+'</div></div>';
 el.innerHTML='<div class="wall w0" style="position:absolute"></div><div class="inst"><div class="icard glass">'+side+'<div class="imain"><div class="ibody" id="ib"></div><div class="ifoot" id="if"></div></div></div></div>';
 el.firstChild.replaceWith(wallEl(S.settings.wall||0));
 const ib=$('#ib'),ft=$('#if');const K=SK(st);const bk=st>0&&K!=='install'&&K!=='done',canc=K!=='done';
 const foot=(nextLab,nextOk=true)=>{ft.innerHTML='<button class="btn" id="bBack" '+(bk?'':'style="visibility:hidden"')+'>'+esc(t('back'))+'</button><span class="sp"></span>'+(canc?'<button class="btn" id="bCancel">'+esc(t('cancel'))+'</button>':'')+'<button class="btn pri" id="bNext" '+(nextOk?'':'disabled')+'>'+esc(nextLab)+'</button>';
  $('#bBack').onclick=()=>{inst.step--;renderInst()};const c=$('#bCancel');if(c)c.onclick=cancelInst;$('#bNext').onclick=nextInst};
 
