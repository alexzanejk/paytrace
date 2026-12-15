/** Keep operator work outside the worker's 30s response and isolate it from receipt matching. */
export async function pollOcr(deps:{imageNext:()=>Promise<unknown[]>;legacyNext:(limit:number)=>Promise<unknown[]>;schedule:()=>void},limit:number):Promise<unknown[]> {
  const images=await deps.imageNext().catch(()=>[]);
  let receipts:unknown[];
  try{receipts=await deps.legacyNext(Math.max(1,limit-images.length));}
  catch(error){if(!images.length)throw error;receipts=[];}
  try{deps.schedule();}catch{/* Queue leases retain work for the next poll; never lose a receipt batch. */}
  return [...images,...receipts];
}

export async function completeOcr(deps:{isReceipt:(id:string)=>Promise<boolean>;legacyDone:(id:string,text:string,ok:boolean)=>Promise<unknown>;imageDone:(id:string,text:string,ok:boolean)=>Promise<boolean>;schedule:()=>void},id:string,text:string,ok:boolean):Promise<{operator:boolean;data:unknown}> {
  if(await deps.isReceipt(id)) return {operator:false,data:await deps.legacyDone(id,text,ok)};
  if(!await deps.imageDone(id,text,ok)) throw new Error('unknown operator image');
  try{deps.schedule();}catch{/* The image remains ready for the next poll. */}
  return {operator:true,data:{status:'operator_request'}};
}
