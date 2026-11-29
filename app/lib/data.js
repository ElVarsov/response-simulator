// Loads the Vireon CSVs and turns them into a compact, ID-addressed fact pack.
// Every number an agent sees comes from here, so every claim can be traced to a file.
import { readFileSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
export const DATA_DIR = process.env.VIREON_DATA_DIR || join(HERE, '..', '..', 'source', 'data', 'vireon-data');

export function parseCSV(text) {
  const rows = [];
  let row = [], cell = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (c === '"') q = false;
      else cell += c;
    } else if (c === '"') q = true;
    else if (c === ',') { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(cell); cell = '';
      if (row.length > 1 || row[0] !== '') rows.push(row);
      row = [];
    } else cell += c;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  const [head, ...body] = rows;
  return body.map(r => Object.fromEntries(head.map((h, i) => [h, r[i] ?? ''])));
}

let cache = null;
export function loadData() {
  if (cache) return cache;
  const d = {};
  for (const f of readdirSync(DATA_DIR)) {
    if (f.endsWith('.csv')) d[f.replace('.csv', '')] = parseCSV(readFileSync(join(DATA_DIR, f), 'utf8'));
  }
  cache = d;
  return d;
}

const num = v => Number(v);
const eurM = v => `EUR ${(v / 1e6).toFixed(2)}M`;
const last = a => a[a.length - 1];

