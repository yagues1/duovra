import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, renameSync, rmSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'vite';

test('DX-08: Git real produce binarios con espacios, octales, homónimos y renombrados inequívocos', async () => {
  const server=await createServer({envDir:false,optimizeDeps:{noDiscovery:true,include:[]},server:{middlewareMode:true,watch:null},appType:'custom'});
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

test('F6-04/F6-05: el parche copiable conserva Git real y el destino explícito de cada copia', async () => {
  const server = await createServer({envDir:false,optimizeDeps:{noDiscovery:true,include:[]},server:{middlewareMode:true,watch:null},appType:'custom'});
  const {resolveTurnChanges, rawChangePatch, splitTurnDiff} = await server.ssrLoadModule('/src/lib/changes.ts');
  const parent = realpathSync(tmpdir()), dir = mkdtempSync(join(parent, 'duovra-f6-git-'));
  const git = (args, input) => execFileSync('git', args, {cwd:dir, input, encoding:'utf8', windowsHide:true});
  try {
    git(['init','-q']);
    git(['config','core.autocrlf','false']);
    git(['config','core.quotePath','true']);
    const source = Buffer.from([0, ...Array.from({length: 255}, (_, i) => i)]);
    const renamed = 'á rename.txt', destination = 'large b/tail.png';
    writeFileSync(join(dir,'old name.png'), source);
    writeFileSync(join(dir,'tail.png'), Buffer.from([0,1,0,1]));
    writeFileSync(join(dir,renamed), 'rename original\n');
    writeFileSync(join(dir,'text file.txt'), 'old\n');
    git(['add','.']);
    git(['-c','user.name=QA','-c','user.email=qa@qa.invalid','-c','commit.gpgsign=false','-c','core.hooksPath=.git/disabled','commit','-qm','fixture']);
    mkdirSync(join(dir,'large b'));
    writeFileSync(join(dir,destination), source);
    writeFileSync(join(dir,'tail.png'), Buffer.from([0,9,0,9]));
    renameSync(join(dir,renamed), join(dir,'ñ renamed file.txt'));
    writeFileSync(join(dir,'text file.txt'), 'new\n');
    git(['add','-A']);
    const diff = git(['diff','--cached','--binary','--find-copies-harder','--no-ext-diff','--no-textconv']);
    assert.match(diff, /^copy from old name\.png\ncopy to large b\/tail\.png$/m);
    assert.match(diff, /^GIT binary patch$/m);
    assert.match(diff, /\\303\\261 renamed file\.txt/);
    const events = [
      {id:'root',kind:'file_change',status:'completed',changes:[{path:'tail.png',kind:'update'}],changeSequence:1},
      {id:'diff',kind:'diff',status:'completed',diff,changeSequence:2},
    ];
    const result = resolveTurnChanges(events);
    const copied = rawChangePatch(result.full);
    assert.equal(copied, diff);
    assert.match(git(['apply','--stat','--summary','-'], copied), /text file\.txt/);
    const byPath = new Map(result.changes.map(c => [c.path, c]));
    assert.match(byPath.get('tail.png').diff, /^diff --git a\/tail\.png b\/tail\.png\n/);
    assert.match(byPath.get(destination).diff, /^copy to large b\/tail\.png$/m);
    assert.match(byPath.get('ñ renamed file.txt').diff, /^rename to /m);
    for (const change of result.changes) {
      const part = rawChangePatch(change);
      assert.equal(part, change.diff);
      git(['apply','--stat','--summary','-'], part);
    }
    const originalCrlf = diff.replaceAll('\n', '\r\n');
    assert.equal(splitTurnDiff(originalCrlf).map(c=>c.diff).join(''), originalCrlf);
  } finally {
    assert.equal(dirname(dir),parent);
    rmSync(dir,{recursive:true,force:true});
    await server.close();
  }
});
