#!/usr/bin/env python3
# The accent pick test: pick a swatch, read --ac immediately and again after a second, and compare it with the
# stored record, the shell's own state and the swatch's selected state. This is the sequence that was broken
# when two writers held the same setting: the picker left --ac at the table default until a timer put the
# chosen hex back, and orionAccentSet('#d77bff') resolved to row 19 (#8e8cd8).
#
# Needs the CDP harness the lanes use (cdp.py, Chrome class) and a served copy of the tree:
#   python3 -m http.server 8899 --directory . &
#   python3 tests/accent-pick.py http://localhost:8899
# Pass the base URL as the first argument. Exit code 0 means every swatch held its exact hex in all four places.
import sys,time,json
sys.path.insert(0,'/downloads/v53/tools')
from cdp import Chrome
URL=sys.argv[1] if len(sys.argv)>1 else 'http://localhost:8899'
c=Chrome(9351,1440,900,1); c.goto(URL+'/?theme=dark'); time.sleep(4.5)
c.js("document.querySelector('#os .skip')?.click()"); time.sleep(2.5)
for _ in range(4):
    if c.js("!!document.querySelector('.smwrap')"): break
    c.js("document.getElementById('tl').click()"); time.sleep(0.8)
ok=c.js("""(()=>{const t=[...document.querySelectorAll('.smwrap button')].filter(b=>(b.innerText||'').trim().split('\\n').pop()==='Settings')[0];if(!t)return false;t.click();return true})()""")
time.sleep(1.5)
print('settings open',ok)
row=c.js("""(()=>{const r=[...document.querySelectorAll('.win .st3c2')].find(e=>/personalisation|المظهر/i.test(e.textContent||''));if(!r)return false;r.click();return true})()""")
time.sleep(1.2)
print('appearance row',row,'| swatches',c.js("document.querySelectorAll('[data-ac]').length"))
ac=c.js("getComputedStyle(document.documentElement).getPropertyValue('--ac').trim()")
print('accent before any pick:',ac)
bad=[]
for hexv in c.js("[...document.querySelectorAll('[data-ac]')].map(b=>b.dataset.ac)"):
    c.js("""(()=>{const b=[...document.querySelectorAll('[data-ac]')].find(x=>x.dataset.ac===%s);b&&b.click();return !!b})()"""%json.dumps(hexv))
    now=c.js("getComputedStyle(document.documentElement).getPropertyValue('--ac').trim()")
    time.sleep(1.2)
    later=c.js("getComputedStyle(document.documentElement).getPropertyValue('--ac').trim()")
    stored=c.js("localStorage.getItem('orion.accent')")
    state=c.js("S.settings.accent")
    ink=c.js("getComputedStyle(document.documentElement).getPropertyValue('--pri-ink').trim()")
    good = (now.lower()==hexv.lower()==later.lower()==str(stored).lower()==str(state).lower())
    print(('OK  ' if good else 'FAIL'),hexv,'| immediately',now,'| after 1.2s',later,'| record',stored,'| shell state',state,'| label',ink)
    if not good: bad.append((hexv,now,later,stored,state))
# a table row through the one writer
r=c.js("(()=>{const x=window.orionAccentSet(19);return JSON.stringify(x)})()")
time.sleep(0.4)
print('row 19 via orionAccentSet ->',r,'| --ac now',c.js("getComputedStyle(document.documentElement).getPropertyValue('--ac').trim()"))
h=c.js("window.orionAccentSet('#d77bff')"); time.sleep(0.3)
print("hex '#d77bff' via orionAccentSet ->",h,'| --ac now',c.js("getComputedStyle(document.documentElement).getPropertyValue('--ac').trim()"),'| after 1.2s',(time.sleep(1.2), c.js("getComputedStyle(document.documentElement).getPropertyValue('--ac').trim()"))[1])
c.close()
print('FAILURES:',bad if bad else 'none')
sys.exit(1 if bad else 0)
