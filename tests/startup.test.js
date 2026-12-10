import test from 'node:test';
import assert from 'node:assert/strict';
import { startupLines } from '../src/cli/runtime.js';

const tools=['Git','Node.js','npm','Codex CLI','Claude Code','OpenCode','VS Code'].map((name,index)=>({id:String(index),name,installed:index!==5,healthy:index%3!==0,version:'1.0.'+index}));
const stripAnsi=value=>value.replace(/\x1b\[[0-9;]*m/g,'');
const visibleWidth=lines=>lines.reduce((widest,line)=>Math.max(widest,stripAnsi(line).length),0);
const dots=lines=>lines.join('').split('\u25cf').length-1;
const sizes=[[80,24],[100,30],[120,40],[155,49],[160,60],[200,80],[240,80],[400,120],[60,20],[48,24]];

for(const [columns,rows] of sizes){
 test(`startup screen fits ${columns}x${rows}`,()=>{
  const lines=startupLines({columns,rows,tools});
  assert.ok(lines.length<=rows,`rendered ${lines.length} lines for ${rows} rows`);
  assert.ok(visibleWidth(lines)<=columns,`rendered ${visibleWidth(lines)} columns for ${columns}`);
 });
}

test('portrait grows with a taller viewport and never upscales past the source',()=>{
 const art=rows=>dots(startupLines({columns:160,rows,tools}));
 assert.ok(art(49)<art(60),'a taller viewport should show a larger portrait');
 assert.equal(art(400),art(120),'the portrait should not upscale past its native 50 rows');
 assert.ok(art(400)>0);
});

test('portrait is dropped on short screens and can be switched off',()=>{
 assert.equal(dots(startupLines({columns:80,rows:24,tools})),0);
 assert.equal(dots(startupLines({columns:160,rows:60,tools,showArtwork:false})),0);
 assert.ok(dots(startupLines({columns:160,rows:60,tools}))>0);
 assert.ok(dots(startupLines({columns:120,rows:30,tools}))>0,'a 30-row terminal should still show a portrait');
});

test('monochrome and narrow terminals fall back to the compact mark',()=>{
 const mono=startupLines({columns:160,rows:60,tools,color:false});
 const narrow=startupLines({columns:52,rows:60,tools});
 for(const lines of [mono,narrow]){assert.equal(dots(lines),0);assert.ok(lines.join('\n').includes('REMOTE RONIN'));}
 assert.ok(!mono.join('').includes('\x1b['),'monochrome output must not contain ANSI escapes');
});

test('quick commands are listed on the start screen with what each does',()=>{
 const text=startupLines({columns:120,rows:40,tools,color:false}).join('\n');
 assert.match(text,/QUICK COMMANDS/);
 for(const [command,description] of [['/setup verify','Check all, change nothing'],['/setup repair --yes','Retry only failed parts'],['/remote open','Turn on phone access'],['/help','Every command']]){
  assert.ok(text.includes(command)&&text.includes(description),`missing ${command}`);
 }
 const narrow=startupLines({columns:60,rows:40,tools,color:false}).join('\n');
 assert.match(narrow,/\/setup verify/,'narrow terminals list one command per line');
 // Short screens give the commands priority over the portrait.
 assert.match(startupLines({columns:120,rows:30,tools,color:false}).join('\n'),/QUICK COMMANDS/);
});

test('the portrait is never dropped for the quick commands: wide terminals show both side by side',()=>{
 for(const [columns,rows] of [[120,30],[155,49],[200,80]]){
  const lines=startupLines({columns,rows,tools});
  const text=lines.map(stripAnsi).join('\n');
  assert.ok(dots(lines)>0,`portrait missing at ${columns}x${rows}`);
  assert.match(text,/QUICK COMMANDS/);
  assert.ok(lines.some(line=>line.includes('\u25cf')&&stripAnsi(line).includes('/setup')),'commands should sit beside the portrait');
 }
});
