// Vireon source data: actors, numbers, rule findings and leadership derived from the case CSVs.
// Feeds lib/vireon.js, which turns it into the generic case shape.
import { loadData } from './data.js';

const d = loadData();
const last = a => a[a.length - 1];
const n = Number;

// ---------- State variables ----------
// maxStep caps how far one actor can move a variable in one round (stops runaway agents).
export const VARS = {
  us_sep_tariff_pct:   { label: 'US tariff on EU separators', unit: '%', min: 0, max: 40, maxStep: 13, src: 'T2' },
  us_pump_tariff_pct:  { label: 'US tariff on EU pumps', unit: '%', min: 0, max: 40, maxStep: 13, src: 'T1' },
  us_sep_surcharge_pct:{ label: 'US separator surcharge', unit: '%', min: 0, max: 20, maxStep: 15, src: 'L2', companyOnly: true },
  prot_orders_lost_eur_m: { label: 'Price-protection orders lost', unit: 'EUR M', min: 0, max: 2.25, maxStep: 2.25, src: 'O2' },
  brno_hours_us:       { label: 'Brno hours/week on US orders', unit: 'h', min: 200, max: 600, maxStep: 60, src: 'B1' },
  us_renewal_pct:      { label: 'US service renewals at list', unit: '%', min: 40, max: 100, maxStep: 10, src: 'R1' },
  us_lost_on_price_pct:{ label: 'US lost deals lost on price', unit: '%', min: 0, max: 100, maxStep: 12, src: 'P1' },
  tariff_end_prob_pct: { label: 'Odds US tariffs end in 12m', unit: '%', min: 0, max: 100, maxStep: 25, src: 'T4' },
  sea_sales_index:     { label: 'SEA bookings index (100 = Nov 2026)', unit: 'idx', min: 40, max: 200, maxStep: 15, src: 'M1' },
  us_sales_index:      { label: 'US bookings index (100 = Nov 2026)', unit: 'idx', min: 40, max: 200, maxStep: 15, src: 'M2' },
};


// ---------- Actors (Engagement) ----------
// Each actor gets only the facts that shape it. Fewer tokens, sharper behaviour.
export const ACTORS = [
  { id: 'harbor_ridge', name: 'Harbor Ridge', side: 'outside', role: 'US distributor', goal: 'Protect its 23% commission and growth rebate; keep US customers happy.', levers: 'push or deprioritise Vireon lines, relay customer pressure, ask for better terms', facts: ['C3', 'H1', 'O2', 'I7'] },
  { id: 'tallgrass', name: 'Tallgrass Pump Works', side: 'outside', role: 'US rival', goal: 'Win share from imported equipment.', levers: 'price, 8-week lead times, target Vireon accounts', facts: ['P2', 'P4', 'M5'] },
  { id: 'us_rivals', name: 'Keelson Metering and Bramwell Fluid Controls', side: 'outside', role: 'US rivals', goal: 'Win US dosing and process deals.', levers: 'price, incumbent relationships', facts: ['P2', 'P3', 'M5'] },
  { id: 'prot_customers', name: 'Price-protection customers', side: 'outside', role: '4 open US separator orders', goal: 'Not pay the tariff.', levers: 'accept, delay, cancel, push other buyers to ask too', facts: ['O1', 'O2'] },
  { id: 'us_service_customers', name: 'US service customers', side: 'outside', role: 'Lifecycle service contracts', goal: 'Lower service cost.', levers: 'renew, ask for discount, lapse', facts: ['R1', 'R2'] },
  { id: 'us_trade', name: 'US trade policy', side: 'outside', role: 'Regulator', goal: 'Trade leverage over the EU.', levers: 'raise, hold, or trade away tariffs', facts: ['T1', 'T2', 'T4', 'T5'] },
  { id: 'sea_rival', name: 'Regional pump maker (SEA)', side: 'outside', role: 'Southeast Asia rival', goal: 'Defend home market.', levers: 'price, local service, distributor lock-in', facts: ['P5', 'M1', 'M5'] },
  { id: 'sea_customers', name: 'SEA utilities and food processors', side: 'outside', role: 'Southeast Asia buyers', goal: 'Reliable supply and local service at par price.', levers: 'buy, delay, demand local service', facts: ['M1', 'T3', 'M5'] },
  { id: 'sales_director', name: 'Sales director', side: 'inside', role: 'Author of the spearhead proposal', goal: 'Hit own 2027 bonus.', levers: 'where to spend time, which deals to chase, hiring pace', facts: ['I1', 'I2', 'S1', 'D4'] },
  { id: 'regional_sales', name: 'Regional sales teams', side: 'inside', role: 'Sellers on commission', goal: 'Maximise commission.', levers: 'which bookings to chase, discounting', facts: ['I3', 'I4'] },
  { id: 'sea_team', name: 'Singapore, Jakarta and Ho Chi Minh City teams', side: 'inside', role: 'SEA sales and service', goal: 'Grow SEA; get paid fairly.', levers: 'effort, hiring, quitting', facts: ['I4', 'I5', 'X2', 'S1'] },
  { id: 'brno', name: 'Brno plant', side: 'inside', role: 'Assembles US separators', goal: 'Ship the 11 orders on time.', levers: 'overtime, training, borrowing fitters', facts: ['B1', 'B2', 'B3', 'O3'] },
  { id: 'finance', name: 'Mikko Saar, CFO', side: 'inside', role: 'Owns the tariff assumption', goal: 'Protect margin and cash.', levers: 'approvals, budget release pace', facts: ['O1', 'O4', 'D2', 'C4'] },
  { id: 'services', name: 'Oskari Laine, Lifecycle Services', side: 'inside', role: 'Owns US renewals', goal: 'Keep service revenue.', levers: 'renewal pricing, field coverage', facts: ['R1', 'R2', 'D1', 'X2'] },
];


