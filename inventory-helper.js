import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.57.0?bundle';

const SUPABASE_URL = 'https://hvdvmrzpefvgqjbvudtr.supabase.co';
const SUPABASE_KEY = 'sb_publishable_54gS0b18YHnyUXh7RKiJbw_jRC_sKtz';
const sb = createClient(SUPABASE_URL, SUPABASE_KEY, {
  auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true }
});

let busy = false;
let summaryBusy = false;
let lastSummaryKey = '';
let summaryRows = [];
let finalizedStages = new Set();
let finalizedEditMode = false;
let finalizedEditOriginals = new Map();
const autosaveTimers = new Map();
const autosaveBusy = new Set();
const autosavePending = new Map();

function el(id) { return document.getElementById(id); }
function currentEventId() { return el('eventSelect')?.value || null; }
function currentStage() { return el('countStage')?.value || 'opening'; }
function currentRound() { return Number(el('countRound')?.value || 1); }
function preferredRound() { return Number(el('preferredCountRound')?.value || 1); }
function formatQuantity(value) {
  if (value === null || value === undefined || value === '') return '–';
  return new Intl.NumberFormat('de-AT', { maximumFractionDigits: 3 }).format(Number(value));
}
function toast(message, isError = false) {
  document.querySelector('.toast')?.remove();
  const node = document.createElement('div');
  node.className = 'toast' + (isError ? ' error' : '');
  node.textContent = message;
  document.body.appendChild(node);
  setTimeout(() => node.remove(), 4200);
}
function countPanel() {
  return [...document.querySelectorAll('#content .panel')]
    .find(panel => panel.querySelector('#countStage') && panel.querySelector('#countRound'));
}
function ensureCountControls() {
  const panel = countPanel();
  if (!panel) return;

  const notice = panel.querySelector('.notice');
  if (notice) {
    notice.textContent =
      'Eine vollständige Zählung reicht aus. Die zweite Zählung durch Barchef oder Admin ist optional. Wenn zwei Zählungen voneinander abweichen, entscheidest du unten, welche Runde als verbindlicher Bestand übernommen wird.';
  }

  panel.querySelectorAll('.countval').forEach(input => {
    input.step = '0.001';
    input.inputMode = 'decimal';
    input.placeholder = 'z. B. 1,3';
  });

  const countGrid = panel.querySelector('.count-grid');
  if (countGrid && !panel.querySelector('#wayfCountSummary')) {
    const summary = document.createElement('div');
    summary.id = 'wayfCountSummary';
    summary.className = 'small';
    summary.style.cssText = 'margin-top:10px;line-height:1.5;color:#b9bdc6';
    summary.textContent = 'Zählübersicht wird geladen …';
    countGrid.insertAdjacentElement('afterend', summary);
  }

  const selectors = panel.querySelector('.grid');
  if (selectors && !panel.querySelector('#preferredCountRoundField')) {
    const field = document.createElement('div');
    field.id = 'preferredCountRoundField';
    field.className = 'field';
    field.style.cssText = 'margin-top:10px;width:100%';
    field.innerHTML = `
      <label for="preferredCountRound">Bei unterschiedlichen Mengen übernehmen</label>
      <select id="preferredCountRound">
        <option value="1">1. Zählung übernehmen</option>
        <option value="2">2. Zählung übernehmen</option>
      </select>
      <div class="small" style="margin-top:5px">Wenn nur eine Runde vorhanden ist, verwendet das System automatisch diese Zählung.</div>
    `;
    selectors.insertAdjacentElement('afterend', field);
    field.querySelector('select').addEventListener('change', renderCountSummary);
  }

  const countRoundSelect = el('countRound');
  if (countRoundSelect && !countRoundSelect.dataset.wayfBound) {
    countRoundSelect.dataset.wayfBound = '1';
    countRoundSelect.addEventListener('change', () => loadCountSummary(true));
  }
  const stageSelect = el('countStage');
  if (stageSelect && !stageSelect.dataset.wayfBound) {
    stageSelect.dataset.wayfBound = '1';
    stageSelect.addEventListener('change', () => loadCountSummary(true));
  }
  const eventSelect = el('eventSelect');
  if (eventSelect && !eventSelect.dataset.wayfInventoryBound) {
    eventSelect.dataset.wayfInventoryBound = '1';
    eventSelect.addEventListener('change', () => loadCountSummary(true));
  }

  if (!panel.querySelector('#wayfEditFinalizedCounts')) {
    const edit = document.createElement('button');
    edit.id = 'wayfEditFinalizedCounts';
    edit.type = 'button';
    edit.textContent = 'Abgeschlossene Inventur bearbeiten';
    edit.style.cssText = 'margin-top:12px;width:100%;padding:12px 14px;border:1px solid #a6d83a;border-radius:12px;background:transparent;color:#d4ff46;font-weight:700;display:none';
    edit.addEventListener('click', async () => {
      const cards = [...panel.querySelectorAll('.count-card')].filter(card => card.querySelector('.countval')?.dataset.stock);
      if (!cards.length) { toast('Keine Lagerartikel gefunden.', true); return; }
      if (!finalizedEditMode) {
        finalizedEditOriginals = new Map();
        cards.forEach(card => {
          const input = card.querySelector('.countval');
          finalizedEditOriginals.set(input.dataset.stock, String(input.value ?? ''));
          input.readOnly = false;
          input.style.opacity = '1';
        });
        finalizedEditMode = true;
        edit.textContent = 'Korrekturen speichern';
        toast('Bearbeitungsmodus aktiv. Mengen direkt in den Artikelfeldern ändern.');
        return;
      }
      const changed = cards.map(card => ({card,input:card.querySelector('.countval')}))
        .filter(({input}) => String(input.value ?? '') !== finalizedEditOriginals.get(input.dataset.stock));
      if (!changed.length) {
        finalizedEditMode = false;
        applyFinalizedLock();
        toast('Keine Änderungen vorgenommen.');
        return;
      }
      const reason = prompt('Grund für die nachträgliche Inventurkorrektur:');
      if (!reason || reason.trim().length < 3) { toast('Bitte einen Korrekturgrund eingeben.', true); return; }
      const stage = currentStage();
      const round = currentRound();
      try {
        let totalDelta = 0;
        for (const {input} of changed) {
          const quantity = Number(String(input.value).trim().replace(',', '.'));
          if (!Number.isFinite(quantity) || quantity < 0) throw new Error('Ungültige Menge bei ' + (input.closest('.count-card')?.innerText.split('\\n')[0] || 'Artikel'));
          const {data,error} = await sb.rpc('wayf_edit_finalized_inventory_count',{
            p_event_id:currentEventId(),p_inventory_item_id:input.dataset.stock,
            p_stage:stage,p_round:round,p_quantity:quantity,p_reason:reason.trim()
          });
          if(error) throw error;
          totalDelta += Number(data?.delta || 0);
        }
        finalizedEditMode = false;
        finalizedEditOriginals = new Map();
        lastSummaryKey = '';
        await loadCountSummary(true);
        toast(changed.length + ' Artikel korrigiert. Bestandsänderung gesamt: ' + formatQuantity(totalDelta) + '.');
      } catch(error) {
        toast(error.message || 'Korrektur fehlgeschlagen.',true);
        finalizedEditMode = true;
      }
    });
    const finalizeButton = panel.querySelector('#finalizeCounts');
    (finalizeButton || panel).insertAdjacentElement(finalizeButton ? 'beforebegin' : 'beforeend', edit);
  }
  renderCountSummary();
  loadCountSummary(false);
}

