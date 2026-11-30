import { env } from 'cloudflare:workers';
import { getChatGPTUser } from '../../chatgpt-auth';
import { z } from 'zod';
import { services, durationFor, validSchedule } from '../../data';
export const dynamic = 'force-dynamic';
const vehicleSchema=z.object({id:z.string().optional(),make:z.string().trim().min(1).max(40),model:z.string().trim().min(1).max(60),year:z.number().int().min(1950).max(new Date().getFullYear()+2),mileage:z.number().int().min(0).max(2000000)});
const bookSchema=z.object({id:z.string().uuid(),services:z.array(z.enum(services.map(s=>s.id) as [string,...string[]])).min(1).max(6).refine(a=>new Set(a).size===a.length),vehicle:vehicleSchema,date:z.string(),time:z.string(),name:z.string().trim().min(2).max(100),email:z.string().email().max(200),phone:z.string().trim().regex(/^[+()\d\s.-]{10,25}$/).refine(v=>v.replace(/\D/g,'').length>=10),notes:z.string().max(2000),visit:z.enum(['dropoff','wait']),consent:z.literal(true)});
const json=(data:unknown,status=200)=>Response.json(data,{status,headers:{'Cache-Control':'no-store'}});
function isAdmin(email:string) { const value=(env as unknown as Record<string,string>).ADMIN_EMAILS||'';return value.split(',').map(s=>s.trim().toLowerCase()).includes(email.toLowerCase()); }
function db(){ if(!env.DB)throw new Error('Database unavailable');return env.DB; }
function appointment(row:any){return {...row,user_id:undefined,services:JSON.parse(row.services),vehicle:JSON.parse(row.vehicle),createdAt:row.created_at};}
export async function GET(request:Request){
 try {
  const user=await getChatGPTUser();if(!user)return json({user:null,appointments:[],vehicles:[],admin:false});
  const admin=isAdmin(user.email);const all=new URL(request.url).searchParams.get('scope')==='admin';if(all&&!admin)return json({error:'FORBIDDEN'},403);
  const [bookings,cars]=await Promise.all([
   db().prepare(all?'SELECT * FROM appointments ORDER BY date ASC,time ASC LIMIT 500':'SELECT * FROM appointments WHERE user_id=? ORDER BY date DESC LIMIT 100').bind(...(all?[]:[user.userId])).all(),
   db().prepare('SELECT id,make,model,year,mileage FROM vehicles WHERE user_id=?').bind(user.userId).all()
  ]);
  return json({user:{name:user.fullName||user.displayName,email:user.email},admin,appointments:bookings.results.map(appointment),vehicles:cars.results});
 } catch(e){console.error('Garage read failed',e);return json({error:'UNAVAILABLE'},503);}
}
export async function POST(request:Request){
 try{
  const origin=request.headers.get('origin');if(origin&&origin!==new URL(request.url).origin)return json({error:'FORBIDDEN'},403);
  const user=await getChatGPTUser();if(!user)return json({error:'SIGN_IN'},401);
  if(Number(request.headers.get('content-length')||0)>16000)return json({error:'INVALID'},413);
  const raw=await request.text();if(raw.length>16000)return json({error:'INVALID'},413);
  const input=JSON.parse(raw); const now=new Date().toISOString();
  if(input.action==='book'){
   const data=bookSchema.parse(input);const duration=durationFor(data.services);if(!validSchedule(data.date,data.time,duration))return json({error:'SCHEDULE'},400);
   const existing=await db().prepare('SELECT * FROM appointments WHERE id=? AND user_id=?').bind(data.id,user.userId).first();if(existing)return json({appointment:appointment(existing)});
   const count=await db().prepare("SELECT count(*) AS n FROM appointments WHERE user_id=? AND status IN ('pending','confirmed')").bind(user.userId).first<{n:number}>();if((count?.n||0)>=10)return json({error:'LIMIT'},400);
   await db().prepare('INSERT INTO appointments (id,user_id,services,vehicle,date,time,duration,name,email,phone,notes,visit,status,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)').bind(data.id,user.userId,JSON.stringify(data.services),JSON.stringify(data.vehicle),data.date,data.time,duration,data.name,data.email,data.phone,data.notes,data.visit,'pending',now,now).run();
   return json({id:data.id},201);
  }
  if(input.action==='saveVehicle'){
   const v=vehicleSchema.parse(input.vehicle);const id=v.id||crypto.randomUUID();const owned=await db().prepare('SELECT id FROM vehicles WHERE id=?').bind(id).first();
   if(owned){await db().prepare('UPDATE vehicles SET make=?,model=?,year=?,mileage=? WHERE id=? AND user_id=?').bind(v.make,v.model,v.year,v.mileage,id,user.userId).run();}
   else {const count=await db().prepare('SELECT count(*) AS n FROM vehicles WHERE user_id=?').bind(user.userId).first<{n:number}>();if((count?.n||0)>=20)return json({error:'LIMIT'},400);await db().prepare('INSERT INTO vehicles (id,user_id,make,model,year,mileage) VALUES (?,?,?,?,?,?)').bind(id,user.userId,v.make,v.model,v.year,v.mileage).run();}return json({id});
  }
  if(input.action==='deleteVehicle') {const id=z.string().uuid().parse(input.id);await db().prepare('DELETE FROM vehicles WHERE id=? AND user_id=?').bind(id,user.userId).run();return json({ok:true});}
  if(['cancel','reschedule','status'].includes(input.action)){
   const id=z.string().uuid().parse(input.id);const admin=input.action==='status'&&isAdmin(user.email);if(input.action==='status'&&!admin)return json({error:'FORBIDDEN'},403);
   const row=await db().prepare('SELECT * FROM appointments WHERE id=?'+(admin?'':' AND user_id=?')).bind(...(admin?[id]:[id,user.userId])).first<any>();if(!row)return json({error:'NOT_FOUND'},404);
   if(['completed','cancelled'].includes(row.status))return json({error:'CLOSED'},409);
   const newStatus=input.action==='cancel'?'cancelled':input.action==='reschedule'?'pending':z.enum(['confirmed','completed','cancelled']).parse(input.status);if(newStatus==='completed'&&row.status!=='confirmed')return json({error:'INVALID'},400);
   const date=input.action==='reschedule'?z.string().parse(input.date):row.date;const time=input.action==='reschedule'?z.string().parse(input.time):row.time;if(input.action==='reschedule'&&!validSchedule(date,time,row.duration))return json({error:'SCHEDULE'},400);
   const batch=[db().prepare('DELETE FROM reserved_slots WHERE appointment_id=?').bind(id)];
   if(newStatus==='confirmed'){const [h,m]=time.split(':').map(Number);for(let n=0;n<row.duration;n+=30){const minutes=h*60+m+n;batch.push(db().prepare('INSERT INTO reserved_slots (slot,appointment_id) VALUES (?,?)').bind(`${date}-${minutes}`,id));}}
   batch.push(db().prepare('UPDATE appointments SET status=?,date=?,time=?,updated_at=? WHERE id=?').bind(newStatus,date,time,now,id));
   try{await db().batch(batch);}catch(e){if(String(e).includes('UNIQUE'))return json({error:'CONFLICT'},409);throw e;}return json({ok:true});
  }
  return json({error:'INVALID'},400);
 }catch(e){if(e instanceof z.ZodError || e instanceof SyntaxError)return json({error:'INVALID'},400);console.error('Garage write failed',e);return json({error:'UNAVAILABLE'},503);}
}