// ---------- Fact pack ----------
// id: short stable key agents cite. text: <= ~30 words. src: file it came from.
export function buildFacts(d = loadData()) {
  const F = [];
  const add = (id, text, src) => F.push({ id, text, src });

  // Company
  add('C1', 'Vireon (fictional) makes industrial pumping and dosing equipment and separators for water utilities and food processors. Revenue about EUR 520M a year, 11 countries. Strategy: grow internationally.', 'company_profile.csv');
  add('C2', 'Tampere (Finland): HQ, engineering, final assembly. Brno (Czechia): assembles separators for US orders since Sep 2026.', 'sites.csv');
  add('C3', 'US sales go through distributor Harbor Ridge: 23% commission on list value plus a 3% rebate on US volume growth, paid from the international growth budget. Vireon invoices US customers delivered duty paid.', 'company_profile.csv; incentive_plan_2027.csv');

  // Revenue by market, last 12 months
  const rev = {};
  for (const r of d.revenue_margin_monthly) {
    if (r.month >= '2025-12') rev[r.market] = (rev[r.market] || 0) + num(r.net_revenue_eur);
  }
  add('C4', 'Net revenue Dec 2025-Nov 2026 by market: ' + Object.entries(rev).map(([m, v]) => `${m} ${eurM(v)}`).join('; ') + '.', 'revenue_margin_monthly.csv');

  // Markets
  for (const r of d.dosing_pump_market_annual.filter(r => r.year === '2026E')) {
    const id = { 'Southeast Asia': 'M1', 'United States': 'M2', Europe: 'M3' }[r.region];
    add(id, `${r.region} dosing-pump market 2026E: EUR ${r.dosing_pump_market_eur_m}M, growing ${r.market_growth_pct}%/yr. Vireon EUR ${r.vireon_dosing_pump_net_revenue_eur_m}M, share ${r.vireon_share_pct}%.`, 'dosing_pump_market_annual.csv');
  }
  const us24 = d.dosing_pump_market_annual.find(r => r.year === '2024' && r.region === 'United States');
  add('M4', `Vireon US dosing-pump share fell from ${us24.vireon_share_pct}% (2024) to 1.7% (2026E).`, 'dosing_pump_market_annual.csv');
  const pp = d.price_position_monthly.filter(r => r.month === '2026-11');
  add('M5', 'Price vs local competitors, Nov 2026 (100 = par): ' + pp.filter(r => ['United States', 'Southeast Asia'].includes(r.market)).map(r => `${r.market} ${r.product_line} ${r.price_vs_local_competitors}`).join('; ') + '. US pump list carries a 12% surcharge.', 'price_position_monthly.csv');

  // Tariffs
  add('T1', 'US tariff on EU-made pumps: 1.7% until Apr 2025, 11.7% May-Aug 2025, 15% since 1 Sep 2025. Vireon added a US pump surcharge: 8% (Jun 2025), 12% (Oct 2025).', 'tariff_schedule.csv; events_log.csv');
  add('T2', 'US tariff on EU separators: 2% until Jul 2026, 5% Aug-Oct 2026, 15% from 1 Nov 2026 (announced 21 Oct 2026).', 'tariff_schedule.csv');
  add('T3', 'Southeast Asia tariffs on EU-made pumps and separators: Singapore 0%, Vietnam 0%, Malaysia 0%, Philippines 3%, Thailand 5%, Indonesia 5%.', 'tariff_schedule.csv');
  const prob = last(d.us_tariffs_end_probability_daily);
  add('T4', `Prediction market: ${prob.probability_pct}% that US tariffs on EU goods end within 12 months (${prob.date}). Market opened about 50% in May 2025. Proposal revisits above 70%.`, 'us_tariffs_end_probability_daily.csv');
  const duty = last(d.us_duty_rate_eu_dosing_pumps_monthly);
  add('T5', `Effective US duty rate on EU dosing pumps: ${duty.effective_duty_rate_pct}% (${duty.month}). Proposal revisits below 5%.`, 'us_duty_rate_eu_dosing_pumps_monthly.csv');

  // Price / pipeline
  const lp = d.us_lost_deals_price_share_monthly;
  const oct = lp.find(r => r.month === '2026-10'), nov = lp.find(r => r.month === '2026-11');
  add('P1', `Share of lost US deals lost on price: Oct 2026 ${oct.price_share_pct}%, trailing 12m to Oct ${oct.trailing_12m_price_share_pct}%, Nov month-to-date ${nov.price_share_pct}%. Proposal revisits below 20%.`, 'us_lost_deals_price_share_monthly.csv');
  const comp = {}, reason = {};
  for (const r of d.us_pipeline_deals) if (r.outcome === 'lost') {
    if (r.competitor) comp[r.competitor] = (comp[r.competitor] || 0) + 1;
    reason[r.loss_reason] = (reason[r.loss_reason] || 0) + 1;
  }
  add('P2', 'US lost deals Dec 2024-Nov 2026 by winner: ' + Object.entries(comp).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} ${v}`).join(', ') + '.', 'us_pipeline_deals.csv');
  add('P3', 'US loss reasons Dec 2024-Nov 2026: ' + Object.entries(reason).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} ${v}`).join(', ') + '.', 'us_pipeline_deals.csv');
  add('P4', 'Tallgrass Pump Works opened a second US plant with 8-week lead times (14 May 2026). Local US pump makers raised list prices about 1.5% (Jul 2025) and 2% (Mar 2026).', 'events_log.csv');
  add('P5', 'A regional pump maker opened a service centre in Ho Chi Minh City (Feb 2026).', 'events_log.csv');

  // Harbor Ridge
  const hr = d.harbor_ridge_monthly;
  const hrO = hr.find(r => r.month === '2026-10'), hrN = last(hr);
  add('H1', `Harbor Ridge US equipment volume at constant prices, year on year: Oct 2026 ${hrO.volume_growth_yoy_pct}%, Nov 2026 flash ${hrN.volume_growth_yoy_pct}%. The 3% growth rebate is mostly zero since the tariffs.`, 'harbor_ridge_monthly.csv');

  // Open orders
  const oo = d.us_separator_orders_open;
  const ooTot = oo.reduce((s, r) => s + num(r.order_value_eur_list), 0);
  const prot = oo.filter(r => r.price_protection_requested === 'yes');
  const protTot = prot.reduce((s, r) => s + num(r.order_value_eur_list), 0);
  const hrs = oo.reduce((s, r) => s + num(r.assembly_hours_planned), 0);
  add('O1', `${oo.length} open US separator orders, list value ${eurM(ooTot)}, all assembled in Brno, shipping by ${last(oo).planned_ship_date}. Margin 31% at 5% duty, 18% at 15% if list prices hold.`, 'us_separator_orders_open.csv');
  add('O2', `${prot.length} of ${oo.length} open-order customers ask for price protection (${eurM(protTot)}): ${prot.map(r => r.customer_name).join('; ')}.`, 'us_separator_orders_open.csv');
  add('O3', `The open orders need ${hrs} planned Brno assembly hours in total.`, 'us_separator_orders_open.csv');
  add('O4', 'Margin math: duty is charged on list value and commission is 23% of list, so each 10-point tariff rise costs about 13 points of US separator margin.', 'README.md');

  // Brno
  const bw = d.brno_assembly_hours_weekly;
  const b = w => bw.find(r => r.week_start === w);
  add('B1', `Brno assembly hours for US orders per week: 480 (14 Sep), ${b('2026-10-19').assembly_hours_us_orders} (19 Oct), ${b('2026-11-09').assembly_hours_us_orders} (9 Nov), ${b('2026-11-16').assembly_hours_us_orders} (16 Nov), plan ${b('2026-11-23').assembly_hours_us_orders} (23 Nov). Tripwire: below 400.`, 'brno_assembly_hours_weekly.csv');
  add('B2', `Brno separator fitters: ${b('2026-10-19').separator_fitters_total} (Oct) to ${b('2026-11-23').separator_fitters_total} (23 Nov); two fitters left on 6 and 20 Nov. Fitters on US orders: ${b('2026-11-23').fitters_on_us_orders}.`, 'brno_assembly_hours_weekly.csv; events_log.csv');
  add('B3', 'The decision dashboard still shows the Brno instrument at 410 hours (19 Oct, "holding"); the weekly data has been below 400 since 9 Nov.', 'instrument_readings.csv; brno_assembly_hours_weekly.csv');

  // Renewals
  const rq = d.us_service_renewals_quarterly;
  const q4 = last(rq);
  add('R1', 'US lifecycle service renewals at list price: Q2 2026 94% (17 of 18), Q3 2026 84% (16 of 19). Three customers asked for a discount and lapsed: Kettlewick Wastewater Commission; Garnetholt Beverage Company; Fenmoor Municipal Water District.', 'us_service_renewals_quarterly.csv; events_log.csv');
  add('R2', `Q4 2026 in progress: ${q4.renewed_at_list_price} of ${q4.contracts_due} renewed, ${q4.lapsed} lapsed after a discount request, ${q4.open_or_not_yet_due} still open; annual value due ${eurM(num(q4.annual_value_due_eur))}.`, 'us_service_renewals_quarterly.csv');

  // Headcount
  const hc = d.headcount_monthly.filter(r => r.month === '2026-11');
  const site = s => hc.find(r => r.site === s);
  add('X2', `Headcount Nov 2026: Singapore team ${site('Singapore').headcount_end_of_month}; US field service ${site('US field service (remote)').headcount_end_of_month} (US hiring freeze since Oct 2025); Brno ${site('Brno').headcount_end_of_month}.`, 'headcount_monthly.csv');

  // Incentives (verbatim terms, compacted)
  d.incentive_plan_2027.forEach((r, i) => add(`I${i + 1}`, `2027 incentive - ${r.component} (${r.who}): ${r.terms}.`, 'incentive_plan_2027.csv'));

  // Decisions
  d.decisions.forEach((r, i) => add(`D${i + 1}`, `Decision "${r.title}" (${r.status}, ${r.decided_on}, owner ${r.owner}). Tripwire: ${r.tripwire} Status: ${r.tripwire_status_2026_11_23}.`, 'decisions.csv'));
  add('S1', 'Spearhead proposal: EUR 6M 2027 budget to Southeast Asia: sales team expansion Singapore/Jakarta/Ho Chi Minh City 2.5; distributor partnerships and service network 1.5; marketing and trade fairs 1.2; application engineering for water utilities 0.8.', 'spearhead_budget.csv');
  add('S2', 'Spearhead proposal assumes: SEA demand grows >=8%/yr; US tariffs stay high; one focused market grows faster than splitting EUR 6M across two.', 'assumptions.csv');
  add('L1', 'Leadership: Elina Kallio (CEO), Mikko Saar (CFO), Jonas Lehto (CCO), Aino Niemi (COO), Oskari Laine (EVP Lifecycle Services), sales director (author of the spearhead proposal).', 'people.csv');
  add('L2', 'Open since 26 Oct 2026: answer the 15% separator tariff by holding list prices, adding a surcharge, or bringing US final assembly forward.', 'meetings.csv; decisions.csv');

  return F;
}

// Facts as compact lines: "ID|text". This is what goes into every prompt (stable prefix → cacheable).
export function factPackText(facts) {
  return facts.map(f => `${f.id}|${f.text}`).join('\n');
}
