import assert from "node:assert/strict";
import { generateKeyPair, SignJWT, exportJWK, createLocalJWKSet, jwtVerify } from "jose";
import { verifyAccessRequest, verifyAccessServiceRequest } from "../src/access-auth.js";
import { createAdminHandler } from "../src/admin-index.js";
import { ledgerSummary, validateResearchDocument } from "../src/research-records.js";

const actor = { actorType: "editor", actorId: "editor@example.com", email: "editor@example.com" };
const COMMANDS = new Set(["check", "test"]);

class FakeStatement {
  constructor(db, sql) { this.db=db; this.sql=sql.replace(/\s+/g," ").trim(); this.values=[]; }
  bind(...values){this.values=values;return this}
  async run(){return this.db.run(this.sql,this.values)}
  async all(){return {results:this.db.all(this.sql,this.values)}}
  async first(column){const row=this.db.all(this.sql,this.values)[0]??null;return column&&row?row[column]:row}
}
class FakeDB {
  constructor(){this.s={intakes:[],analyses:[],drafts:[],decisions:[],audit:[],idem:[],jobs:[],sources:[],claims:[],claimSources:[],researchRecords:[],researchRevisions:[]};this.failAudit=false}
  prepare(sql){return new FakeStatement(this,sql)}
  async batch(statements){const before=structuredClone(this.s);try{const out=[];for(const statement of statements)out.push(await statement.run());return out}catch(error){this.s=before;throw error}}
  run(sql,v){
    if(sql.startsWith("INSERT INTO intakes")){this.s.intakes.push({id:v[0],origin:v[1],submitted_url:v[2],submitted_at:v[3],submitter_note:v[4],status:v[5],analysis_status:v[6],created_at:v[7],updated_at:v[8]});return {success:true}}
    if(sql.startsWith("INSERT INTO analysis_jobs")){this.s.jobs.push({id:v[0],intake_id:v[1],job_type:v[2],state:v[3],attempt:v[4],source_id:v[5],analysis_id:v[6],enqueued_at:v[7],started_at:v[8],completed_at:v[9],last_error_code:v[10],last_error_message:v[11],created_at:v[12],updated_at:v[13]});return {success:true}}
    if(sql.startsWith("INSERT INTO editorial_drafts")){if(this.s.drafts.some((d)=>d.intake_id===v[1]&&d.revision===v[2]))throw new Error("UNIQUE constraint failed: editorial_drafts.intake_id, editorial_drafts.revision");this.s.drafts.push({id:v[0],intake_id:v[1],revision:v[2],story_id:v[3],headline:v[4],summary:v[5],fml_kicker:v[6],category:v[7],severity:v[8],topic_tags_json:v[9],created_at:v[10],created_by:v[11]});return {success:true}}
    if(sql.startsWith("INSERT INTO editorial_decisions")){this.s.decisions.push({id:v[0],intake_id:v[1],draft_id:v[2],decision:v[3],decided_by:v[4],decided_at:v[5],notes:v[6]});return {success:true}}
    if(sql.startsWith("INSERT INTO audit_events")){if(this.failAudit)throw new Error("synthetic audit failure");this.s.audit.push({id:v[0],actor_type:v[1],actor_id:v[2],action:v[3],entity_type:v[4],entity_id:v[5],metadata_json:v[6],created_at:v[7]});return {success:true}}
    if(sql.startsWith("INSERT INTO idempotency_records")){this.s.idem.push({key:v[0],actor_id:v[1],operation:v[2],request_hash:v[3],response_status:v[4],response_json:v[5],created_at:v[6]});return {success:true}}
    if(sql.startsWith("INSERT INTO research_records")){if(this.s.researchRecords.some((x)=>x.slug===v[1]))throw new Error("UNIQUE constraint failed: research_records.slug");this.s.researchRecords.push({id:v[0],slug:v[1],title:v[2],subtitle:v[3],classification:v[4],jurisdiction:v[5],research_initiated_at:v[6],last_material_update_at:v[7],last_verified_at:v[8],research_status:v[9],editorial_status:v[10],publication_status:"unpublished",responsible_editor:v[11],version:1,document_json:v[12],created_at:v[13],created_by:v[14],updated_at:v[15],updated_by:v[16]});return {success:true}}
    if(sql.startsWith("INSERT INTO research_record_revisions")){const initial=v.length===7;const revision=initial?1:v[2];const offset=initial?2:3;if(this.s.researchRevisions.some((x)=>x.record_id===v[1]&&x.revision===revision))throw new Error("UNIQUE constraint failed: research_record_revisions.record_id, research_record_revisions.revision");this.s.researchRevisions.push({id:v[0],record_id:v[1],revision,metadata_json:v[offset],document_json:v[offset+1],change_note:v[offset+2],created_at:v[offset+3],created_by:v[offset+4]});return {success:true}}
    if(sql.startsWith("UPDATE research_records SET")){const row=this.s.researchRecords.find((x)=>x.id===v[12]);if(!row||row.version!==v[13]||row.publication_status!=="unpublished")return {success:true,meta:{changes:0}};Object.assign(row,{title:v[0],subtitle:v[1],classification:v[2],jurisdiction:v[3],last_material_update_at:v[4],last_verified_at:v[5],research_status:v[6],editorial_status:v[7],responsible_editor:v[8],version:row.version+1,document_json:v[9],updated_at:v[10],updated_by:v[11]});return {success:true,meta:{changes:1}}}
    if(sql.startsWith("UPDATE intakes SET updated_at")){const row=this.s.intakes.find((x)=>x.id===v[1]);if(row)row.updated_at=v[0];return {success:true}}
    if(sql.startsWith("UPDATE intakes SET status = ?")){const row=this.s.intakes.find((x)=>x.id===v[2]);if(row){row.status=v[0];row.updated_at=v[1]}return {success:true}}
    if(sql.startsWith("UPDATE analysis_jobs SET state='queued'")){const row=this.s.jobs.find((x)=>x.id===v[2]&&x.intake_id===v[3]);if(row){row.state="queued";row.enqueued_at=v[0];row.updated_at=v[1]}return {success:true}}
    if(sql.startsWith("UPDATE intakes SET status='queued'")){const row=this.s.intakes.find((x)=>x.id===v[1]);if(row){row.status="queued";row.analysis_status="queued";row.updated_at=v[0]}return {success:true}}
    if(sql.startsWith("UPDATE idempotency_records SET response_status")){const row=this.s.idem.find((x)=>x.actor_id===v[2]&&x.operation===v[3]&&x.key===v[4]);if(row){row.response_status=v[0];row.response_json=v[1]}return {success:true}}
    throw new Error(`Unhandled run: ${sql}`)
  }
  all(sql,v){
    if(sql.startsWith("SELECT id, slug, title, subtitle, classification, jurisdiction, research_initiated_at"))return this.s.researchRecords.map(({id,slug,title,subtitle,classification,jurisdiction,research_initiated_at,last_material_update_at,last_verified_at,research_status,editorial_status,publication_status,responsible_editor,version,created_at,updated_at})=>({id,slug,title,subtitle,classification,jurisdiction,research_initiated_at,last_material_update_at,last_verified_at,research_status,editorial_status,publication_status,responsible_editor,version,created_at,updated_at}));
    if(sql.startsWith("SELECT * FROM research_records WHERE slug = ?"))return this.s.researchRecords.filter((x)=>x.slug===v[0]);
    if(sql.startsWith("SELECT revision, change_note, created_at, created_by FROM research_record_revisions"))return this.s.researchRevisions.filter((x)=>x.record_id===v[0]).sort((a,b)=>b.revision-a.revision).slice(0,100).map(({revision,change_note,created_at,created_by})=>({revision,change_note,created_at,created_by}));
    if(sql.startsWith("SELECT packet.* FROM echo_packets"))return [];
    if(sql.startsWith("SELECT id, created_at FROM audit_events WHERE action = 'echo.candidate_package_bound'"))return [];
    if(sql.startsWith("SELECT * FROM idempotency_records"))return this.s.idem.filter((x)=>x.actor_id===v[0]&&x.operation===v[1]&&x.key===v[2]);
    if(sql==="SELECT * FROM intakes WHERE id = ?")return this.s.intakes.filter((x)=>x.id===v[0]);
    if(sql.startsWith("SELECT * FROM intakes WHERE submitted_url = ?"))return this.s.intakes.filter((x)=>x.submitted_url===v[0]).slice(-1);
    if(sql.startsWith("SELECT * FROM editorial_drafts WHERE intake_id = ? ORDER BY revision DESC"))return this.s.drafts.filter((x)=>x.intake_id===v[0]).sort((a,b)=>b.revision-a.revision).slice(0,1);
    if(sql.startsWith("SELECT * FROM analysis_jobs WHERE intake_id = ? AND state IN"))return this.s.jobs.filter((x)=>x.intake_id===v[0]&&["pending_enqueue","queued","running","retrying"].includes(x.state)).slice(-1);
    if(sql.startsWith("SELECT * FROM analysis_jobs WHERE intake_id = ? ORDER BY created_at DESC"))return this.s.jobs.filter((x)=>x.intake_id===v[0]).slice(-1);
    if(sql.startsWith("SELECT * FROM analysis_jobs WHERE id = ?"))return this.s.jobs.filter((x)=>x.id===v[0]);
    if(sql==="SELECT * FROM editorial_drafts WHERE id = ?")return this.s.drafts.filter((x)=>x.id===v[0]);
    if(sql.startsWith("SELECT * FROM editorial_drafts WHERE intake_id = ? ORDER BY revision ASC"))return this.s.drafts.filter((x)=>x.intake_id===v[0]).sort((a,b)=>a.revision-b.revision);
    if(sql.startsWith("SELECT * FROM analyses WHERE intake_id"))return this.s.analyses.filter((x)=>x.intake_id===v[0]);
    if(sql.startsWith("SELECT * FROM editorial_decisions WHERE intake_id"))return this.s.decisions.filter((x)=>x.intake_id===v[0]);
    if(sql.startsWith("SELECT * FROM audit_events"))return this.s.audit.filter((x)=>x.entity_type===v[0]&&x.entity_id===v[1]);
    if(sql.startsWith("SELECT * FROM analysis_jobs WHERE intake_id = ? ORDER BY created_at ASC"))return this.s.jobs.filter((x)=>x.intake_id===v[0]);
    if(sql.startsWith("SELECT id, intake_id, url"))return this.s.sources.filter((x)=>x.intake_id===v[0]);
    if(sql.startsWith("SELECT * FROM claims WHERE intake_id"))return this.s.claims.filter((x)=>x.intake_id===v[0]);
    if(sql.startsWith("SELECT claim_sources.*"))return this.s.claimSources.filter((x)=>x.intake_id===v[0]);
    if(sql.startsWith("SELECT intakes.*")){let rows=[...this.s.intakes];let i=0;if(sql.includes("status <> ?"))rows=rows.filter((x)=>x.status!==v[i++]);else if(sql.includes("status = ?"))rows=rows.filter((x)=>x.status===v[i++]);if(sql.includes("origin = ?"))rows=rows.filter((x)=>x.origin===v[i++]);return rows.slice(0,v.at(-1)).map((x)=>({...x,latest_recommendation:null,latest_category:null,latest_severity:null,latest_draft_revision:this.s.drafts.filter((d)=>d.intake_id===x.id).sort((a,b)=>b.revision-a.revision)[0]?.revision??null,latest_decision:this.s.decisions.filter((d)=>d.intake_id===x.id).at(-1)?.decision??null}))}
    throw new Error(`Unhandled all: ${sql}`)
  }
}

