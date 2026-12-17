import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { fakeProviderConfig, writeFakeScript } from "./fakeProvider.ts";

export const fakeMuse = (dir: string, scenario = "complete") => {
  const logPath = NodePath.join(dir, "requests.jsonl");
  const binary = writeFakeScript(
    dir,
    "fake-muse",
    `
import {appendFileSync} from "node:fs";
import {createInterface} from "node:readline";
const scenario=${JSON.stringify(scenario)};
const log=message=>appendFileSync(${JSON.stringify(logPath)},JSON.stringify(message)+"\\n");
if(process.argv[2]==="usage"){
  if(scenario==="signed-out"){
    console.error("not logged in: run muse login first");
    process.exit(1);
  }
  console.log(JSON.stringify({allowance:{tier:"Standard"}}));
  process.exit(0);
}
if(process.argv.slice(2).join(" ")!=="serve --preset test") process.exit(2);
const send=frame=>console.log(JSON.stringify({jsonrpc:"2.0",...frame}));
const sessionId="s1",turnId="t1";
const notify=(method,params)=>send({method,params:{sessionId,...params}});
const complete=()=>notify("turn/completed",{turnId,terminal:"completed"});
const item=(event,itemId,kind,fields={})=>notify("item/"+event,{item:{
  itemId,kind,turnId,status:event==="completed"?"completed":"inProgress",...fields,
}});
const run=()=>{
  if(scenario==="fail") return notify("turn/completed",{turnId,terminal:"failed",error:{message:"model unavailable"}});
  if(scenario==="interactive") return send({id:"permission",method:"approval/request",params:{
    sessionId,turnId,approvalId:"a1",currentRequirementId:{approvalId:"a1",sourceIndex:3},
    toolName:"bash",subject:{command:"pwd"},rawArgs:"{}",
    availableChoices:[{choiceId:"yes",label:"Run",decision:"approved"},{choiceId:"no",label:"Deny",decision:"denied"}],
  }});
  item("started","r","reasoning");
  notify("item/delta",{itemId:"r",field:"summary.0",delta:"Thinking"});
  item("completed","r","reasoning",{summary:["Thinking"]});
  const cmd={tool:"bash",args:JSON.stringify({command:"pwd"})};
  item("started","cmd","toolCall",cmd);
  item("updated","cmd","toolCall",{...cmd,visibleOutput:"root"});
  item("completed","cmd","toolCall",cmd);
  item("completed","patch","toolCall",{tool:"apply_patch"});
  item("completed","search","webSearch",{text:"docs"});
  item("started","a","agentMessage");
  notify("item/delta",{itemId:"a",delta:"Hel"});
  if(scenario==="wait") return;
  item("completed","a","agentMessage",{text:"Hello"});
  notify("session/contextUsage",{usedTokens:29,windowTokens:8192});
  notify("session/tokenUsage",{turnId,promptTokens:30,usage:{inputTokens:30,cacheReadTokens:5,outputTokens:8}});
  complete();
};
for await (const line of createInterface({input:process.stdin})){
  const message=JSON.parse(line);
  log(message);
  const {id,method}=message;
  const reply=result=>send({id,result});
  switch(method){
    case "initialize":reply({serverInfo:{version:"1.5.0"},grantedCapabilities:["sessionMcp"]}); break;
    case "model/list":reply({providerId:"meta",models:[
      {modelId:"ember",displayLabel:"Ember",isDefault:true,variants:["none","low","high"],
        defaultReasoningEffort:"low",reasoningEffortVariants:[{tier:"low"}]},
      {modelId:"spark",displayLabel:"Spark",isDefault:false,variants:"unknown"},
    ]}); break;
    case "session/resume":
      if(scenario==="missing") {
        send({id,error:{code:-32011,message:"session not found"}});
        break;
      }
      reply({session:{sessionId,approvalMode:{mode:"allowAll"}}});break;
    case "session/start":reply({session:{sessionId}});break;
    case "session/setApprovalMode":
    case "turn/interrupt":reply({status:"accepted"});break;
    case "turn/start":
      reply({turnId});
      notify("turn/started",{turnId});
      run();
      break;
    case "approval/decide":
      reply({status:"accepted"});
      send({id:"question",method:"userInput/request",params:{sessionId,turnId,userInputId:"q1",
        questions:[{id:"color",header:"Color",question:"Which color?",
          options:[{label:"Blue"}],selection:{mode:"single"}}],
      }});
      break;
    case "userInput/cancel":
    case "userInput/answer":reply({status:"accepted"});complete();break;
  }
}
`,
  );

  const calls = () =>
    NodeFS.readFileSync(logPath, "utf8")
      .trim()
      .split("\n")
      .map((line): unknown => JSON.parse(line));
  const config = {
    ...fakeProviderConfig("muse", "muse", binary),
    launchArgs: "--preset test",
    shadowHomePath: dir,
  };

  return { config, calls };
};
