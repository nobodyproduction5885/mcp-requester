import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { configureConnection } from '../dist/db.js';
import { initializeSchema } from '../dist/migrations.js';
import { registerProject, registerPrincipal } from '../dist/admin.js';
import { authenticate } from '../dist/auth.js';
import { RequesterService } from '../dist/service.js';
import assert from 'node:assert/strict';
export function fixture(t) {
  const dir=mkdtempSync(join(tmpdir(),'requester-disposable-test-'));
  const path=join(dir,'test.sqlite');
  // Deliberately test-only: production openDatabase retains its Node24/SQLite
  // floor. Core tests use real SQLite, including on an older evaluation runtime.
  const db=new DatabaseSync(path);configureConnection(db);initializeSchema(db);
  const credentials={};
  for(const letter of ['a','b','c']) {
    const projectId=`repo-${letter}`,principalId=`repo-${letter}-agent`;
    registerProject(db,{projectId,displayName:`Synthetic ${letter}`});
    credentials[letter]={principalId,projectId,token:registerPrincipal(db,principalId,'project',projectId)};
  }
  credentials.owner={principalId:'test-owner',token:registerPrincipal(db,'test-owner','owner',null)};
  credentials.admin={principalId:'test-admin',token:registerPrincipal(db,'test-admin','admin',null)};
  const connections=[db];
  const service=(name='a',conn=db,overrides={})=>new RequesterService(conn,authenticate(conn,{...credentials[name],...overrides}));
  const a=service('a'),b=service('b'),c=service('c'),owner=service('owner'),admin=service('admin');
  let closed=false;
  const close=()=>{if(closed)return;closed=true;for(const conn of connections){try{conn.close();}catch{}}rmSync(dir,{recursive:true,force:true});};
  t?.after(close);
  return {dir,path,db,credentials,a,b,c,owner,admin,service,close,connection:()=>{const conn=new DatabaseSync(path);configureConnection(conn);connections.push(conn);return conn;}};
}
export const request=(key='request:1',extra={})=>({targetProjectId:'repo-b',subject:'Stable identifiers',body:'Need stable source identifiers.',idempotencyKey:key,...extra});
export const response=(id,key='response:1',extra={})=>({requestId:id,requestRevision:1,expectedRevision:0,disposition:'answered',body:'Use source-id mode.',idempotencyKey:key,...extra});
export const report=(id,key='report:1',extra={})=>({requestId:id,responseRevision:1,expectedRevision:0,outcome:'partly_helped',body:'Top-level IDs were stable; nested IDs still changed.',idempotencyKey:key,...extra});
export const revise=(id,expectedRevision=1,key='revise:1',extra={})=>({requestId:id,expectedRevision,subject:'Updated stable identifiers',body:'Also preserve nested identifiers.',idempotencyKey:key,...extra});
export function expectCode(fn,code) { assert.throws(fn,error=>{assert.equal(error.code,code);return true;}); }
export function counts(db) {return Object.fromEntries(['requests','request_revisions','response_revisions','report_revisions','change_events','idempotency_receipts'].map(table=>[table,Number(db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get().n)]));}
