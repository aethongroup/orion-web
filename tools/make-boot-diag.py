#!/usr/bin/env python3
"""Write tests/boot-diag.html: the live shell plus an error hook and a boot-error recorder.

Used to catch a boot crash with its message and stack, which a normal load swallows
(boot() catches the error and shows the login screen). Load it, read window.__bootErr
and window.__errs, then delete it - it is a copy of index.html and goes stale.

  python3 tools/make-boot-diag.py && ./tools/ship.sh
  ... open /tests/boot-diag.html, read window.__bootErr ...
  rm tests/boot-diag.html && ./tools/ship.sh
"""
import os
root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
src = open(os.path.join(root, 'index.html'), encoding='utf-8').read()
hook = ('<head><script>window.__errs=[];'
        'window.addEventListener("error",function(e){window.__errs.push(String(e.message)+" @line "+e.lineno)});'
        'window.addEventListener("unhandledrejection",function(e){window.__errs.push("rejection: "+String((e.reason&&e.reason.message)||e.reason))});'
        '</script>')
assert src.count('<head>') == 1
out = src.replace('<head>', hook)
pairs = [
  ("if(S.installed){try{S.boots++;save(true);desktop()}catch(e){clearSplash();try{show('login')}catch(e2){}}}",
   "if(S.installed){try{S.boots++;save(true);desktop()}catch(e){window.__bootErr=String(e)+' | '+String(e&&e.stack||'').split('\\n').slice(0,3).join(' >> ');clearSplash();try{show('login')}catch(e2){}}}"),
  ("try{if(deskBuilt)desktop();else desktop()}catch(e){try{show('login')}catch(e2){}}",
   "try{if(deskBuilt)desktop();else desktop()}catch(e){window.__bootErr2=String(e)+' | '+String(e&&e.stack||'').split('\\n').slice(0,3).join(' >> ');try{show('login')}catch(e2){}}"),
]
for old, new in pairs:
    assert out.count(old) == 1, old[:60]
    out = out.replace(old, new)
open(os.path.join(root, 'tests', 'boot-diag.html'), 'w', encoding='utf-8').write(out)
print('tests/boot-diag.html written from the current index.html')
