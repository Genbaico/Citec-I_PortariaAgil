import { env } from 'cloudflare:workers';
import { drizzle } from 'drizzle-orm/d1';
import { sqliteTable, text, integer } from 'drizzle-orm/sqlite-core';
import { eq, and, gt, desc, isNotNull, sql, getTableColumns } from 'drizzle-orm';
export const dynamic = 'force-dynamic';

// Tabelas do banco D1 (Drizzle ORM)
const users = sqliteTable('users', { id: text('id').primaryKey(), name: text('name').notNull(), username: text('username').notNull().unique(), password: text('password').notNull(), salt: text('salt').notNull(), role: text('role').notNull(), created: integer('created').notNull(), photo: text('photo') });
const sessions = sqliteTable('sessions', { token: text('token').primaryKey(), userId: text('user_id').notNull(), expires: integer('expires').notNull() });
const visits = sqliteTable('visits', { id: text('id').primaryKey(), userId: text('user_id').notNull(), name: text('name').notNull(), document: text('document').notNull(), phone: text('phone').notNull(), destination: text('destination').notNull(), host: text('host').notNull(), reason: text('reason').notNull(), date: text('date').notNull(), time: text('time').notNull(), endTime: text('end_time').notNull(), status: text('status').notNull(), qrToken: text('qr_token').notNull().unique(), created: integer('created').notNull(), entered: integer('entered'), exited: integer('exited'), photo: text('photo') });
const attempts = sqliteTable('login_attempts', { key: text('key').primaryKey(), count: integer('count').notNull(), until: integer('until').notNull() });
// Leitores ESP32-CAM e histórico de acessos (guarda só o hash da chave do leitor)
const devices = sqliteTable('devices', { id: text('id').primaryKey(), name: text('name').notNull(), location: text('location'), mode: text('mode').notNull(), keyHash: text('key_hash').notNull().unique(), active: integer('active').notNull(), createdBy: text('created_by'), created: integer('created').notNull(), lastSeen: integer('last_seen') });
const accessLogs = sqliteTable('access_logs', { id: text('id').primaryKey(), visitId: text('visit_id'), deviceId: text('device_id'), operatorId: text('operator_id'), source: text('source').notNull(), event: text('event').notNull(), reason: text('reason'), created: integer('created').notNull() });