async function loadCountSummary(force) {
  const eventId = currentEventId();
  const stage = currentStage();
  if (!eventId) return;
  const key = eventId + ':' + stage;

  // If another refresh is already running, wait for it. A forced refresh
  // (especially before finalization) must never continue with stale rows.
  if (summaryBusy) {
    while (summaryBusy) {
      await new Promise(resolve => setTimeout(resolve, 25));
    }
  }

  if (!force && lastSummaryKey === key && summaryRows.length) return;

  summaryBusy = true;
  try {
    const { data, error } = await sb.rpc('wayf_inventory_count_summary', {
      p_event_id: eventId,
      p_stage: stage
    });
    if (error) throw error;
    summaryRows = Array.isArray(data) ? data : [];
    const { data: finalizations, error: finalError } = await sb.rpc('wayf_get_finalized_inventory_stages', { p_event_id: eventId });
    if (!finalError) finalizedStages = new Set(Array.isArray(finalizations) ? finalizations : []);
    applyFinalizedLock();
    lastSummaryKey = key;
    renderCountSummary();
    return summaryRows;
  } catch (error) {
    const summary = el('wayfCountSummary');
    if (summary) summary.textContent = 'Zählübersicht konnte nicht geladen werden: ' + error.message;
    throw error;
  } finally {
    summaryBusy = false;
  }
}

