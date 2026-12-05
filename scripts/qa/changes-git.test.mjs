import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, renameSync, rmSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'vite';

test('DX-08: Git real produce binarios con espacios, octales, homónimos y renombrados inequívocos', async () => {
  const server=await createServer({envDir:false,server:{middlewareMode:true},appType:'custom'});
  const {changeInfo,splitTurnDiff}=await server.ssrLoadModule('/src/lib/changes.ts');
  const parent=realpathSync(tmpdir()),dir=mkdtempSync(join(parent,'duovra-dx08-'));
  assert.equal(dirname(dir),parent);
  const git=(...args)=>execFileSync('git',args,{cwd:dir,encoding:'utf8',windowsHide:true});
  try{
    git('init','-q');git('config','user.name','QA');git('config','user.email','qa@qa.invalid');
    for(const folder of ['one','two'])mkdirSync(join(dir,folder));
    const paths=['one/same name.png','two/same name.png','mi á.png'];
    paths.forEach(path=>writeFileSync(join(dir,path),Buffer.from([0,1,2,0])));
    git('add','.');git('commit','-qm','fixture');
    paths.forEach(path=>writeFileSync(join(dir,path),Buffer.from([0,9,8,0])));
    for(const quote of ['true','false']){
      const diff=git('-c',`core.quotePath=${quote}`,'diff','--no-ext-diff','--no-textconv');
      const parsed=splitTurnDiff(diff,paths);
      assert.deepEqual(parsed.map(c=>c.path).sort(),[...paths].sort());
      parsed.forEach(change=>assert.deepEqual(changeInfo(change),{state:'available',binary:true}));
    }
    git('checkout','--','.');renameSync(join(dir,paths[0]),join(dir,'one/renamed image.png'));git('add','-A');
    const renamed=splitTurnDiff(git('diff','--cached','--find-renames','--no-ext-diff','--no-textconv'),['one/renamed image.png']);
    assert.deepEqual(renamed.map(c=>c.path),['one/renamed image.png']);
  }finally{assert.equal(dirname(dir),parent);rmSync(dir,{recursive:true,force:true});await server.close();}
});