function request(path,{method="GET",body,headers={}}={}){return new Request(`https://admin.example${path}`,{method,body:body===undefined?undefined:JSON.stringify(body),headers:{...(body===undefined?{}:{"content-type":"application/json"}),...headers}})}
async function body(response){return response.json()}
function app(db,authenticate=async()=>actor){return createAdminHandler({authenticate}).bind(null)}
async function call(handler,db,path,options){return handler(request(path,options),{SBNS_DB:db,ANALYSIS_QUEUE:{send:async()=>({})},ADMIN_ASSETS:{fetch:()=>new Response("asset")}})}

async function jwtTests(){
  const {publicKey,privateKey}=await generateKeyPair("RS256");const jwk=await exportJWK(publicKey);jwk.kid="test";jwk.alg="RS256";const local=createLocalJWKSet({keys:[jwk]});const env={ACCESS_TEAM_DOMAIN:"https://team.cloudflareaccess.com",ACCESS_AUD:"aud"};
  const sign=(claims={},options={})=>new SignJWT({email:"editor@example.com",...claims}).setProtectedHeader({alg:"RS256",kid:"test"}).setIssuer(options.issuer||env.ACCESS_TEAM_DOMAIN).setAudience(options.audience||env.ACCESS_AUD).setIssuedAt().setExpirationTime(options.exp||"5m").sign(privateKey);
  const verifier=(token,_remote,config)=>jwtVerify(token,local,config);
  await assert.rejects(()=>verifyAccessRequest(request("/",{}),env,verifier));
  const wrongIssuer=await sign({}, {issuer:"https://wrong.cloudflareaccess.com"});
  const wrongAudience=await sign({}, {audience:"wrong"});
  const expired=await sign({}, {exp:"-1m"});
  const missingEmail=await new SignJWT({}).setProtectedHeader({alg:"RS256",kid:"test"}).setIssuer(env.ACCESS_TEAM_DOMAIN).setAudience(env.ACCESS_AUD).setExpirationTime("5m").sign(privateKey);
  await assert.rejects(()=>verifyAccessRequest(new Request("https://x",{headers:{"Cf-Access-Jwt-Assertion":wrongIssuer}}),env,verifier));
  await assert.rejects(()=>verifyAccessRequest(new Request("https://x",{headers:{"Cf-Access-Jwt-Assertion":wrongAudience}}),env,verifier));
  await assert.rejects(()=>verifyAccessRequest(new Request("https://x",{headers:{"Cf-Access-Jwt-Assertion":expired}}),env,verifier));
  await assert.rejects(()=>verifyAccessRequest(new Request("https://x",{headers:{"Cf-Access-Jwt-Assertion":missingEmail}}),env,verifier));
  const valid=await verifyAccessRequest(new Request("https://x",{headers:{"Cf-Access-Jwt-Assertion":await sign()}}),env,verifier);assert.equal(valid.email,"editor@example.com");
  return 6;
}

