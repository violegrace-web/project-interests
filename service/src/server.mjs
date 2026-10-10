import http from 'node:http';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {readConfig} from './config.mjs';
import {createPool,assertRuntimeRole,readiness} from './database.mjs';
import {createHandler} from './app.mjs';

export async function start({config=readConfig(),logger=console}={}){
 const pool=createPool(config.database);
 try{await assertRuntimeRole(pool);if(!await readiness(pool))throw new Error('Apply service migrations before starting the API.');}catch(error){await pool.end();throw error;}
 const server=http.createServer(createHandler({pool,config,logger}));server.requestTimeout=config.requestTimeout;server.headersTimeout=Math.min(10000,config.requestTimeout);server.keepAliveTimeout=5000;server.maxRequestsPerSocket=1000;server.maxHeadersCount=40;
 await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(config.port,config.host,resolve);});
 let closing=false;const close=async()=>{if(closing)return;closing=true;const timer=setTimeout(()=>server.closeAllConnections(),25000);timer.unref();await new Promise(resolve=>server.close(resolve));clearTimeout(timer);await pool.end();};
 return {server,pool,close};
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 const app=await start();console.log(JSON.stringify({event:'listening',port:app.server.address().port,payments:'disabled',nativeIssuance:'disabled'}));
 for(const signal of ['SIGINT','SIGTERM'])process.once(signal,()=>{app.close().then(()=>{process.exitCode=0;},error=>{console.error({event:'shutdown_failed',code:error.code||error.name});process.exitCode=1;});});
}
