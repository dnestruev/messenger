import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const read = p => readFileSync(new URL('../../'+p, import.meta.url), 'utf8');
const ids = ["l_frost","l_blizzard","l_polar","l_aurora","l_crystal","l_solstice"];
const js=read('js/main.js'), html=read('index.html'), css=read('css/winter-2027.css'), sql=read('update-33.sql');
test('winter kinds match SQL, icons, CSS and mock',()=>{
  for (const id of ids) {
    const row=js.match(new RegExp('\\["'+id+'","[^"]+","([^"]+)"'));
    assert.ok(row, id);
    assert.ok(html.includes('id="i-'+row[1]+'"'));
    assert.ok(css.includes('.role.'+id.replace('_','-')));
    assert.ok(sql.includes("('"+id+"',"));
    assert.ok(read('tests/app/server.mjs').includes("'"+id+"'"));
  }
  assert.ok(sql.includes('on conflict (kind) do nothing'));
  assert.ok(!/insert into public\.limited_items/i.test(sql));
});
test('winter theme and generated asset',()=>{
  assert.ok(js.includes("['winter', 'Полярная ночь', null]"));
  assert.ok(css.includes('[data-style="winter"][data-mode="dark"]'));
  const art=readFileSync(new URL('../../img/winter-2027.webp',import.meta.url));
  assert.equal(art.toString('ascii',0,4),'RIFF');
  assert.equal(art.toString('ascii',8,12),'WEBP');
  assert.ok(art.length<100000);
  const v=JSON.parse(read('version.json')).v;
  assert.ok(html.includes('css/winter-2027.css?v='+v));
  assert.ok(html.includes('js/main.js?v='+v));
});
