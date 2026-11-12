import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { execute, parseInput } from '../src/cli/runtime.js';

test('parses slash commands and quoted paths',()=>assert.deepEqual(parseInput('/project add "D:\\My App" Demo'),['project','add','D:\\My App','Demo']));
test('rejects unterminated quotes',()=>assert.throws(()=>parseInput('/project add "bad'),/Unterminated/));
test('installer refuses noninteractive changes without explicit approval',async()=>{const result=await execute(['setup','install','recommended']);assert.equal(result.ok,false);assert.equal(result.title,'SETUP APPROVAL REQUIRED');});
test('Codex Desktop setup verifies both required toggles through accessibility controls',async()=>{const script=await fs.readFile(new URL('../scripts/enable-codex-desktop-remote.ps1',import.meta.url),'utf8');assert.match(script,/TogglePattern/);assert.match(script,/Allow connections/);assert.match(script,/Keep this PC awake/);assert.match(script,/\$script:Payload\.verified/);assert.match(script,/Get-ToggleStateName/);assert.doesNotMatch(script,/SetCursorPos|mouse_event|SendKeys/);});