function applyFinalizedLock() {
  const panel = countPanel();
  if (!panel) return;
  const locked = finalizedStages.has(currentStage()) && !finalizedEditMode;
  panel.querySelectorAll('.countval').forEach(input => {
    input.readOnly = locked;
    input.setAttribute('aria-readonly', locked ? 'true' : 'false');
    input.style.opacity = locked ? '0.72' : '';
  });
  const save = el('saveCounts');
  const finalize = el('finalizeCounts');
  if (save) {
    save.disabled = locked;
    save.title = locked ? 'Diese Inventur ist abgeschlossen. Bitte die Korrekturfunktion verwenden.' : '';
  }
  if (finalize) {
    finalize.disabled = locked;
    finalize.title = locked ? 'Diese Inventur ist bereits abgeschlossen.' : '';
  }
  const edit = el('wayfEditFinalizedCounts');
  if (edit) { edit.style.display = finalizedStages.has(currentStage()) ? 'block' : 'none'; edit.textContent = finalizedEditMode ? 'Korrekturen speichern' : 'Abgeschlossene Inventur bearbeiten'; }
}

function renderCountSummary() {
  const panel = countPanel();
  if (!panel) return;
  const summary = el('wayfCountSummary');
  if (!summary) return;

  const map = new Map(summaryRows.map(row => [row.inventory_item_id, row]));
  let differences = 0;
  panel.querySelectorAll('.count-card').forEach(card => {
    const input = card.querySelector('.countval');
    if (!input) return;
    const row = map.get(input.dataset.stock);
    // A closing count must start empty when no closing count has been saved.
    // The core UI can otherwise leave opening/current values in the input as defaults.
    const hasSavedStageValue = row && (currentRound() === 2 ? row.round2 != null : row.round1 != null);
    if (currentStage() === 'closing' && !hasSavedStageValue && !input.dataset.wayfEdited) {
      input.value = '';
    }
    if ((!input.value || !input.value.trim()) && !input.dataset.wayfEdited && row) {
      const savedValue = currentRound() === 2 ? row.round2 : row.round1;
      if (savedValue != null) input.value = String(savedValue).replace('.', ',');
    }
    let line = card.querySelector('[data-wayf-round-summary]');
    if (!line) {
      line = document.createElement('div');
      line.dataset.wayfRoundSummary = '1';
      line.style.cssText = 'margin-top:6px;font-size:12px;line-height:1.4;color:#aeb3bd';
      input.insertAdjacentElement('afterend', line);
    }
    if (!row || (row.round1 == null && row.round2 == null)) {
      line.textContent = 'Noch nicht gespeichert';
      line.style.color = '#aeb3bd';
      return;
    }
    const parts = [];
    if (row.round1 != null) parts.push('Runde 1: ' + formatQuantity(row.round1));
    if (row.round2 != null) parts.push('Runde 2: ' + formatQuantity(row.round2));
    if (row.differs) {
      differences++;
      parts.push('abweichend');
      line.style.color = '#f0c77a';
    } else {
      line.style.color = '#aeb3bd';
    }
    line.textContent = parts.join(' · ');
  });

  const present = summaryRows.filter(row => row.round1 != null || row.round2 != null).length;
  const oneOnly = summaryRows.filter(row => (row.round1 == null) !== (row.round2 == null)).length;
  summary.textContent = present
    ? present + ' von ' + summaryRows.length + ' Artikeln gezählt · ' +
      oneOnly + ' Artikel mit nur einer Zählung · ' +
      differences + ' abweichende Werte.'
    : 'Noch keine Zählungen gespeichert. Eine vollständige Zählung reicht für den Abschluss.';
}


