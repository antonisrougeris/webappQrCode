import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { readFileSync } from "node:fs";

const source = readFileSync("src/services/customerPush.ts", "utf8");
const nav = readFileSync("src/components/initNav.ts", "utf8");
const start = source.indexOf("async function unsubscribeExistingCustomerPush()");
const end = source.indexOf("export async function testCustomerPush()", start);
assert.ok(start >= 0 && end > start);
const code = source.slice(start, end).replace("export async function", "async function");

function fixture({device = {uid:"owner",token:"token"}, serverFails = false, workerPath = "/customer-messaging-sw.js", localFails = false, noRegistration = false, uid = "owner", noSubscription = false} = {}) {
  const calls = [];
  let record = device;
  const subscription = {async unsubscribe(){calls.push("unsubscribe");if(localFails)throw Error("push manager failed");return true;}};
  const reg = {active:{scriptURL:"https://skanare.com"+workerPath+"?v=3"},pushManager:{async getSubscription(){calls.push("getSubscription");return noSubscription?null:subscription;}}};
  const context = {
    URL, KEY:"skanare-live-device",
    saved:()=>record, firebaseAuth:{currentUser:{uid}},
    navigator:{serviceWorker:{async getRegistration(path){assert.equal(path,"/");return noRegistration?undefined:reg;},register(){throw Error("must not register a worker");}}},
    async request(action,method,token){calls.push([action,method,token]);if(serverFails)throw Error("offline");},
    localStorage:{removeItem(){calls.push("remove");record=null;}},
    console:{warn(){}},
  };
  return {calls, run:vm.runInNewContext(code+"\n disableCustomerPush",context)};
}
test("logout revokes server token and unsubscribes existing customer worker without registering a default worker",async()=>{
  const {run,calls}=fixture();
  await run();
  assert.deepEqual(calls,[["subscription","DELETE","token"],"getSubscription","unsubscribe","remove"]);
});
test("server revocation succeeds even when browser push cleanup fails or no worker exists",async()=>{
  for(const options of [{localFails:true},{noRegistration:true},{workerPath:"/firebase-messaging-sw.js"}]){
    const {run,calls}=fixture(options);
    await run();
    assert.equal(calls.at(-1),"remove");
    if(options.workerPath)assert.ok(!calls.includes("getSubscription"));
  }
});
test("local subscription can be revoked even if backend unavailable",async()=>{
  const {run,calls}=fixture({serverFails:true});
  await run();
  assert.ok(calls.includes("unsubscribe"));
  assert.equal(calls.at(-1),"remove");
});
test("failed revocation retains saved token for retry and never touches admin worker",async()=>{
  const {run,calls}=fixture({serverFails:true,workerPath:"/firebase-messaging-sw.js"});
  await assert.rejects(run,/Could not disable scan alerts/);
  assert.deepEqual(calls,[["subscription","DELETE","token"]]);
});
test("no saved customer device means no API or push work",async()=>{
  const {run,calls}=fixture({device:null});
  await run();
  assert.deepEqual(calls,[]);
});
test("no existing push subscription does not create one",async()=>{
  const {run,calls}=fixture({noSubscription:true});
  await run();
  assert.deepEqual(calls,[["subscription","DELETE","token"],"getSubscription","remove"]);
});
test("logout catches notification cleanup separately before Firebase auth sign-out",()=>{
  assert.match(nav,/try \{\s*await disableCustomerPush\(\);\s*\} catch \(error\) \{[\s\S]*?pushCleanupFailed = true;[\s\S]*?\}\s*await signOut\(firebaseAuth\)/);
  assert.match(nav,/if \(pushCleanupFailed\) \{/);
  assert.doesNotMatch(code,/await deleteToken\(|\.register\(/);
});
