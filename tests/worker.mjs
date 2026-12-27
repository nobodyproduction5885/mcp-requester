// Test-only subprocess. Uses disposable databases, never a production bypass.
import {DatabaseSync} from 'node:sqlite';import {configureConnection} from '../dist/db.js';import {authenticate} from '../dist/auth.js';import {RequesterService} from '../dist/service.js';import {publicError} from '../dist/errors.js';import {randomUUID} from 'node:crypto';
let db,service;
process.on('message',message=>{
 try{
  if(message.action==='init'){db=new DatabaseSync(message.path);configureConnection(db,1000);service=new RequesterService(db,authenticate(db,message.credentials));process.send({ready:true});}
  if(message.action==='respond'){try{process.send({result:service.respond(message.input)});}catch(error){process.send({error:publicError(error)});}db.close();process.disconnect();}
  if(message.action==='commit'){const result=service.request(message.input);process.send({committed:result});}
  if(message.action==='lock'){db.exec('BEGIN IMMEDIATE');process.send({locked:true});}
  if(message.action==='uncommitted'){db.exec('BEGIN IMMEDIATE');db.prepare('INSERT INTO requests VALUES (?,?,?,?)').run(randomUUID(),'repo-a','repo-b',new Date().toISOString());process.send({uncommitted:true});}
  if(message.action==='release'){db.exec('ROLLBACK');db.close();process.disconnect();}
 }catch(error){process.send({fatal:publicError(error)});process.exitCode=1;process.disconnect();}
});