async function saveOneCount(input) {
  if (finalizedStages.has(currentStage())) { if (finalizedEditMode) return; toast('Diese Inventur ist bereits abgeschlossen. Bitte „Abgeschlossene Inventur bearbeiten“ verwenden.', true); return; }
  const eventId = currentEventId();
  const raw = String(input.value ?? '').trim().replace(',', '.');
  if (!eventId || !input.dataset.stock) return;

  const key = [eventId, currentStage(), currentRound(), input.dataset.stock].join(':');
  if (autosaveBusy.has(key)) {
    autosavePending.set(key, input);
    return;
  }
  autosaveBusy.add(key);
  const card = input.closest('.count-card');
  let line = card?.querySelector('[data-wayf-round-summary]');
  if (!line && card) {
    line = document.createElement('div');
    line.dataset.wayfRoundSummary = '1';
    line.style.cssText = 'margin-top:6px;font-size:12px;line-height:1.4;color:#aeb3bd';
    input.insertAdjacentElement('afterend', line);
  }
  if (line) { line.textContent = raw ? 'Wird automatisch gespeichert …' : 'Eintrag wird gelöscht …'; line.style.color = '#f0c77a'; }

  try {
    const { data: sessionData, error: sessionError } = await sb.auth.getSession();
    if (sessionError) throw sessionError;
    const userId = sessionData?.session?.user?.id;
    if (!userId) throw new Error('Bitte neu anmelden.');

    if (!raw) {
      const { error } = await sb.from('wayf_inventory_counts')
        .delete()
        .eq('event_id', eventId)
        .eq('inventory_item_id', input.dataset.stock)
        .eq('count_stage', currentStage())
        .eq('count_round', currentRound());
      if (error) throw error;
      if (line) { line.textContent = 'Eintrag gelöscht'; line.style.color = '#8fd3a8'; }
    } else {
      const quantity = Number(raw);
      if (!Number.isFinite(quantity) || quantity < 0) throw new Error('Bitte eine gültige Menge ab 0 eingeben.');
      const { error } = await sb.from('wayf_inventory_counts').upsert({
        event_id: eventId,
        inventory_item_id: input.dataset.stock,
        count_stage: currentStage(),
        count_round: currentRound(),
        quantity,
        counted_by: userId
      }, { onConflict: 'event_id,inventory_item_id,count_stage,count_round' });
      if (error) throw error;
      if (line) { line.textContent = 'Automatisch gespeichert'; line.style.color = '#8fd3a8'; }
    }

    lastSummaryKey = '';
    await loadCountSummary(true);
    input.dataset.wayfEdited = '';
  } catch (error) {
    if (line) { line.textContent = 'Nicht gespeichert: ' + error.message; line.style.color = '#ff9292'; }
  } finally {
    autosaveBusy.delete(key);
    const pendingInput = autosavePending.get(key);
    if (pendingInput) {
      autosavePending.delete(key);
      queueCountAutosave(pendingInput, true);
    }
  }
}

function queueCountAutosave(input, immediate = false) {
  if (!input?.dataset?.stock) return;
  const key = [currentEventId(), currentStage(), currentRound(), input.dataset.stock].join(':');
  const old = autosaveTimers.get(key);
  if (old) clearTimeout(old);
  const timer = setTimeout(() => {
    autosaveTimers.delete(key);
    saveOneCount(input);
  }, immediate ? 0 : 650);
  autosaveTimers.set(key, timer);
}

