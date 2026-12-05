import test from 'node:test';
import assert from 'node:assert/strict';
import {createClay,encodeField,decodeField,validDab,EPS} from '../public/clay-model.js';
import {readFile} from 'node:fs/promises';
test('browser and worker share identical material code',async()=>assert.equal(await readFile(new URL('../public/clay-model.js',import.meta.url),'utf8'),await readFile(new URL('../backend/clay-model.js',import.meta.url),'utf8')));
test('deterministic starting sculpture and field encoding',()=>{const a=createClay(),b=createClay();assert.deepEqual(a.initial,b.initial);assert.deepEqual(decodeField(encodeField(a.initial)),a.initial);assert.equal(a.budget,b.budget);assert(a.budget>0)});
test('maximum brush consumes but cannot exceed the material share',()=>{const m=createClay(),f=m.initial.slice();let spent=0;for(let i=0;i<200;i++){spent+=m.deform(f,0,0,.32,'carve',1.4,Math.max(0,m.budget-spent));if(m.budget-spent<=EPS)break}assert(Math.abs(spent-m.budget)<EPS);const before=f.slice();assert.equal(m.deform(f,.6,.2,.32,'add',1.4,0),0);assert.deepEqual(f,before)});
test('addition, pressing and smoothing all consume displacement',()=>{const m=createClay(),f=m.initial.slice();for(const mode of ['carve','add','press','smooth'])assert(m.deform(f,.1,.1,.19,mode,1,.04)>0)});
test('bounds validation rejects invalid samples',()=>{assert(validDab([0,0,.17,'press',1]));for(const d of [[0,0,1,'carve',1],[NaN,0,.17,'press',1],[0,0,.17,'erase',1],[0,0,.17,'press',-1],[3,0,.17,'add',1]])assert(!validDab(d))});