// Cria as tabelas na primeira requisição, então não há migração para rodar à mão.
const ddl = [
 'CREATE TABLE IF NOT EXISTS users (id text PRIMARY KEY NOT NULL, name text NOT NULL, username text NOT NULL, password text NOT NULL, salt text NOT NULL, role text NOT NULL, created integer NOT NULL, photo text)',
 'CREATE UNIQUE INDEX IF NOT EXISTS users_username_unique ON users (username)',
 'CREATE TABLE IF NOT EXISTS sessions (token text PRIMARY KEY NOT NULL, user_id text NOT NULL, expires integer NOT NULL)',
 'CREATE TABLE IF NOT EXISTS visits (id text PRIMARY KEY NOT NULL, user_id text NOT NULL, name text NOT NULL, document text NOT NULL, phone text NOT NULL, destination text NOT NULL, host text NOT NULL, reason text NOT NULL, date text NOT NULL, time text NOT NULL, end_time text NOT NULL, status text NOT NULL, qr_token text NOT NULL, created integer NOT NULL, entered integer, exited integer, photo text)',
 'CREATE UNIQUE INDEX IF NOT EXISTS visits_qr_token_unique ON visits (qr_token)',
 'CREATE TABLE IF NOT EXISTS login_attempts (key text PRIMARY KEY NOT NULL, count integer NOT NULL, until integer NOT NULL)',
 'CREATE TABLE IF NOT EXISTS devices (id text PRIMARY KEY NOT NULL, name text NOT NULL, location text, mode text NOT NULL DEFAULT \'both\', key_hash text NOT NULL, active integer NOT NULL DEFAULT 1, created_by text, created integer NOT NULL, last_seen integer)',
 'CREATE UNIQUE INDEX IF NOT EXISTS devices_key_hash_unique ON devices (key_hash)',
 'CREATE TABLE IF NOT EXISTS access_logs (id text PRIMARY KEY NOT NULL, visit_id text, device_id text, operator_id text, source text NOT NULL, event text NOT NULL, reason text, created integer NOT NULL)',
 'CREATE INDEX IF NOT EXISTS access_logs_visit_idx ON access_logs (visit_id, created)',
 'CREATE INDEX IF NOT EXISTS access_logs_created_idx ON access_logs (created)',
 'CREATE INDEX IF NOT EXISTS visits_user_idx ON visits (user_id, created)',
 'CREATE INDEX IF NOT EXISTS visits_created_idx ON visits (created)',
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
 return drizzle(d1, { schema: { users, sessions, visits, attempts, devices, accessLogs } });
}
const hex = (a: ArrayBuffer) => Array.from(new Uint8Array(a), b => b.toString(16).padStart(2,'0')).join('');
async function hash(password: string, salt: string) { const key = await crypto.subtle.importKey('raw',new TextEncoder().encode(password),'PBKDF2',false,['deriveBits']); return hex(await crypto.subtle.deriveBits({name:'PBKDF2',salt:new TextEncoder().encode(salt),iterations:100000,hash:'SHA-256'},key,256)); }
const sha256 = async (s: string) => hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)));
// Janela da visita em ms (horário de Brasília). Usada pelo site e pelo leitor, para as duas regras nunca divergirem.
const span = (v: { date: string; time: string; endTime: string }) => ({ start: Date.parse(`${v.date}T${v.time}:00-03:00`), end: Date.parse(`${v.date}T${v.endTime}:00-03:00`) });
// Token do QR: 32 caracteres hex (128 bits). Curto o bastante para o ESP32-CAM ler fácil.
const tokenId = () => crypto.randomUUID().replace(/-/g, '');
// Destinos válidos: os mesmos locais do mapa do campus (mantenha igual à lista `places` do page.tsx)
const allowed = ['Administração','Diretoria','Professores','Coordenadores','Salas de aula','Computação','Ateliê de Design','Maker','Biblioteca','Auditório','Centro Acadêmico','Restaurante'];
// Motivos aceitos (mantenha igual a `reasons` + `autoReason` do page.tsx). Restaurante e Auditório recebem o motivo automaticamente.
const reasonsOk = ['Reunião','Visita acadêmica','Evento','Entrega de documentos','Outros','Refeição'];
// O campus fecha às 23h: é o fim padrão de toda visita.
const CLOSE = '23:00';
type Mode = 'entry' | 'exit' | 'both';
// Decide o que o leitor faz com a visita. Entrada: aprovada e dentro da janela. Saída: quem está dentro.
function decide(v: { status: string; date: string; time: string; endTime: string }, mode: Mode, now: number): { event: 'entry' | 'exit' } | { event: 'denied'; reason: string } {
 const { start, end } = span(v);
 if (v.status === 'approved') { if (now < start || now >= end) return { event: 'denied', reason: 'outside_window' }; if (mode === 'exit') return { event: 'denied', reason: 'invalid_mode' }; return { event: 'entry' }; }
 if (v.status === 'inside') { if (mode === 'entry') return { event: 'denied', reason: 'already_used' }; return { event: 'exit' }; }
 if (v.status === 'finished') return { event: 'denied', reason: 'already_used' };
 return { event: 'denied', reason: 'not_approved' };
}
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
  if(path==='device/scan') {
   // Rota do leitor ESP32: autenticada por chave do aparelho (header X-Device-Key), sem cookie.
   if(req.method!=='POST') return reply({error:'Método inválido.'},405);
   const key=req.headers.get('x-device-key')||''; if(key.length<20||key.length>200) return reply({error:'Leitor não autorizado.'},401);
   const [dev]=await db.select().from(devices).where(eq(devices.keyHash,await sha256(key)));
   if(!dev) return reply({error:'Leitor não autorizado.'},401);
   const now=Date.now(); await db.update(devices).set({lastSeen:now}).where(eq(devices.id,dev.id));
   const log=(visitId:string|null,event:string,reason:string|null)=>db.insert(accessLogs).values({id:crypto.randomUUID(),visitId,deviceId:dev.id,operatorId:null,source:'reader',event,reason,created:now});
   if(!dev.active){await log(null,'denied','device_inactive');return reply({ok:false,event:'denied',reason:'device_inactive'},403);}
   const value=String(body.token||'').trim().replace(/^FACAMP:/,''); if(value.length<16||value.length>200) return reply({ok:false,event:'denied',reason:'not_found'},404);
   const [v]=await db.select().from(visits).where(eq(visits.qrToken,value));
   if(!v){await log(null,'denied','not_found');return reply({ok:false,event:'denied',reason:'not_found'},404);}
   // a câmera lê o mesmo QR várias vezes seguidas: ignora leituras a menos de 10 s da última desta visita
   const [last]=await db.select({created:accessLogs.created}).from(accessLogs).where(eq(accessLogs.visitId,v.id)).orderBy(desc(accessLogs.created)).limit(1);
   if(last&&now-last.created<10000) return reply({ok:true,event:'ignored'});
   const name=v.name.split(' ')[0], d=decide(v,dev.mode as Mode,now);
   if(d.event==='denied'){await log(v.id,'denied',d.reason);return reply({ok:false,event:'denied',reason:d.reason,name},403);}
   const update=d.event==='entry'?{status:'inside',entered:now}:{status:'finished',exited:now};
   const changed=await db.update(visits).set(update).where(and(eq(visits.id,v.id),eq(visits.status,v.status))).returning({id:visits.id});
   if(!changed.length) return reply({ok:true,event:'ignored'});
   await log(v.id,d.event,null);
   return reply({ok:true,event:d.event,name,destination:v.destination});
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
  if(path==='visits'&&req.method==='GET'){const {photo:_ph,...cols}=getTableColumns(visits),sel={...cols,ownPhoto:sql<number>`(${visits.photo} IS NOT NULL)`},rows=user.role==='staff'?await db.select(sel).from(visits).orderBy(desc(visits.created)).limit(1000):await db.select(sel).from(visits).where(eq(visits.userId,user.id)).orderBy(desc(visits.created));const withPhoto=new Set((await db.select({id:users.id}).from(users).where(isNotNull(users.photo))).map(u=>u.id));return reply({visits:rows.map(({ownPhoto,...v})=>({...v,qrToken:user.role==='staff'?'':v.qrToken,hasPhoto:!!ownPhoto||withPhoto.has(v.userId)}))});}
  if(path==='visits'&&req.method==='POST'){
   body.endTime=/^\d{2}:\d{2}$/.test(body.endTime)?body.endTime:CLOSE;
   if(/^\d{2}:\d{2}$/.test(body.time)&&body.time>=body.endTime)return reply({error:'O campus fecha às 23h. Escolha um horário de chegada até 22:59.'},400);
   const name=String(body.name||'').trim(),document=String(body.document||'').replace(/\W/g,''),phone=String(body.phone||'').replace(/\D/g,''),host=String(body.host||'').trim(),reason=String(body.reason||'');
   if(name.length<3||name.length>100||document.length<5||document.length>20||phone.length<10||phone.length>13||(host.length>0&&host.length<3)||host.length>100||!allowed.includes(body.destination)||!reasonsOk.includes(reason)||!/^\d{4}-\d{2}-\d{2}$/.test(body.date)||!/^\d{2}:\d{2}$/.test(body.time)||!/^\d{2}:\d{2}$/.test(body.endTime)||body.endTime<=body.time||!body.consent)return reply({error:'Confira os dados, os horários e a autorização de acesso.'},400);
   if(!user.photo)return reply({error:'Adicione sua foto de perfil antes de agendar. A portaria confere seu rosto na chegada.'},400);
   const {start,end}=span(body);
   if(!Number.isFinite(start)||!Number.isFinite(end)||start<Date.now()-60000||end<=start||start>Date.now()+31536000000)return reply({error:'Escolha uma data e horário futuros, em até um ano.'},400);
   const visit={id:crypto.randomUUID(),userId:user.id,name,document,phone,host,reason,destination:body.destination,date:body.date,time:body.time,endTime:body.endTime,status:'pending',qrToken:tokenId(),created:Date.now(),entered:null,exited:null};await db.insert(visits).values(visit);return reply({visit:{...visit,hasPhoto:true}},201);
  }
  if(path==='visits/walkin'&&req.method==='POST'&&user.role==='staff'){
   // Cadastro feito pela portaria na chegada: a visita já nasce liberada e com a entrada registrada.
   const name=String(body.name||'').trim(),document=String(body.document||'').replace(/\W/g,''),phone=String(body.phone||'').replace(/\D/g,''),host=String(body.host||'').trim(),reason=String(body.reason||'');
   const sp=(o:Intl.DateTimeFormatOptions,l='en-CA')=>new Intl.DateTimeFormat(l,{timeZone:'America/Sao_Paulo',...o}).format(new Date());
   const date=sp({year:'numeric',month:'2-digit',day:'2-digit'}),time=sp({hour:'2-digit',minute:'2-digit',hourCycle:'h23'},'en-GB');
   if(name.length<3||name.length>100||document.length<5||document.length>20||phone.length<10||phone.length>13||(host.length>0&&host.length<3)||host.length>100||!allowed.includes(body.destination)||!reasonsOk.includes(reason))return reply({error:'Confira nome, documento, telefone e destino.'},400);
   const endTime=/^\d{2}:\d{2}$/.test(body.endTime)?body.endTime:CLOSE;
   if(endTime<=time)return reply({error:'O campus já fechou (23h). Não é possível registrar a entrada agora.'},400);
   if(body.photo&&!validPhoto(body.photo))return reply({error:'Foto inválida. Tire a foto de novo.'},400);
   // sem foto nova, reaproveita a da última visita da mesma pessoa (pelo documento) ou a do perfil dela
   let photo:string|null=body.photo||null;
   if(!photo){const prev=await db.select({photo:visits.photo,userId:visits.userId}).from(visits).where(eq(visits.document,document)).orderBy(desc(visits.created)).limit(10);photo=prev.find(p=>p.photo)?.photo||null;for(const p of prev){if(photo)break;const [o]=await db.select({photo:users.photo}).from(users).where(eq(users.id,p.userId));photo=o?.photo||null}}
   const visit={id:crypto.randomUUID(),userId:user.id,name,document,phone,host,reason,destination:body.destination,date,time,endTime,status:'inside',qrToken:tokenId(),created:Date.now(),entered:Date.now(),exited:null,photo};
   await db.insert(visits).values(visit);await db.insert(accessLogs).values({id:crypto.randomUUID(),visitId:visit.id,deviceId:null,operatorId:user.id,source:'portaria',event:'entry',reason:null,created:visit.entered});const {photo:_p,...saved}=visit;return reply({visit:{...saved,qrToken:'',hasPhoto:!!_p}},201);
  }
  if(path==='visits/action'&&req.method==='POST'){
   const [v]=await db.select().from(visits).where(eq(visits.id,String(body.id)));if(!v)return reply({error:'Visita não encontrada.'},404);
   const own=v.userId===user.id, staff=user.role==='staff', action=body.action;
   const {start,end}=span(v);
   let update:any;
   if(action==='cancel'&&own&&['pending','approved'].includes(v.status))update={status:'cancelled'};
   else if(staff&&action==='approve'&&v.status==='pending'&&end>Date.now())update={status:'approved'};
   else if(staff&&action==='reject'&&v.status==='pending')update={status:'rejected'};
   else if(staff&&action==='enter'&&v.status==='approved'&&Date.now()>=start&&Date.now()<end)update={status:'inside',entered:Date.now()};
   else if(staff&&action==='exit'&&v.status==='inside')update={status:'finished',exited:Date.now()};
   else {
    // diz o motivo real da recusa, em vez de uma mensagem genérica
    const now=Date.now(),nomes:Record<string,string>={pending:'aguardando liberação',approved:'liberada',inside:'dentro do campus',finished:'finalizada',rejected:'recusada',cancelled:'cancelada'};
    let msg='Essa ação não está disponível para esta visita.';
    if(!staff&&action!=='cancel')msg='Apenas a portaria pode fazer isso.';
    else if(action==='approve'||action==='reject')msg=v.status!=='pending'?`Esta visita já está ${nomes[v.status]||v.status}. Atualize a lista.`:end<=now?'O horário dessa visita já passou.':msg;
    else if(action==='enter')msg=v.status==='inside'?'Esta pessoa já está dentro do campus.':v.status!=='approved'?`A visita está ${nomes[v.status]||v.status}; libere o acesso antes de registrar a entrada.`:now<start?`Ainda é cedo: a entrada é liberada a partir das ${v.time}.`:'O horário dessa visita já passou.';
    else if(action==='exit')msg=v.status==='inside'?msg:'Esta visita não está dentro do campus.';
    else if(action==='cancel')msg=!own?'Só quem agendou pode cancelar.':'Esta visita não pode mais ser cancelada.';
    return reply({error:msg},403);
   }
   const changed=await db.update(visits).set(update).where(and(eq(visits.id,v.id),eq(visits.status,v.status))).returning({id:visits.id});if(!changed.length)return reply({error:'A visita foi atualizada por outra pessoa. Atualize a lista.'},409);
   if(action==='enter'||action==='exit')await db.insert(accessLogs).values({id:crypto.randomUUID(),visitId:v.id,deviceId:null,operatorId:user.id,source:'portaria',event:action==='enter'?'entry':'exit',reason:null,created:Date.now()});
   return reply({ok:true});
  }
  if(path==='visits/verify'&&req.method==='POST'&&user.role==='staff'){
   const value=String(body.token||'').trim().replace(/^FACAMP:/,'').replace(/\s+/g,'');const [v]=await db.select().from(visits).where(eq(visits.qrToken,value));
   if(!v)return reply({error:'QR code não encontrado.'},404);
   const now=Date.now(),{start,end}=span(v);
   const {photo,...rest}=v,[owner]=await db.select({photo:users.photo}).from(users).where(eq(users.id,v.userId));
   return reply({visit:{...rest,qrToken:'',hasPhoto:!!photo||!!owner?.photo},valid:v.status==='approved'&&now>=start&&now<end});
  }
  if(user.role==='staff'&&path==='devices'&&req.method==='GET'){const {keyHash:_k,...cols}=getTableColumns(devices);return reply({devices:await db.select(cols).from(devices).orderBy(desc(devices.created))});}
  if(user.role==='staff'&&path==='devices'&&req.method==='POST'){
   // Cadastra um leitor. A chave aparece UMA vez nesta resposta; no banco fica só o hash.
   const name=String(body.name||'').trim(),location=String(body.location||'').trim()||null,mode=String(body.mode||'both');
   if(name.length<3||name.length>80||(location&&location.length>120)||!['entry','exit','both'].includes(mode))return reply({error:'Informe um nome (3 a 80 caracteres) e um modo válido.'},400);
   const key='dk_'+hex(crypto.getRandomValues(new Uint8Array(24)).buffer),id=crypto.randomUUID();
   await db.insert(devices).values({id,name,location,mode,keyHash:await sha256(key),active:1,createdBy:user.id,created:Date.now(),lastSeen:null});
   return reply({device:{id,name,location,mode,active:1},key},201);
  }
  if(user.role==='staff'&&path==='devices/update'&&req.method==='POST'){
   const set:any={};if(typeof body.active==='boolean')set.active=body.active?1:0;if(['entry','exit','both'].includes(body.mode))set.mode=body.mode;
   if(!Object.keys(set).length)return reply({error:'Nada para alterar.'},400);
   const changed=await db.update(devices).set(set).where(eq(devices.id,String(body.id))).returning({id:devices.id});return changed.length?reply({ok:true}):reply({error:'Leitor não encontrado.'},404);
  }
  if(user.role==='staff'&&path==='logs'&&req.method==='GET'){
   const logs=await db.select({id:accessLogs.id,visitId:accessLogs.visitId,visitor:visits.name,device:devices.name,source:accessLogs.source,event:accessLogs.event,reason:accessLogs.reason,created:accessLogs.created}).from(accessLogs).leftJoin(visits,eq(visits.id,accessLogs.visitId)).leftJoin(devices,eq(devices.id,accessLogs.deviceId)).orderBy(desc(accessLogs.created)).limit(200);
   return reply({logs});
  }
  return reply({error:'Operação não encontrada.'},404);
 }catch(error){console.error('FACAMP API',error);return reply({error:'Não foi possível concluir. Tente novamente em instantes.'},500);}
}
export const GET=handle;export const POST=handle;