async function apiTests(){
  let count=0;const pass=(condition,message)=>{assert.ok(condition,message);count++};const db=new FakeDB();
  let handler=app(db,async()=>{throw new Error("AUTH_REQUIRED")});let response=await call(handler,db,"/api/admin/session");pass(response.status===401,"missing auth");
  handler=app(db,async()=>{throw new Error("AUTH_REQUIRED")});response=await call(handler,db,"/api/admin/session");pass((await body(response)).error.code==="AUTH_REQUIRED","invalid auth");
  handler=app(db);response=await call(handler,db,"/api/admin/session");pass(response.status===200,"valid actor");const session=await body(response);pass(session.actor.email===actor.email&&!JSON.stringify(session).includes("jwt"),"session/no JWT");
  const researchCollection="/api/admin/research-records";
  const researchIdentity={slug:"synthetic-record",title:"Synthetic Research Record",subtitle:"Synthetic private outline",classification:"Investigative Research Record",jurisdiction:"Synthetic jurisdiction",research_initiated_at:"2026-12-03",responsible_editor:"editor@example.com"};
  const researchPath=researchCollection+"/"+researchIdentity.slug;
  handler=app(db,async()=>{throw new Error("AUTH_REQUIRED")});response=await call(handler,db,researchCollection);pass(response.status===401&&response.headers.get("cache-control")==="no-store","private Research Record list rejects unauthenticated access without caching");
  handler=app(db);response=await call(handler,db,researchCollection);pass(response.status===200&&(await body(response)).records.length===0,"empty private record list is available to authenticated editor");
  response=await call(handler,db,researchPath);pass(response.status===404,"uninitialized private record is not treated as public content");
  pass((await call(handler,db,researchCollection,{method:"POST",body:{...researchIdentity,publication_status:"published"}})).status===400,"record creation cannot set publication status");
  pass((await call(handler,db,researchCollection,{method:"POST",body:{...researchIdentity,research_initiated_at:"2026-02-30"}})).status===400,"invalid calendar date is rejected");
  response=await call(handler,db,researchCollection,{method:"POST",body:researchIdentity});const researchCreated=await body(response);pass(response.status===201&&researchCreated.record.publication_status==="unpublished","editor creates a private unpublished record outline");
  pass(researchCreated.record.document.sections.length===18&&researchCreated.record.document.evidence.length===0,"record outline includes all sections without asserting findings");
  pass(response.headers.get("cache-control")==="no-store"&&response.headers.get("x-robots-tag")==="noindex, nofollow, noarchive","private record response is not cached or indexed");
  response=await call(handler,db,researchPath);pass(response.status===200&&(await body(response)).record.slug==="synthetic-record","only authenticated editor API retrieves record");
  response=await call(handler,db,researchCollection,{method:"POST",body:researchIdentity});pass(response.status===200&&(await body(response)).created===false,"record initialization is idempotent");
  const revisedDocument=structuredClone(researchCreated.record.document);revisedDocument.introduction="Synthetic editor test text.";revisedDocument.sections[0].status="draft";revisedDocument.sections[0].body="Synthetic test body.";
  const researchMetadata={title:"Synthetic Research Record",subtitle:"Synthetic private outline",classification:"Investigative Research Record",jurisdiction:"Synthetic jurisdiction",last_material_update_at:"2026-12-22",last_verified_at:null,research_status:"in_progress",editorial_status:"editorial_review_required",responsible_editor:"editor@example.com"};
  const saveResearch=(expectedVersion,document=revisedDocument,metadata=researchMetadata)=>call(handler,db,researchPath,{method:"PUT",body:{expected_version:expectedVersion,metadata,document,change_note:"Synthetic test revision; no investigative claims."}});
  response=await saveResearch(1);const researchSaved=await body(response);pass(response.status===200&&researchSaved.record.version===2&&researchSaved.record.publication_status==="unpublished","editor save creates an unpublished versioned revision");
  response=await call(handler,db,researchPath+"/revisions");const researchHistory=await body(response);pass(response.status===200&&researchHistory.revisions.length===2&&researchHistory.revisions[0].revision===2,"append-only revision history is available to editor");
  pass((await saveResearch(1)).status===409,"stale editor save is rejected");
  const invalidDocument=structuredClone(revisedDocument);invalidDocument.sections[0].title="Changed section";pass((await saveResearch(2,invalidDocument)).status===400,"invalid record structure is rejected server-side");
  pass((await saveResearch(2,revisedDocument,{...researchMetadata,publication_status:"published"})).status===400,"editor cannot change publication status");
  pass((await call(handler,db,"/api/admin/research-records/unknown")).status===404,"unknown record slug is denied");
  pass((await call(handler,db,"/api/research-records/"+researchIdentity.slug)).status===404,"non-admin API path cannot retrieve private content");
  pass(validateResearchDocument(revisedDocument)===null,"structured record schema accepts valid document");
  const invalidTransactionDocument=structuredClone(revisedDocument);invalidTransactionDocument.financial_transactions=[{id:"cost-1",classification:"corrective_legal",causation_assessment:"supported",amount_paid:100,unsupported_field:"ignored"}];pass(validateResearchDocument(invalidTransactionDocument)!==null,"unsupported financial transaction fields are rejected");
  const invalidCausationDocument=structuredClone(revisedDocument);invalidCausationDocument.financial_transactions=[{id:"cost-1",classification:"corrective_legal",causation_assessment:"assumed",amount_paid:100}];pass(validateResearchDocument(invalidCausationDocument)!==null,"unverified financial causation cannot enter the supported ledger class");
  pass(ledgerSummary([]).established===false&&ledgerSummary([]).gross===null,"unquantified corrective expense remains Not yet established");
  const ledger=ledgerSummary([{classification:"corrective_legal",causation_assessment:"supported",amount_paid:100},{classification:"reimbursement",causation_assessment:"supported",amount_paid:20},{classification:"ordinary_cost_offset",causation_assessment:"supported",amount_paid:10},{classification:"corrective_legal",causation_assessment:"unverified",amount_paid:900}]);
  pass(ledger.gross===100&&ledger.reimbursements===20&&ledger.offsets===10&&ledger.net===70,"supported financial totals exclude unverified costs and calculate offsets");
  response=await call(handler,db,"/api/admin/discovery/search?q=%28a%20OR%20b%29");pass(response.status===400&&(await body(response)).error.code==="INVALID_DISCOVERY_QUERY","invalid search is rejected before network access");
  const create=(payload,key="i1")=>call(handler,db,"/api/admin/intakes",{method:"POST",body:payload,headers:{"Idempotency-Key":key}});
  response=await create({submitted_url:"https://example.com/report",submitter_note:"note"});const created=await body(response);pass(response.status===201,"create intake");const id=created.intake.id;
  response=await create({submitted_url:"https://example.com/report?utm_source=mail",submitter_note:"duplicate"},"duplicate-url");pass(response.status===200&&(await body(response)).intake.id===id&&db.s.intakes.length===1,"normalized URL reuses existing Story File");
  pass((await create({submitted_url:"nope"},"bad")).status===400,"malformed URL");pass((await create({submitted_url:"https://u:p@example.com"},"creds")).status===400,"credential URL");pass((await create({submitted_url:"https://example.com",submitter_note:"x".repeat(2001)},"note")).status===400,"note bound");
  response=await call(handler,db,"/api/admin/intakes");pass((await body(response)).intakes.length===1,"list");response=await call(handler,db,"/api/admin/intakes?status=queued");pass((await body(response)).intakes.length===1,"status filter");response=await call(handler,db,"/api/admin/intakes?origin=editor");pass((await body(response)).intakes.length===1,"origin filter");response=await call(handler,db,`/api/admin/intakes/${id}`);pass((await body(response)).intake.id===id,"detail");pass((await call(handler,db,"/api/admin/intakes/missing")).status===404,"missing detail");
  const draftPayload={story_id:"story",headline:"Headline",summary:"Summary",fml_kicker:"Kicker",category:"Local",severity:2,topic_tags:["audit"]};const draft=(payload,key)=>call(handler,db,`/api/admin/intakes/${id}/drafts`,{method:"POST",body:payload,headers:{"Idempotency-Key":key}});
  response=await draft(draftPayload,"d1");const d1=(await body(response)).draft;pass(d1.revision===1,"revision1");response=await draft({...draftPayload,headline:"Headline 2"},"d2");const d2=(await body(response)).draft;pass(d2.revision===2,"revision2");pass(db.s.drafts[0].headline==="Headline","immutable");
  const decision=(value,draftId,key)=>call(handler,db,`/api/admin/intakes/${id}/decisions`,{method:"POST",body:{decision:value,draft_id:draftId,notes:null},headers:{"Idempotency-Key":key}});
  pass((await decision("approve",null,"a0")).status===400,"approve requires draft");pass((await decision("hold",null,"h1")).status===201,"hold");pass((await decision("reject",null,"r1")).status===201,"reject");response=await call(handler,db,"/api/admin/intakes?status=rejected");pass((await body(response)).intakes.some((x)=>x.id===id),"Rejected is retrievable through the explicit filter");response=await call(handler,db,"/api/admin/intakes?status=active");pass(!(await body(response)).intakes.some((x)=>x.id===id),"Rejected is absent from Active");pass((await decision("approve",d2.id,"a1")).status===201,"approve exact");
  const other=await body(await create({submitted_url:"https://example.com/other"},"i2"));pass((await call(handler,db,`/api/admin/intakes/${other.intake.id}/decisions`,{method:"POST",body:{decision:"approve",draft_id:d2.id},headers:{"Idempotency-Key":"cross"}})).status===400,"cross intake");
  const discoveryId="intake_synthetic_discovery";db.s.intakes.push({...other.intake,id:discoveryId,origin:"discovery",submitted_url:"https://example.com/discovery",status:"submitted",analysis_status:"not_started"});
  response=await call(handler,db,`/api/admin/intakes/${discoveryId}/analyze`,{method:"POST",body:{},headers:{"Idempotency-Key":"discovery-analysis"}});
  pass(response.status===201&&(await body(response)).queued===true,"selected Watchdesk discovery can enter existing analysis queue");
  pass(db.s.jobs.some((job)=>job.intake_id===discoveryId&&job.state==="queued"),"discovery analysis uses ordinary durable job");
  pass(db.s.intakes.find((x)=>x.id===id).status==="approved","approved status");pass(db.s.audit.some((x)=>x.action==="decision.hold"),"held status/audit");pass(db.s.audit.some((x)=>x.action==="decision.reject"),"rejected status/audit");pass(db.s.audit.every((x)=>x.actor_id===actor.email),"audit actor");
  response=await call(handler,db,"/api/admin/intakes?status=active");pass((await body(response)).intakes.every((x)=>x.status!=="rejected"),"Active excludes rejected in the database query");response=await call(handler,db,"/api/admin/intakes?status=rejected");pass((await body(response)).intakes.length===0,"Rejected remains an explicit server-side filter");
  response=await create({submitted_url:"https://example.com/report",submitter_note:"note"});pass(response.status===201&&db.s.intakes.filter((x)=>x.id===id).length===1,"intake replay");pass((await create({submitted_url:"https://example.com/different"})).status===409,"idempotency conflict");response=await draft({...draftPayload,headline:"Headline 2"},"d2");pass(response.status===201&&db.s.drafts.length===2,"draft replay");response=await decision("approve",d2.id,"a1");pass(response.status===201&&db.s.decisions.filter((x)=>x.decision==="approve").length===1,"decision replay");pass((await call(handler,db,"/api/admin/nope")).status===404,"unknown API");
  pass(db.s.decisions.find((x)=>x.decision==="approve").draft_id!==db.s.drafts[0].id,"approved revision exact");response=await draft({...draftPayload,headline:"Headline 3"},"d3");const d3=(await body(response)).draft;pass(d3.revision===3&&db.s.decisions.find((x)=>x.decision==="approve").draft_id!==d3.id,"latest/approved mismatch detectable");db.failAudit=true;const before=db.s.intakes.length;response=await create({submitted_url:"https://example.com/rollback"},"rollback");pass(response.status===500&&db.s.intakes.length===before,"atomic rollback");db.failAudit=false;
  pass(db.s.audit.some((x)=>x.action==="intake.created"),"intake audit");pass(db.s.audit.some((x)=>x.action==="draft.created"),"draft audit");pass(db.s.idem.length>=6,"idempotency records");pass(db.s.drafts.length===3,"no duplicate revisions");pass(db.s.decisions.length===3,"no duplicate decisions");pass(db.s.intakes.every((x)=>x.analysis_status==="queued")&&db.s.jobs.length===3,"analysis jobs queued");
  return count;
}