async function saveCounts() {
  if (finalizedStages.has(currentStage())) { toast('Diese Inventur ist bereits abgeschlossen. Bitte die Korrekturfunktion verwenden.', true); return; }
  if (busy) return;
  busy = true;
  const button = el('saveCounts');
  if (button) button.disabled = true;
  try {
    const eventId = currentEventId();
    const stage = currentStage();
    const round = currentRound();
    if (!eventId) throw new Error('Bitte zuerst ein Event auswählen.');

    const { data: sessionData, error: sessionError } = await sb.auth.getSession();
    if (sessionError) throw sessionError;
    const userId = sessionData?.session?.user?.id;
    if (!userId) throw new Error('Deine Anmeldung ist abgelaufen. Bitte neu anmelden.');

    const inputs = [...document.querySelectorAll('#content .countval')];
    if (!inputs.length) throw new Error('Es wurden keine Lagerartikel zum Zählen gefunden.');

    const records = [];
    for (const input of inputs) {
      const raw = String(input.value || '').trim().replace(',', '.');
      if (!raw) throw new Error('Bitte für jeden Lagerartikel eine Menge eingeben. Es fehlt mindestens ein Wert.');
      const quantity = Number(raw);
      if (!Number.isFinite(quantity) || quantity < 0) {
        throw new Error('Ungültige Menge bei ' + (input.closest('.count-card')?.querySelector('b')?.textContent || 'einem Lagerartikel') + '.');
      }
      records.push({
        event_id: eventId,
        inventory_item_id: input.dataset.stock,
        count_stage: stage,
        count_round: round,
        quantity,
        counted_by: userId
      });
    }

    const { error } = await sb.from('wayf_inventory_counts').upsert(records, {
      onConflict: 'event_id,inventory_item_id,count_stage,count_round'
    });
    if (error) throw error;

    toast('Zählung gespeichert. Du kannst Werte in derselben Runde später korrigieren.');
    lastSummaryKey = '';
    await loadCountSummary(true);
  } catch (error) {
    toast(error.message || 'Zählung konnte nicht gespeichert werden.', true);
  } finally {
    busy = false;
    if (button) button.disabled = false;
  }
}

async function finalizeCounts() {
  if (finalizedStages.has(currentStage())) { toast('Diese Inventur ist bereits abgeschlossen.', true); return; }
  if (busy) return;
  busy = true;
  const button = el('finalizeCounts');
  if (button) button.disabled = true;
  try {
    const eventId = currentEventId();
    const stage = currentStage();
    const preferred = preferredRound();
    if (!eventId) throw new Error('Bitte zuerst ein Event auswählen.');

    await loadCountSummary(true);
    const differences = summaryRows.filter(row => row.differs).length;
    if (differences > 0) {
      const choice = preferred === 1 ? '1. Zählung' : '2. Zählung';
      if (!confirm('Es gibt ' + differences + ' Artikel mit unterschiedlichen Zählmengen.\n\nAls verbindlichen Bestand übernimmst du: ' + choice + '.\n\nFortfahren?')) {
        return;
      }
    }

    const { data, error } = await sb.rpc('wayf_finalize_inventory', {
      p_event_id: eventId,
      p_stage: stage,
      p_preferred_round: preferred
    });
    if (error) throw error;

    const diffs = Number(data?.items_with_different_counts || 0);
    const message = diffs
      ? 'Inventur abgeschlossen. ' + diffs + ' Abweichungen – Runde ' + preferred + ' wurde übernommen.'
      : 'Inventur abgeschlossen. Eine Zählung pro Artikel hat ausgereicht.';
    toast(message);
    setTimeout(() => window.location.reload(), 1100);
  } catch (error) {
    toast(error.message || 'Inventur konnte nicht abgeschlossen werden.', true);
  } finally {
    busy = false;
    if (button) button.disabled = false;
  }
}

document.addEventListener('input', event => {
  const input = event.target?.closest?.('#content .countval');
  if (input && !finalizedStages.has(currentStage())) {
    input.dataset.wayfEdited = '1';
    queueCountAutosave(input, false);
  }
}, true);
document.addEventListener('change', event => {
  const input = event.target?.closest?.('#content .countval');
  if (input && !finalizedStages.has(currentStage())) queueCountAutosave(input, true);
}, true);

document.addEventListener('click', event => {
  const target = event.target?.closest?.('#saveCounts,#finalizeCounts');
  if (!target) return;
  event.preventDefault();
  event.stopPropagation();
  event.stopImmediatePropagation();
  if (target.id === 'saveCounts') saveCounts();
  else finalizeCounts();
}, true);

const observer = new MutationObserver(() => {
  if (!window.__wayfInventoryUiQueued) {
    window.__wayfInventoryUiQueued = true;
    requestAnimationFrame(() => {
      window.__wayfInventoryUiQueued = false;
      ensureCountControls();
    });
  }
});
observer.observe(document.body, { childList: true, subtree: true });
ensureCountControls();