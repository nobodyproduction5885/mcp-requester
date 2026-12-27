// These tests require the actual SDK packages and the production Node/SQLite floor.
// They are deliberately excluded by test:core, not replaced with protocol mocks.
import test from 'node:test';import assert from 'node:assert/strict';import {fileURLToPath} from 'node:url';
import {Client} from '@modelcontextprotocol/client';
import {StdioClientTransport} from '@modelcontextprotocol/client/stdio';
import {fixture,request,response,report} from './helpers.mjs';
import {requestSpec,writeResultSpec,briefResultSpec,envelopeSpec} from '../dist/domain.js';
import {parse} from '../dist/validation.js';import {schemaFor} from '../dist/mcp-schemas.js';
import {assertRuntime} from '../dist/db.js';
const serverFile=fileURLToPath(new URL('../dist/mcp.js',import.meta.url));
function integrationFixture(t){
 const f=fixture();f.transportClosers=[];
 t.after(async()=>{
  const results=await Promise.allSettled(f.transportClosers.map(close=>close()));
  try{for(const result of results)assert.equal(result.status,'fulfilled');}
  finally{f.close();}
 });
 return f;
}
async function connected(t,f,identity='a'){
 assertRuntime(f.db);
 const credentials=f.credentials[identity];const env=Object.fromEntries(Object.entries(process.env).filter(([k,v])=>!k.startsWith('REQUESTER_')&&typeof v==='string'));
 Object.assign(env,{REQUESTER_DB_PATH:f.path,REQUESTER_PRINCIPAL_ID:credentials.principalId,REQUESTER_PROJECT_TOKEN:credentials.token,REQUESTER_POLL_MS:'250'});
 if(credentials.projectId)env.REQUESTER_PROJECT_ID=credentials.projectId;
 const transport=new StdioClientTransport({command:process.execPath,args:[serverFile],env,stderr:'pipe'});
 let stderr='';transport.stderr?.on('data',chunk=>{stderr+=chunk.toString();});
 const client=new Client({name:'requester-integration-test',version:'0.1.0'},{versionNegotiation:{mode:'auto'}});
 f.transportClosers.push(async()=>{await client.close();assert.equal(stderr.includes(credentials.token),false);});
 await client.connect(transport);
 return {client,stderr:()=>stderr};
}
test('actual MCP stdio discovers exactly four tools with object output schemas',{timeout:20000},async t=>{
 const f=integrationFixture(t);const {client}=await connected(t,f);
 const list=await client.listTools();assert.deepEqual(list.tools.map(x=>x.name).sort(),['requester_brief','requester_report','requester_request','requester_respond']);
 for(const tool of list.tools){assert.equal(tool.inputSchema.type,'object');assert.equal(tool.outputSchema.type,'object');assert.ok(tool.description.length>0);}
 assert.equal(list.tools.find(x=>x.name==='requester_brief').annotations.readOnlyHint,true);
});
test('actual MCP A→B→A roundtrip, exact retry, access control and resource retrieval',{timeout:30000},async t=>{
 const f=integrationFixture(t);const a=(await connected(t,f,'a')).client,b=(await connected(t,f,'b')).client,c=(await connected(t,f,'c')).client;
 const input=request();const first=await a.callTool({name:'requester_request',arguments:input});assert.notEqual(first.isError,true);const created=parse(envelopeSpec(writeResultSpec),first.structuredContent);assert.equal(created.ok,true);
 assert.deepEqual((await a.callTool({name:'requester_request',arguments:input})).structuredContent,first.structuredContent);
 const id=created.result.requestId;const unrelated=await c.callTool({name:'requester_brief',arguments:{requestId:id}});assert.equal(unrelated.isError,true);assert.equal(unrelated.structuredContent.error.code,'NOT_FOUND');
 const answer=await b.callTool({name:'requester_respond',arguments:response(id)});assert.equal(answer.structuredContent.result.state,'awaiting_report');
 const outcome=await a.callTool({name:'requester_report',arguments:report(id)});assert.equal(outcome.structuredContent.result.state,'reported');
 const detail=await b.callTool({name:'requester_brief',arguments:{requestId:id}});assert.equal(parse(envelopeSpec(briefResultSpec),detail.structuredContent).result.exchange.report.outcome,'partly_helped');
 const resources=await b.listResources();assert.ok(resources.resources.some(r=>r.uri==='requester://brief/self'));
 const resource=await b.readResource({uri:'requester://brief/self'});const body=JSON.parse(resource.contents[0].text);assert.equal(body.result.items[0].state,'reported');
});
test('MCP rejects extra identity properties without creating records',{timeout:20000},async t=>{
 const f=integrationFixture(t);const {client}=await connected(t,f);const result=await client.callTool({name:'requester_request',arguments:{...request(),originProjectId:'repo-c'}});assert.equal(result.isError,true);assert.equal(f.a.brief().items.length,0);
});
test('MCP restart reads persisted state',{timeout:25000},async t=>{
 const f=integrationFixture(t);const first=(await connected(t,f)).client;const result=await first.callTool({name:'requester_request',arguments:request()});const id=result.structuredContent.result.requestId;await first.close();const second=(await connected(t,f)).client;const read=await second.callTool({name:'requester_brief',arguments:{requestId:id}});assert.equal(read.structuredContent.result.exchange.request.revision,1);
});
test('Zod Standard Schema bridge matches native service validation',async()=>{
 const adapter=schemaFor(requestSpec);const valid=request();assert.deepEqual((await adapter['~standard'].validate(valid)).value,parse(requestSpec,valid));
 const invalid=await adapter['~standard'].validate({...valid,originProjectId:'spoof'});assert.ok(invalid.issues.length);
 const advertised=adapter['~standard'].jsonSchema.input({target:'draft-2020-12'});assert.equal(advertised.type,'object');assert.equal(advertised.anyOf[0].additionalProperties,false);
});