async function machineHealthTests(){
  let count=0;const pass=(condition,message)=>{assert.ok(condition,message);count++};
  const {publicKey,privateKey}=await generateKeyPair("RS256");
  const jwk=await exportJWK(publicKey);jwk.kid="health-test";jwk.alg="RS256";
  const local=createLocalJWKSet({keys:[jwk]});
  const verifier=(token,_remote,config)=>jwtVerify(token,local,config);
  const env={ACCESS_TEAM_DOMAIN:"https://team.cloudflareaccess.com",ACCESS_AUD:"admin-audience",SBNS_ADMIN_BUILD_SHA:"a".repeat(40),SBNS_DB:{prepare:()=>({first:async()=>null,all:async()=>({results:[]})})}};
  const sign=(claims,options={})=>new SignJWT(claims).setProtectedHeader({alg:"RS256",kid:"health-test"})
    .setIssuer(options.issuer??env.ACCESS_TEAM_DOMAIN).setAudience(options.audience??env.ACCESS_AUD)
    .setIssuedAt().setExpirationTime(options.exp??"5m").sign(privateKey);
  const machine=await sign({type:"app",sub:"",common_name:"synthetic.access"});
  const human=await sign({type:"app",sub:"human-id",email:"editor@example.com"});
  const headers=(token)=>({"Cf-Access-Jwt-Assertion":token});
  let watchdeskCalls=0;
  const handler=createAdminHandler({
    authenticate:(req,runtime)=>verifyAccessRequest(req,runtime,verifier),
    authenticateMachine:(req,runtime)=>verifyAccessServiceRequest(req,runtime,verifier),
    executeWatchdesk:async()=>{watchdeskCalls++;return {ok:true}},
  });
  const callHealth=(path,token,runtime=env,method="GET")=>handler(request(path,{method,headers:token?headers(token):{}}),runtime);
  let response=await callHealth("/api/admin/health",machine);
  pass(response.status===200,"signed service token reaches health");
  pass(response.headers.get("cache-control")==="no-store","health is not cached");
  const health=await response.json();
  pass(JSON.stringify(health)===JSON.stringify({ok:true,name:"Shocked But Not Surprised Admin",worker:"sbns-admin",revision:env.SBNS_ADMIN_BUILD_SHA}),"health exposes only the expected contract");
  pass((await callHealth("/api/admin/health",null)).status===401,"missing Access JWT is rejected");
  response=await handler(request("/api/admin/health",{headers:{"CF-Access-Client-Id":"synthetic.access","CF-Access-Client-Secret":"untrusted"}}),env);
  pass(response.status===401,"caller-supplied service headers do not authorize health");
  pass((await callHealth("/api/admin/health",human)).status===401,"human JWT does not use machine health");
  response=await callHealth("/api/admin/watchdesk/health",machine);
  const watchdeskHealth=await response.json();
  pass(response.status===200&&response.headers.get("cache-control")==="no-store"&&watchdeskHealth.cron_utc==="0 14,23 * * *"&&watchdeskHealth.latest_run_id===null,"machine token sees only aggregate Watchdesk health");
  pass(!("actor" in watchdeskHealth)&&!("intakes" in watchdeskHealth)&&!("candidates" in watchdeskHealth),"machine health excludes editorial identities and candidate details");
  pass((await callHealth("/api/admin/watchdesk/health",human)).status===401,"human JWT does not use machine Watchdesk health");
  pass((await callHealth("/api/admin/watchdesk/health",null)).status===401,"Watchdesk machine health rejects missing Access JWT");
  pass((await callHealth("/api/admin/watchdesk/health",machine,env,"POST")).status===401,"Watchdesk machine health is GET only");
  response=await callHealth("/api/admin/session",human);
  pass(response.status===200&&(await response.json()).actor.email==="editor@example.com","human session remains available");
  pass((await callHealth("/api/admin/session",machine)).status===401,"service token cannot become an editor session");
  pass((await callHealth("/api/admin/intakes",machine)).status===401,"service token cannot read editorial queue");
  pass((await callHealth("/api/admin/intakes",machine,env,"POST")).status===401,"service token cannot write editorial queue");
  pass((await callHealth("/api/admin/research-records/synthetic-record",machine)).status===401,"service token cannot read private Research Record content");
  pass((await callHealth("/api/admin/watchdesk/status",machine)).status===401,"service token cannot read the human Watchdesk status route");
  response=await callHealth("/api/admin/watchdesk/status",human);
  pass(response.status===200&&(await response.json()).latest===null,"human editor can read Watchdesk status without private queue enumeration");
  response=await handler(request("/api/admin/watchdesk/runs",{method:"POST",body:{dry_run:false},headers:headers(machine)}),env);
  pass(response.status===401&&watchdeskCalls===0,"service token cannot invoke a writing Watchdesk run");
  response=await handler(request("/api/admin/watchdesk/runs",{method:"POST",body:{dry_run:true},headers:headers(human)}),env);
  pass(response.status===200&&watchdeskCalls===1,"signed human editor can invoke a Watchdesk dry run");
  pass((await callHealth("/api/admin/health",machine,env,"POST")).status===401,"machine route accepts GET only");
  pass((await callHealth("/api/admin/unknown",machine)).status===401,"machine identity is not inherited by other routes");
  const wrongAudience=await sign({type:"app",sub:"",common_name:"synthetic.access"},{audience:"other-app"});
  pass((await callHealth("/api/admin/health",wrongAudience)).status===401,"wrong application audience is rejected");
  const wrongIssuer=await sign({type:"app",sub:"",common_name:"synthetic.access"},{issuer:"https://other.cloudflareaccess.com"});
  pass((await callHealth("/api/admin/health",wrongIssuer)).status===401,"wrong Access issuer is rejected");
  const expired=await sign({type:"app",sub:"",common_name:"synthetic.access"},{exp:"-1m"});
  pass((await callHealth("/api/admin/health",expired)).status===401,"expired JWT is rejected");
  const unsignedLookalike="eyJhbGciOiJub25lIn0.eyJ0eXBlIjoiYXBwIiwic3ViIjoiIiwiY29tbW9uX25hbWUiOiJzeW50aGV0aWMuYWNjZXNzIn0.";
  pass((await callHealth("/api/admin/health",unsignedLookalike)).status===401,"unsigned claim lookalike is rejected");
  const missingServiceClaim=await sign({type:"app",sub:""});
  pass((await callHealth("/api/admin/health",missingServiceClaim)).status===401,"JWT without service-token identity is rejected");
  const emailClaim=await sign({type:"app",sub:"",common_name:"synthetic.access",email:"editor@example.com"});
  pass((await callHealth("/api/admin/health",emailClaim)).status===401,"mixed human and machine claims are rejected");
  pass((await callHealth("/api/admin/health",machine,{...env,SBNS_ADMIN_BUILD_SHA:undefined})).status===503,"missing build identity fails health");
  return count;
}

async function check(){await import("../src/admin-index.js");await import("../src/access-auth.js");console.log("Admin contract valid: authenticated routes, bounded writes, static fallback, and no runtime auth bypass.")}
async function test(){const jwt=await jwtTests();const api=await apiTests();const health=await machineHealthTests();console.log(`Admin tests passed: ${api} API scenarios, ${jwt} human JWT scenarios, and ${health} machine-health scenarios.`)}
const command=process.argv[2];if(!COMMANDS.has(command)){console.error("Usage: node scripts/admin-api.mjs <check|test>");process.exitCode=1}else{try{if(command==="check")await check();else await test()}catch(error){console.error(error.stack||error.message);process.exitCode=1}}
