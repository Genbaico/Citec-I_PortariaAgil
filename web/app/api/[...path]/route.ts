import { env } from 'cloudflare:workers';
import { drizzle } from 'drizzle-orm/d1';
import { sqliteTable, text, integer } from 'drizzle-orm/sqlite-core';
import { eq, and, gt, desc, isNotNull } from 'drizzle-orm';
export const dynamic = 'force-dynamic';

// Tabelas do banco D1 (Drizzle ORM)
const users = sqliteTable('users', { id: text('id').primaryKey(), name: text('name').notNull(), username: text('username').notNull().unique(), password: text('password').notNull(), salt: text('salt').notNull(), role: text('role').notNull(), created: integer('created').notNull(), photo: text('photo') });
const sessions = sqliteTable('sessions', { token: text('token').primaryKey(), userId: text('user_id').notNull(), expires: integer('expires').notNull() });
const visits = sqliteTable('visits', { id: text('id').primaryKey(), userId: text('user_id').notNull(), name: text('name').notNull(), document: text('document').notNull(), phone: text('phone').notNull(), destination: text('destination').notNull(), host: text('host').notNull(), reason: text('reason').notNull(), date: text('date').notNull(), time: text('time').notNull(), endTime: text('end_time').notNull(), status: text('status').notNull(), qrToken: text('qr_token').notNull().unique(), created: integer('created').notNull(), entered: integer('entered'), exited: integer('exited'), photo: text('photo') });
const attempts = sqliteTable('login_attempts', { key: text('key').primaryKey(), count: integer('count').notNull(), until: integer('until').notNull() });

