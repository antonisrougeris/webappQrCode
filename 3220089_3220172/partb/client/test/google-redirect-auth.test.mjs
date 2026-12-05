import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import ts from "typescript";

const source = readFileSync("src/services/google-auth.ts", "utf8");
const js = ts.transpileModule(source, {compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText;
const KEY = "skanare-google-redirect-v1";
function fixture({ua="Chrome/130 Safari/537.36", platform="Win32", touches=0, domain="skanare.com", pending=false, result=true, blocked=false, failed=false}={}) {
  const calls = [], storage = new Map(), exports = {};
  const user = {uid:"existing-uid", email:"customer@example.com",displayName:"Ada Example",async getIdToken(){calls.push("idToken");return "firebase-token";}};
  const auth = {app:{options:{authDomain:domain}},currentUser:user};
  const location={protocol:"https:",hostname:"skanare.com",pathname:"/el/login"};
  if(pending) storage.set(KEY,JSON.stringify({path:location.pathname,startedAt:Date.now()}));
  const modules = {
    "firebase/auth":{
      GoogleAuthProvider:class {setCustomParameters(value){assert.equal(value.prompt,"select_account");}},
      browserLocalPersistence:"local",
      async setPersistence(){calls.push("persistence");},
      async signInWithPopup(){calls.push("popup");if(blocked)throw Object.assign(Error("blocked"),{code:"auth/popup-blocked"});return {user};},
      signInWithRedirect(){calls.push("redirect");return new Promise(()=>{});},
      async getRedirectResult(){calls.push("result");if(failed)throw Object.assign(Error("cancelled"),{code:"auth/popup-closed-by-user"});return result?{user}:null;},
      async signOut(){calls.push("signOut");},
    },
    "./firebase":{firebaseAuth:auth},
    "./api":{async login(payload){calls.push("sync");assert.equal(payload.idToken,"firebase-token");return {user:{uid:user.uid,email:user.email}};},async getMe(){return null;}},
  };
  vm.runInNewContext(js,{exports,require:id=>modules[id],document:{documentElement:{lang:"el"}},navigator:{userAgent:ua,platform,maxTouchPoints:touches},location,sessionStorage:{getItem:k=>storage.get(k)??null,setItem:(k,v)=>storage.set(k,v),removeItem:k=>storage.delete(k)},window:{setTimeout,clearTimeout,addEventListener(){}},console});
  return {api:exports,calls,storage,location};
}

test("desktop popup starts before persistence and preserves existing UID",async()=>{
  const {api,calls}=fixture();
  const promise=api.signInWithGoogleAccount();
  assert.equal(calls[0],"popup");
  assert.equal((await promise).uid,"existing-uid");
  assert.deepEqual(calls,["popup","persistence","idToken","sync"]);
});
for(const config of [{ua:"iPhone Mobile Safari/604.1"},{ua:"iPhone AppleWebKit/605.1.15 Mobile/15E148"},{ua:"Macintosh Safari/605.1",platform:"MacIntel",touches:5},{ua:"Macintosh Version/18.0 Safari/605.1",platform:"MacIntel"}]){
  test("Apple browser or home screen uses redirect with same-origin helpers: "+JSON.stringify(config),async()=>{
    const {api,calls,storage}=fixture(config);
    void api.signInWithGoogleAccount();
    await new Promise(resolve=>setImmediate(resolve));
    assert.deepEqual(calls,["persistence","redirect"]);
    assert.equal(JSON.parse(storage.get(KEY)).path,"/el/login");
  });
}
test("before configuration, legacy Firebase domain does not activate redirect",async()=>{
  const {api,calls}=fixture({ua:"iPhone Mobile Safari/604.1",domain:"qrcode-zxfxi9.firebaseapp.com"});
  await api.signInWithGoogleAccount();
  assert.equal(calls[0],"popup");
  assert.ok(!calls.includes("redirect"));
});
test("blocked desktop popup falls back to same-origin redirect",async()=>{
  const {api,calls,storage}=fixture({blocked:true});
  void api.signInWithGoogleAccount();
  await new Promise(resolve=>setImmediate(resolve));
  assert.deepEqual(calls,["popup","persistence","redirect"]);
  assert.ok(storage.has(KEY));
});
test("return syncs a real Firebase redirect result once and clears pending state",async()=>{
  const {api,calls,storage}=fixture({pending:true});
  assert.equal((await api.resumeGoogleSignIn()).uid,"existing-uid");
  assert.deepEqual(calls,["result","persistence","idToken","sync"]);
  assert.equal(storage.has(KEY),false);
  assert.equal(await api.resumeGoogleSignIn(),null);
});
for(const config of [{result:false},{failed:true}]){
  test("missing or failed redirect does not sync an old user and permits retry: "+JSON.stringify(config),async()=>{
    const {api,calls,storage}=fixture({pending:true,...config});
    await assert.rejects(api.resumeGoogleSignIn());
    assert.deepEqual(calls,["result"]);
    assert.equal(storage.has(KEY),false);
  });
}
test("login and registration both resume redirects and expose recovery",()=>{
  for(const name of ["login","register"]){
    const page=readFileSync("src/pages/"+name+"/"+name+".ts","utf8");
    assert.match(page,/if \(hasPendingGoogleRedirect\(\)\)/);
    assert.match(page,/resumeGoogleSignIn\(\)\.then/);
    assert.match(page,/recoverGooglePageOnBack\(\)/);
    assert.match(page,/watchGoogleSignIn\(statusEl\)/);
  }
});
test("FCM worker URLs retain the original Firebase project domain",()=>{
  for(const name of ["customerPush","adminPush"]){
    assert.match(readFileSync("src/services/"+name+".ts","utf8"),/projectId \+ "\.firebaseapp\.com"/);
  }
});
