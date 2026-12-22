const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET,POST,OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type,Authorization",
  "Content-Type": "application/json; charset=utf-8"
};
const json = (data, status=200) => new Response(JSON.stringify(data), {status, headers:cors});
const enc = new TextEncoder();
const b64 = b => btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g,"-").replace(/\//g,"_").replace(/=+$/,"");
const hex = b => [...new Uint8Array(b)].map(x=>x.toString(16).padStart(2,"0")).join("");
async function sha(s){return hex(await crypto.subtle.digest("SHA-256",enc.encode(s)));}
async function hmac(secret, value){
  const key=await crypto.subtle.importKey("raw",enc.encode(secret),{name:"HMAC",hash:"SHA-256"},false,["sign"]);
  return b64(await crypto.subtle.sign("HMAC",key,enc.encode(value)));
}
async function pinHash(pin,salt){
  const key=await crypto.subtle.importKey("raw",enc.encode(pin),"PBKDF2",false,["deriveBits"]);
  const bits=await crypto.subtle.deriveBits({name:"PBKDF2",salt:enc.encode(salt),iterations:120000,hash:"SHA-256"},key,256);
  return hex(bits);
}
const dateTaipei=()=>new Intl.DateTimeFormat("en-CA",{timeZone:"Asia/Taipei",year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date());
const timeTaipei=()=>new Intl.DateTimeFormat("zh-TW",{timeZone:"Asia/Taipei",dateStyle:"short",timeStyle:"medium",hour12:false}).format(new Date());
async function body(req){try{return await req.json();}catch{return {};}}
function auth(req){return (req.headers.get("Authorization")||"").replace(/^Bearer\s+/i,"");}
async function getKiosk(env,token){
  if(!token)return null;
  const hash=await sha(token);
  return await env.DB.prepare("SELECT k.id,k.site_id,s.name AS site_name FROM kiosks k JOIN sites s ON s.id=k.site_id WHERE k.token_hash=? AND k.active=1 AND s.active=1").bind(hash).first();
}
async function admin(req,env){return !!env.ADMIN_KEY && auth(req)===env.ADMIN_KEY;}
async function challenge(env,kiosk){
  if(!env.CHALLENGE_SECRET)throw new Error("尚未設定 CHALLENGE_SECRET");
  const exp=Math.floor(Date.now()/1000)+40, nonce=crypto.randomUUID();
  const payload=b64(enc.encode(JSON.stringify({k:kiosk.id,s:kiosk.site_id,e:exp,n:nonce})));
  return payload+"."+await hmac(env.CHALLENGE_SECRET,payload);
}
async function verifyChallenge(env,token,kiosk){
  if(typeof token!=="string")return false;
  const [payload,sig]=token.split(".");
  if(!payload||!sig||sig!==await hmac(env.CHALLENGE_SECRET,payload))return false;
  try{
    const data=JSON.parse(atob(payload.replace(/-/g,"+").replace(/_/g,"/")));
    return data.k===kiosk.id && data.s===kiosk.site_id && data.e>=Math.floor(Date.now()/1000) && data.e<=Math.floor(Date.now()/1000)+45;
  }catch{return false;}
}
export default {
 async fetch(req,env){
  if(req.method==="OPTIONS")return new Response(null,{headers:cors});
  const url=new URL(req.url), path=url.pathname;
  try{
   if(path==="/api/health")return json({ok:true,service:"AIT Clockin",time:timeTaipei()});
   if(path==="/api/kiosk/activate" && req.method==="POST"){
    const b=await body(req), id=String(b.kioskId||""), code=String(b.activationCode||"");
    if(!id||code.length<12)return json({error:"請輸入有效的平板代碼與啟用碼"},400);
    const row=await env.DB.prepare("SELECT id,site_id,activation_hash FROM kiosks WHERE id=? AND active=1").bind(id).first();
    if(!row||!row.activation_hash||await sha(code)!==row.activation_hash)return json({error:"平板啟用資料不正確"},403);
    const token=crypto.randomUUID()+crypto.randomUUID();
    await env.DB.prepare("UPDATE kiosks SET token_hash=?,activation_hash=NULL WHERE id=?").bind(await sha(token),id).run();
    return json({ok:true,kioskToken:token});
   }
   if(path.startsWith("/api/kiosk/")){
    const kiosk=await getKiosk(env,auth(req));
    if(!kiosk)return json({error:"平板尚未啟用或授權已失效"},401);
    if(path==="/api/kiosk/info")return json({kioskId:kiosk.id,siteId:kiosk.site_id,siteName:kiosk.site_name});
    if(path==="/api/kiosk/challenge")return json({challenge:await challenge(env,kiosk),expiresIn:40});
    if(path==="/api/kiosk/employees"){
      const {results=[]}=await env.DB.prepare("SELECT id,display_name AS name FROM employees WHERE active=1 ORDER BY display_name").all();
      return json({employees:results});
    }
    if(path==="/api/kiosk/clock" && req.method==="POST"){
      const b=await body(req), employeeId=String(b.employeeId||""), pin=String(b.pin||""), kind=b.kind, token=b.challenge;
      if(!employeeId||!/^\d{4,8}$/.test(pin)||!["in","out"].includes(kind))return json({error:"請檢查員工編號、4–8 位 PIN 與打卡類型"},400);
      if(!await verifyChallenge(env,token,kiosk))return json({error:"驗證碼已過期，請重新操作"},403);
      const nowSec=Math.floor(Date.now()/1000);
      const failures=await env.DB.prepare("SELECT COUNT(*) AS n FROM pin_failures WHERE kiosk_id=? AND employee_id=? AND attempted_at>?").bind(kiosk.id,employeeId,nowSec-900).first();
      if((failures?.n||0)>=5)return json({error:"PIN 錯誤次數過多，請 15 分鐘後再試或聯絡主管"},429);
      const emp=await env.DB.prepare("SELECT id,display_name,pin_salt,pin_hash FROM employees WHERE id=? AND active=1").bind(employeeId).first();
      if(!emp||await pinHash(pin,emp.pin_salt)!==emp.pin_hash){
        await env.DB.prepare("INSERT INTO pin_failures(kiosk_id,employee_id,attempted_at) VALUES(?,?,?)").bind(kiosk.id,employeeId,nowSec).run();
        return json({error:"員工編號或 PIN 不正確"},403);
      }
      await env.DB.prepare("DELETE FROM pin_failures WHERE kiosk_id=? AND employee_id=?").bind(kiosk.id,employeeId).run();
      const date=dateTaipei(), existing=await env.DB.prepare("SELECT kind FROM attendance WHERE employee_id=? AND work_date=?").bind(employeeId,date).all();
      const rows=existing.results||[];
      if(rows.some(x=>x.kind===kind))return json({error:kind==="in"?"今日已完成上班打卡":"今日已完成下班打卡"},409);
      if(kind==="out"&&!rows.some(x=>x.kind==="in"))return json({error:"尚未有上班紀錄，請先完成上班打卡"},409);
      let challengeData;
      try{const payload=token.split(".")[0];challengeData=JSON.parse(atob(payload.replace(/-/g,"+").replace(/_/g,"/")));}catch{return json({error:"安全驗證資料無效"},403);}
      try{await env.DB.prepare("INSERT INTO used_challenges(nonce,employee_id,kind,used_at) VALUES(?,?,?,?)").bind(challengeData.n,employeeId,kind,nowSec).run();}
      catch{return json({error:"此驗證碼已使用，請重新操作"},409);}
      const id=crypto.randomUUID(), now=new Date().toISOString();
      await env.DB.prepare("INSERT INTO attendance(id,employee_id,employee_name,site_id,site_name,kind,work_date,occurred_at,kiosk_id) VALUES(?,?,?,?,?,?,?,?,?)")
       .bind(id,emp.id,emp.display_name,kiosk.site_id,kiosk.site_name,kind,date,now,kiosk.id).run();
      return json({ok:true,message:kind==="in"?"上班打卡成功":"下班打卡成功",employee:emp.display_name,site:kiosk.site_name,date,time:timeTaipei()});
    }
    return json({error:"Not found"},404);
   }
   if(path.startsWith("/api/admin/")){
    if(!await admin(req,env))return json({error:"管理員授權失敗"},401);
    if(path==="/api/admin/sites" && req.method==="GET"){
      const {results=[]}=await env.DB.prepare("SELECT id,name,active FROM sites ORDER BY name").all();return json({sites:results});
    }
    if(path==="/api/admin/employees" && req.method==="GET"){
      const {results=[]}=await env.DB.prepare("SELECT id,display_name AS name,active FROM employees ORDER BY display_name").all();return json({employees:results});
    }
    if(path==="/api/admin/attendance" && req.method==="GET"){
      const date=url.searchParams.get("date")||dateTaipei();
      const {results=[]}=await env.DB.prepare("SELECT employee_name,site_name,kind,work_date,occurred_at,kiosk_id FROM attendance WHERE work_date=? ORDER BY occurred_at").bind(date).all();return json({date,records:results});
    }
    const b=await body(req);
    if(path==="/api/admin/site" && req.method==="POST"){
      if(!b.id||!b.name)return json({error:"需要地點代碼與名稱"},400);
      await env.DB.prepare("INSERT INTO sites(id,name,active) VALUES(?,?,1) ON CONFLICT(id) DO UPDATE SET name=excluded.name,active=1").bind(String(b.id),String(b.name)).run();return json({ok:true});
    }
    if(path==="/api/admin/employee" && req.method==="POST"){
      const id=String(b.id||""),name=String(b.name||""),pin=String(b.pin||"");
      if(!id||!name||!/^[0-9]{4,8}$/.test(pin))return json({error:"需要員工編號、姓名及 4–8 位 PIN"},400);
      const salt=crypto.randomUUID(),hash=await pinHash(pin,salt);
      await env.DB.prepare("INSERT INTO employees(id,display_name,pin_salt,pin_hash,active) VALUES(?,?,?,?,1) ON CONFLICT(id) DO UPDATE SET display_name=excluded.display_name,pin_salt=excluded.pin_salt,pin_hash=excluded.pin_hash,active=1").bind(id,name,salt,hash).run();return json({ok:true});
    }
    if(path==="/api/admin/kiosk" && req.method==="POST"){
      const id=String(b.id||""),siteId=String(b.siteId||""),activationCode=String(b.activationCode||"");
      if(!id||!siteId||activationCode.length<12)return json({error:"需要平板代碼、地點及至少 12 字元啟用碼"},400);
      await env.DB.prepare("INSERT INTO kiosks(id,site_id,token_hash,activation_hash,active) VALUES(?,?, '', ?,1) ON CONFLICT(id) DO UPDATE SET site_id=excluded.site_id,activation_hash=excluded.activation_hash,active=1")
       .bind(id,siteId,await sha(activationCode)).run();return json({ok:true});
    }
    return json({error:"Not found"},404);
   }
   return json({error:"Not found"},404);
  }catch(e){return json({error:"伺服器錯誤",detail:String(e?.message||e)},500);}
 }
};