// ---------- Instruments: signals to watch ----------
export function instrumentStatus() {
  const bw = last(d.brno_assembly_hours_weekly);
  const lp = d.us_lost_deals_price_share_monthly.find(r => r.month === '2026-10');
  const rows = [
    { id: 'tariff-rate', q: 'US tariff on EU process equipment', value: 15, unit: '%', rule: 'revisit at 10% or more', fired: true },
    { id: 'brno-assembly-hours', q: 'Brno hours/week on US orders', value: n(bw.assembly_hours_us_orders), unit: 'h', rule: 'revisit below 400', fired: n(bw.assembly_hours_us_orders) < 400, note: 'Dashboard still shows 410 (19 Oct).' },
    { id: 'renewals', q: 'US service renewals at list', value: 84, unit: '%', rule: 'revisit below 90%', fired: true },
    { id: 'us-duty-rate', q: 'Effective US duty on EU dosing pumps', value: n(last(d.us_duty_rate_eu_dosing_pumps_monthly).effective_duty_rate_pct), unit: '%', rule: 'revisit below 5%', fired: false },
    { id: 'tariffs-end-probability', q: 'Odds US tariffs end within 12 months', value: n(last(d.us_tariffs_end_probability_daily).probability_pct), unit: '%', rule: 'revisit above 70%', fired: false },
    { id: 'lost-on-price', q: 'US lost deals lost on price (Oct)', value: n(lp.price_share_pct), unit: '%', rule: 'revisit below 20%', fired: false },
  ];
  return rows;
}

// ---------- Discover: deterministic scanners ----------
// These need no LLM. They find tripwires, stale readings and incentive conflicts straight from the files.
export function scanFindings() {
  const f = [];
  const inst = instrumentStatus();
  const brno = inst.find(i => i.id === 'brno-assembly-hours');
  if (brno.fired) f.push({ id: 'stale-brno', kind: 'blindspot', severity: 'high', title: 'The Brno tripwire has fired, but the dashboard says it is holding', chain: ['Two fitters left on 6 and 20 Nov', `US hours fell to ${brno.value}/week`, 'Dashboard still shows 410 from 19 Oct', 'The 11 US orders depend on 400+/week'], evidence: ['B1', 'B2', 'B3', 'O3'] });
  f.push({ id: 'incentives-vs-spearhead', kind: 'conflict', severity: 'high', title: 'The 2027 incentive plan pays people to ignore Southeast Asia', chain: ['Sales director bonus: 60% US bookings, plus a US-office bonus', 'Sellers get 1.5x only on North America', 'New SEA hires earn no commission for six months', 'Executive share awards ignore SEA revenue', 'The spearhead puts EUR 6M into SEA'], evidence: ['I1', 'I2', 'I3', 'I5', 'I6', 'S1'] });
  f.push({ id: 'rebate-budget', kind: 'conflict', severity: 'medium', title: 'Harbor Ridge\'s rebate is paid from the international growth budget', chain: ['3% rebate on US volume growth', 'Paid from the international growth budget', 'If US volume recovers (e.g. a tariff deal), the rebate competes with the spearhead for the same money'], evidence: ['C3', 'I7', 'H1'], todo: 'Whether the EUR 6M spearhead budget and the international growth budget are the same pot [TO CHECK]' });
  f.push({ id: 'tariff-fired', kind: 'tripwire', severity: 'high', title: 'Hold-prices tripwire fired; the response is still open', chain: ['Separator tariff 15% from 1 Nov', 'Margin on 11 orders falls from 31% to 18%', '4 customers want price protection', 'No decision since 26 Oct'], evidence: ['T2', 'O1', 'O2', 'L2', 'D2'] });
  f.push({ id: 'renewals-fired', kind: 'tripwire', severity: 'medium', title: 'Renewal tripwire fired and Q4 is half open', chain: ['Q3 renewals 84% vs 90% tripwire', 'Three lapsed after discount requests', 'Q4: 10 of 20 contracts still open', 'US field service is frozen at 27 people'], evidence: ['R1', 'R2', 'X2', 'D1'] });
  f.push({ id: 'us-share-slide', kind: 'blindspot', severity: 'medium', title: 'Not choosing the US is not neutral: US share is already sliding', chain: ['US dosing share 2.0% to 1.7%', 'Tallgrass added a plant and 8-week lead times', 'US volume down year on year', 'A spearhead elsewhere leaves this trend unanswered'], evidence: ['M4', 'P4', 'H1', 'M2'] });
  return f;
}

// Leadership band. `flags` link each person to the findings that land on their desk.
const FLAGS = { presenter: ['incentives-vs-spearhead'], elina: ['incentives-vs-spearhead'], mikko: ['tariff-fired'], jonas: ['tariff-fired'], aino: ['stale-brno'], oskari: ['renewals-fired'] };
export const LEADERSHIP = d.people.map(p => ({ id: p.person_id, name: p.name === 'Demo presenter' ? 'Sales director' : p.name, role: p.role.split(' (')[0], owns: p.owns_in_demo, flags: FLAGS[p.person_id] || [] }));