// Cria as tabelas na primeira requisição, então não há migração para rodar à mão.
const ddl = [
 'CREATE TABLE IF NOT EXISTS users (id text PRIMARY KEY NOT NULL, name text NOT NULL, username text NOT NULL, password text NOT NULL, salt text NOT NULL, role text NOT NULL, created integer NOT NULL, photo text)',
 'CREATE UNIQUE INDEX IF NOT EXISTS users_username_unique ON users (username)',
 'CREATE TABLE IF NOT EXISTS sessions (token text PRIMARY KEY NOT NULL, user_id text NOT NULL, expires integer NOT NULL)',
 'CREATE TABLE IF NOT EXISTS visits (id text PRIMARY KEY NOT NULL, user_id text NOT NULL, name text NOT NULL, document text NOT NULL, phone text NOT NULL, destination text NOT NULL, host text NOT NULL, reason text NOT NULL, date text NOT NULL, time text NOT NULL, end_time text NOT NULL, status text NOT NULL, qr_token text NOT NULL, created integer NOT NULL, entered integer, exited integer, photo text)',
 'CREATE UNIQUE INDEX IF NOT EXISTS visits_qr_token_unique ON visits (qr_token)',
 'CREATE TABLE IF NOT EXISTS login_attempts (key text PRIMARY KEY NOT NULL, count integer NOT NULL, until integer NOT NULL)',
];
let ready: Promise<unknown> | null = null;
async function getDb() {
 const d1 = (env as { DB?: D1Database }).DB;
 if (!d1) throw new Error('Banco D1 indisponível: configure o binding DB (veja vite.config.ts).');
 ready ??= d1.batch(ddl.map(q => d1.prepare(q)))
  // bancos criados antes da foto ganham a coluna; se ela já existe, o erro é ignorado
  .then(() => Promise.all(['users', 'visits'].map(t => d1.prepare(`ALTER TABLE ${t} ADD COLUMN photo text`).run().catch(() => null))))
  .catch(e => { ready = null; throw e; });
 await ready;
 return drizzle(d1, { schema: { users, sessions, visits, attempts } });
}
const hex = (a: ArrayBuffer) => Array.from(new Uint8Array(a), b => b.toString(16).padStart(2,'0')).join('');
async function hash(password: string, salt: string) { const key = await crypto.subtle.importKey('raw',new TextEncoder().encode(password),'PBKDF2',false,['deriveBits']); return hex(await crypto.subtle.deriveBits({name:'PBKDF2',salt:new TextEncoder().encode(salt),iterations:100000,hash:'SHA-256'},key,256)); }
const publicUser = (u: any) => ({id:u.id,name:u.name,username:u.username,role:u.role,hasPhoto:!!u.photo});
// foto: JPEG/PNG/WebP em data URL, já reduzida no navegador (limite de ~220 KB)
const validPhoto = (p: unknown) => typeof p === 'string' && p.length <= 300000 && /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(p);
const photoResponse = (p?: string | null) => { if (!p) return new Response(null, { status: 404 }); const [head, b64] = p.split(','); return new Response(Uint8Array.from(atob(b64), c => c.charCodeAt(0)), { headers: { 'Content-Type': head.slice(5, head.indexOf(';')), 'Cache-Control': 'private, max-age=300' } }); };
const reply = (data:any,status=200,cookie?:string) => Response.json(data,{status,headers:{'Cache-Control':'no-store',...(cookie?{'Set-Cookie':cookie}:{})}});
const sessionCookie = (req:Request,token:string,age=604800) => `facamp_session=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${age}${new URL(req.url).protocol==='https:'?'; Secure':''}`;
async function handle(req: Request) {
 try {
  if(req.method!=='GET' && req.headers.get('origin') && req.headers.get('origin')!==new URL(req.url).origin) return reply({error:'Origem inválida.'},403);
  const db=await getDb(), path=new URL(req.url).pathname.replace('/api/','');
  const body:any=req.method==='GET'?{}:await req.json().catch(()=>({}));
  if(path==='auth/register'||path==='auth/login') {
   if(req.method!=='POST') return reply({error:'Método inválido.'},405);
   const username=String(body.username||'').trim().toLowerCase(), password=String(body.password||'');
   if(!/^[a-z0-9._@+-]{3,100}$/.test(username)||password.length<8||password.length>128) return reply({error:'Use um usuário válido e uma senha com 8 a 128 caracteres.'},400);
   const attemptKey=`${req.headers.get('cf-connecting-ip')||'local'}:${username}`, now=Date.now();
   const [attempt]=await db.select().from(attempts).where(eq(attempts.key,attemptKey));
   if(attempt&&attempt.until>now&&attempt.count>=10) return reply({error:'Muitas tentativas. Aguarde 15 minutos.'},429);
   let [user]=await db.select().from(users).where(eq(users.username,username));
   if(path==='auth/register') {
    if(user||username==='portaria') return reply({error:'Esse usuário já está em uso.'},409);
    const name=String(body.name||'').trim(); if(name.length<3||name.length>100||!body.consent) return reply({error:'Informe seu nome completo e aceite os termos de acesso.'},400);
    if(!validPhoto(body.photo)) return reply({error:'Adicione uma foto do seu rosto para a portaria conferir na chegada.'},400);
    const salt=crypto.randomUUID(); user={id:crypto.randomUUID(),name,username,password:await hash(password,salt),salt,role:'visitor',created:now,photo:body.photo}; await db.insert(users).values(user);
   } else {
    const staffPassword=(env as any).PORTARIA_PASSWORD;
    if(username==='portaria' && staffPassword && await hash(password,'staff-verify')===await hash(staffPassword,'staff-verify')) {
     // A senha configurada no servidor é a fonte da verdade: cria a conta ou sincroniza após uma troca de senha.
     const salt=crypto.randomUUID(),hashed=await hash(password,salt);
     if(!user){user={id:crypto.randomUUID(),name:'Equipe da portaria',username,password:hashed,salt,role:'staff',created:now,photo:null}; await db.insert(users).values(user);}
     else if(await hash(password,user.salt)!==user.password){await db.update(users).set({password:hashed,salt,role:'staff'}).where(eq(users.id,user.id));user={...user,password:hashed,salt,role:'staff'};}
    }
    if(!user||await hash(password,user.salt)!==user.password) {
     await db.insert(attempts).values({key:attemptKey,count:1,until:now+900000}).onConflictDoUpdate({target:attempts.key,set:{count:attempt&&attempt.until>now?attempt.count+1:1,until:now+900000}});
     return reply({error:'Usuário ou senha incorretos.'},401);
    }
   }
   await db.delete(attempts).where(eq(attempts.key,attemptKey));
   const token=crypto.randomUUID()+crypto.randomUUID(); await db.insert(sessions).values({token,userId:user.id,expires:now+604800000});
   return reply({user:publicUser(user)},200,sessionCookie(req,token));
  }
  const token=req.headers.get('cookie')?.match(/(?:^|;\s*)facamp_session=([^;]+)/)?.[1]||'';
  const [session]=await db.select().from(sessions).where(and(eq(sessions.token,token),gt(sessions.expires,Date.now())));
  const [user]=session?await db.select().from(users).where(eq(users.id,session.userId)):[];
  if(path==='auth/me')return reply({user:user?publicUser(user):null});
  if(path==='auth/logout'&&req.method==='POST'){await db.delete(sessions).where(eq(sessions.token,token));return reply({ok:true},200,sessionCookie(req,'',0));}
  if(!user)return reply({error:'Entre na sua conta para continuar.'},401);
  if(path==='auth/photo'&&req.method==='POST'){if(!validPhoto(body.photo))return reply({error:'Foto inválida. Tente outra imagem.'},400);await db.update(users).set({photo:body.photo}).where(eq(users.id,user.id));return reply({user:publicUser({...user,photo:body.photo})});}
  if(path==='photo/me'&&req.method==='GET')return photoResponse(user.photo);
  if(path.startsWith('photo/visit/')&&req.method==='GET'){
   // foto conferida pela portaria: a da visita (cadastro na hora) ou a do perfil de quem agendou
   const [v]=await db.select().from(visits).where(eq(visits.id,path.slice(12)));
   if(!v||(user.role!=='staff'&&v.userId!==user.id))return new Response(null,{status:404});
   if(v.photo)return photoResponse(v.photo);
   const [owner]=await db.select({photo:users.photo}).from(users).where(eq(users.id,v.userId));return photoResponse(owner?.photo);
  }
  if(path==='visits'&&req.method==='GET'){const rows=user.role==='staff'?await db.select().from(visits).orderBy(desc(visits.created)).limit(1000):await db.select().from(visits).where(eq(visits.userId,user.id)).orderBy(desc(visits.created));const withPhoto=new Set((await db.select({id:users.id}).from(users).where(isNotNull(users.photo))).map(u=>u.id));return reply({visits:rows.map(({photo,...v})=>({...v,qrToken:user.role==='staff'?'':v.qrToken,hasPhoto:!!photo||withPhoto.has(v.userId)}))});}
  if(path==='visits'&&req.method==='POST'){
   const allowed=['Lab. de Robótica','Secretaria','Incubadora','Sala 12','Auditório','Biblioteca'];
   const name=String(body.name||'').trim(),document=String(body.document||'').replace(/\W/g,''),phone=String(body.phone||'').replace(/\D/g,''),host=String(body.host||'').trim(),reason=String(body.reason||'');
   if(name.length<3||name.length>100||document.length<5||document.length>20||phone.length<10||phone.length>13||(host.length>0&&host.length<3)||host.length>100||!allowed.includes(body.destination)||!['Reunião','Visita acadêmica','Evento','Entrega de documentos','Outros'].includes(reason)||!/^\d{4}-\d{2}-\d{2}$/.test(body.date)||!/^\d{2}:\d{2}$/.test(body.time)||!/^\d{2}:\d{2}$/.test(body.endTime)||body.endTime<=body.time||!body.consent)return reply({error:'Confira os dados, os horários e a autorização de acesso.'},400);
   if(!user.photo)return reply({error:'Adicione sua foto de perfil antes de agendar. A portaria confere seu rosto na chegada.'},400);
   const start=Date.parse(`${body.date}T${body.time}:00-03:00`),end=Date.parse(`${body.date}T${body.endTime}:00-03:00`);
   if(!Number.isFinite(start)||!Number.isFinite(end)||start<Date.now()-60000||end<=start||start>Date.now()+31536000000)return reply({error:'Escolha uma data e horário futuros, em até um ano.'},400);
   const visit={id:crypto.randomUUID(),userId:user.id,name,document,phone,host,reason,destination:body.destination,date:body.date,time:body.time,endTime:body.endTime,status:'pending',qrToken:crypto.randomUUID()+crypto.randomUUID(),created:Date.now(),entered:null,exited:null};await db.insert(visits).values(visit);return reply({visit:{...visit,hasPhoto:true}},201);
  }
  if(path==='visits/walkin'&&req.method==='POST'&&user.role==='staff'){
   // Cadastro feito pela portaria na chegada: a visita já nasce liberada e com a entrada registrada.
   const allowed=['Lab. de Robótica','Secretaria','Incubadora','Sala 12','Auditório','Biblioteca'];
   const name=String(body.name||'').trim(),document=String(body.document||'').replace(/\W/g,''),phone=String(body.phone||'').replace(/\D/g,''),host=String(body.host||'').trim(),reason=String(body.reason||'');
   const sp=(o:Intl.DateTimeFormatOptions,l='en-CA')=>new Intl.DateTimeFormat(l,{timeZone:'America/Sao_Paulo',...o}).format(new Date());
   const date=sp({year:'numeric',month:'2-digit',day:'2-digit'}),time=sp({hour:'2-digit',minute:'2-digit',hourCycle:'h23'},'en-GB');
   if(name.length<3||name.length>100||document.length<5||document.length>20||phone.length<10||phone.length>13||(host.length>0&&host.length<3)||host.length>100||!allowed.includes(body.destination)||!['Reunião','Visita acadêmica','Evento','Entrega de documentos','Outros'].includes(reason))return reply({error:'Confira nome, documento, telefone e destino.'},400);
   if(!/^\d{2}:\d{2}$/.test(body.endTime)||body.endTime<=time)return reply({error:'A saída prevista precisa ser depois do horário atual.'},400);
   if(body.photo&&!validPhoto(body.photo))return reply({error:'Foto inválida. Tire a foto de novo.'},400);
   // sem foto nova, reaproveita a da última visita da mesma pessoa (pelo documento) ou a do perfil dela
   let photo:string|null=body.photo||null;
   if(!photo){const prev=await db.select({photo:visits.photo,userId:visits.userId}).from(visits).where(eq(visits.document,document)).orderBy(desc(visits.created)).limit(10);photo=prev.find(p=>p.photo)?.photo||null;for(const p of prev){if(photo)break;const [o]=await db.select({photo:users.photo}).from(users).where(eq(users.id,p.userId));photo=o?.photo||null}}
   const visit={id:crypto.randomUUID(),userId:user.id,name,document,phone,host,reason,destination:body.destination,date,time,endTime:body.endTime,status:'inside',qrToken:crypto.randomUUID()+crypto.randomUUID(),created:Date.now(),entered:Date.now(),exited:null,photo};
   await db.insert(visits).values(visit);const {photo:_p,...saved}=visit;return reply({visit:{...saved,qrToken:'',hasPhoto:!!_p}},201);
  }
  if(path==='visits/action'&&req.method==='POST'){
   const [v]=await db.select().from(visits).where(eq(visits.id,String(body.id)));if(!v)return reply({error:'Visita não encontrada.'},404);
   const own=v.userId===user.id, staff=user.role==='staff', action=body.action;
   const end=Date.parse(`${v.date}T${v.endTime}:00-03:00`),start=Date.parse(`${v.date}T${v.time}:00-03:00`);
   let update:any;
   if(action==='cancel'&&own&&['pending','approved'].includes(v.status))update={status:'cancelled'};
   else if(staff&&action==='approve'&&v.status==='pending'&&end>Date.now())update={status:'approved'};
   else if(staff&&action==='reject'&&v.status==='pending')update={status:'rejected'};
   else if(staff&&action==='enter'&&v.status==='approved'&&Date.now()>=start&&Date.now()<end)update={status:'inside',entered:Date.now()};
   else if(staff&&action==='exit'&&v.status==='inside')update={status:'finished',exited:Date.now()};
   else return reply({error:'Essa ação não está disponível para a visita ou para o horário atual.'},403);
   const changed=await db.update(visits).set(update).where(and(eq(visits.id,v.id),eq(visits.status,v.status))).returning({id:visits.id});if(!changed.length)return reply({error:'A visita foi atualizada por outra pessoa. Atualize a lista.'},409);return reply({ok:true});
  }
  if(path==='visits/verify'&&req.method==='POST'&&user.role==='staff'){
   const value=String(body.token||'').trim().replace(/^FACAMP:/,'');const [v]=await db.select().from(visits).where(eq(visits.qrToken,value));
   if(!v)return reply({error:'QR code não encontrado.'},404);
   const now=Date.now(),start=Date.parse(`${v.date}T${v.time}:00-03:00`),end=Date.parse(`${v.date}T${v.endTime}:00-03:00`);
   const {photo,...rest}=v,[owner]=await db.select({photo:users.photo}).from(users).where(eq(users.id,v.userId));
   return reply({visit:{...rest,qrToken:'',hasPhoto:!!photo||!!owner?.photo},valid:v.status==='approved'&&now>=start&&now<end});
  }
  return reply({error:'Operação não encontrada.'},404);
 }catch(error){console.error('FACAMP API',error);return reply({error:'Não foi possível concluir. Tente novamente em instantes.'},500);}
}
export const GET=handle;export const POST=handle;

