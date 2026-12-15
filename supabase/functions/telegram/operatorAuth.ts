export async function signRequest(secret:string, timestamp:string, body:string):Promise<string> {
  const key=await crypto.subtle.importKey('raw',new TextEncoder().encode(secret),{name:'HMAC',hash:'SHA-256'},false,['sign']);
  const signature=await crypto.subtle.sign('HMAC',key,new TextEncoder().encode(timestamp+'\n'+body));
  return Array.from(new Uint8Array(signature),b=>b.toString(16).padStart(2,'0')).join('');
}
export async function authenticatedRequest(secret:string, timestamp:string, body:string, signature:string, now=Date.now()/1000):Promise<boolean> {
  if(secret.length<64 || !/^\d{10,12}$/.test(timestamp)||Math.abs(now-Number(timestamp))>60||! /^[a-f0-9]{64}$/.test(signature)) return false;
  const expected=await signRequest(secret,timestamp,body);
  let diff=0; for(let i=0;i<64;i++) diff|=expected.charCodeAt(i)^signature.charCodeAt(i);
  return diff===0;
}
