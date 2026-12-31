import { MATTER_COMPUTER_TEXT } from "@t3tools/contracts/matterNativeBots";

// Only the top-level phone controller opts in. Nothing here reads the device or host clipboard.
export const phoneTextScript = String.raw`
if(phoneText){
  const portable=typeof screen.sendPhoneText==="function";
  const validText=value=>typeof value==="string" && value.length<=1024 && ${MATTER_COMPUTER_TEXT}.test(value);
  const revision=()=>connected && !screen.viewOnly && !document.hidden
    ? (portable ? screen.phoneRevision || 0 : 1) : 0;
  const post=message=>window.ReactNativeWebView.postMessage(JSON.stringify(message));
  let previous=0, pending, lastId;
  const announce=()=>{
    const current=revision();
    if(previous===current)return;
    pending=undefined;
    previous=current;
    post({type:"phoneReady",mode:portable?"browser":"desktop",revision:current});
  };
  screen.addEventListener("connect",announce);
  screen.addEventListener("phoneTarget",announce);
  screen.addEventListener("disconnect",announce);
  document.addEventListener("visibilitychange",announce);

  // On iOS the native WebView injects a MessageEvent with no sender or origin.
  window.addEventListener("message",event=>{
    if(event.source!=null || event.origin || !revision() || typeof event.data!=="string" || event.data.length>4096)return;
    let request;
    try{request=JSON.parse(event.data)}catch{return}
    if(!request || request.revision!==revision())return;
    const {type,id,value}=request;
    if(typeof id!=="string" || !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(id) || id===lastId)return;
    const insert=type==="phoneInsert";
    if(insert ? !validText(value) : type!=="phoneSelection" || value!==undefined)return;
    lastId=id;
    const result={type:"phoneResult",id,revision:request.revision};
    if(!portable){
      if(!insert || /[\t\r\n\u2028\u2029]/u.test(value))return post({...result,ok:false});
      try{sendText(value)}catch{return post({...result,ok:false})}
      post({...result,ok:true});
      return;
    }
    pending={id,insert,revision:request.revision,expires:Date.now()+10000};
    if(!screen.sendPhoneText({type,id,revision:request.revision,value})){
      pending=undefined;
      post({...result,ok:false});
    }
  });
  if(portable)screen.phoneResult=reply=>{
    if(!pending || reply.id!==pending.id || reply.revision!==pending.revision || reply.revision!==revision())return;
    const {insert,expires}=pending;
    pending=undefined;
    if(Date.now()>expires)return;
    const ok=reply.ok===true && (insert || validText(reply.value));
    post({type:"phoneResult",id:reply.id,revision:reply.revision,ok,value:ok&&!insert?reply.value:undefined});
  };

  // Phone paste must pass through the same native confirmation as the menu action.
  const blockPaste=event=>{
    if(event.type!=="paste" && !/insertFrom(Paste|Drop)/.test(event.inputType))return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if(event.target===keys)keys.value="";
  };
  for(const type of ["paste","beforeinput","input"])document.addEventListener(type,blockPaste,true);
}
`;
