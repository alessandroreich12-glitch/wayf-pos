(()=>{
  const SUPABASE_URL='https://hvdvmrzpefvgqjbvudtr.supabase.co';
  const SUPABASE_KEY='sb_publishable_54gS0b18YHnyUXh7RKiJbw_jRC_sKtz';
  let clientPromise;
  let busy=false;
  const money=n=>new Intl.NumberFormat('de-AT',{style:'currency',currency:'EUR'}).format(Number(n||0));
  const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  function getClient(){
    if(!clientPromise)clientPromise=import('https://esm.sh/@supabase/supabase-js@2.57.0?bundle').then(({createClient})=>createClient(SUPABASE_URL,SUPABASE_KEY,{auth:{persistSession:true,autoRefreshToken:true,detectSessionInUrl:true}}));
    return clientPromise;
  }
  function eventId(){return document.getElementById('eventSelect')?.value||'c6c825a2-6e3d-4bea-bc2f-25146fda1864'}
  function ensureButton(){
    if(document.getElementById('wayfCashSettlementButton'))return;
    const b=document.createElement('button');b.id='wayfCashSettlementButton';b.type='button';b.textContent='Kellner-Abrechnung';
    b.style.cssText='position:fixed;right:18px;bottom:18px;z-index:9000;background:#d6ff47;color:#111;border:0;border-radius:12px;padding:13px 17px;font-weight:800;box-shadow:0 6px 24px #0007;cursor:pointer';
    b.addEventListener('click',open);document.body.appendChild(b);
  }
  function close(){document.getElementById('wayfCashSettlementModal')?.remove()}
  function open(){
    if(document.getElementById('wayfCashSettlementModal'))return;
    const root=document.createElement('div');root.id='wayfCashSettlementModal';
    root.style.cssText='position:fixed;inset:0;z-index:12000;background:#000b;display:flex;align-items:center;justify-content:center;padding:16px';
    root.innerHTML='<section style="width:min(720px,100%);max-height:90vh;overflow:auto;background:#1a1c21;color:#f6f6f7;border:1px solid #444;border-radius:18px;padding:20px;box-shadow:0 20px 70px #000b"><header style="display:flex;justify-content:space-between;align-items:center;gap:12px"><div><h2 style="margin:0 0 5px">Kellner-Abrechnung</h2><div style="color:#aeb3bd;font-size:13px">Bargeld-Soll je Kellner und Gesamtumsatz</div></div><button data-close style="background:#30333a;color:white;border:1px solid #555;border-radius:9px;padding:9px 12px">Schließen</button></header><div id="wayfCashSettlementBody" style="margin-top:18px">Wird geladen …</div><footer style="display:flex;justify-content:flex-end;gap:8px;margin-top:16px"><button data-refresh style="background:#d6ff47;color:#111;border:0;border-radius:10px;padding:11px 15px;font-weight:800">Aktualisieren</button></footer></section>';
    root.addEventListener('click',e=>{if(e.target===root||e.target.closest('[data-close]'))close();if(e.target.closest('[data-refresh]'))load()});document.body.appendChild(root);load();
  }
  async function load(){
    const body=document.getElementById('wayfCashSettlementBody');if(!body||busy)return;
    const id=eventId();if(!id){body.innerHTML='<p style="color:#f0c77a">Bitte zuerst oben ein Event auswählen.</p>';return}
    busy=true;body.textContent='Abrechnung wird geladen …';
    try{
      const sb=await getClient();const {data:sessionData,error:sessionError}=await sb.auth.getSession();if(sessionError)throw sessionError;if(!sessionData?.session)throw new Error('Bitte erneut in WAYF POS anmelden.');
      const {data,error}=await sb.rpc('wayf_waiter_cash_settlement',{p_event_id:id});if(error)throw error;
      const rows=Array.isArray(data)?data:[];const total=rows.reduce((sum,r)=>sum+Number(r.cash_due||0),0);const count=rows.reduce((sum,r)=>sum+Number(r.sales_count||0),0);
      body.innerHTML=(rows.length?'<div style="overflow-x:auto"><table style="width:100%;border-collapse:collapse"><thead><tr style="color:#aeb3bd;text-align:left"><th style="padding:10px 6px;border-bottom:1px solid #444">Kellner</th><th style="padding:10px 6px;border-bottom:1px solid #444;text-align:right">Verkäufe</th><th style="padding:10px 6px;border-bottom:1px solid #444;text-align:right">Abgabe</th></tr></thead><tbody>'+rows.map(r=>'<tr><td style="padding:12px 6px;border-bottom:1px solid #333">'+esc(r.waiter_name)+'</td><td style="padding:12px 6px;border-bottom:1px solid #333;text-align:right">'+Number(r.sales_count||0)+'</td><td style="padding:12px 6px;border-bottom:1px solid #333;text-align:right;font-weight:750">'+money(r.cash_due)+'</td></tr>').join('')+'</tbody></table></div>':'<p>Noch keine bezahlten Verkäufe für dieses Event vorhanden.</p>')+'<div style="margin-top:16px;padding:15px;background:#25282e;border-radius:12px;display:flex;justify-content:space-between;align-items:center;gap:12px"><div><div style="font-size:12px;color:#aeb3bd">GESAMTABGABE · '+count+' Verkäufe</div><div style="font-size:24px;font-weight:850;margin-top:4px">'+money(total)+'</div></div><div style="font-size:12px;color:#aeb3bd;text-align:right">Nur Verkäufe<br>ohne Einladungen und Stornos</div></div><p style="font-size:12px;color:#aeb3bd;line-height:1.45;margin:12px 0 0">Die Beträge zeigen den gebuchten Bargeld-Sollbetrag je Kellner. Tatsächlich gezähltes Bargeld, Wechselgeld oder private Entnahmen werden hier nicht erfasst.</p>';
    }catch(e){body.innerHTML='<p style="color:#ff9b9b">Abrechnung konnte nicht geladen werden: '+esc(e.message||e)+'</p>'}
    finally{busy=false}
  }
  const observer=new MutationObserver(ensureButton);observer.observe(document.body,{childList:true,subtree:true});ensureButton();
})();
