// The Atenos example company, built from the 31 CSVs into the generic case shape.
// Read-only in the app; duplicate it to edit.
import { buildFacts, loadData } from './data.js';
import { ACTORS, VARS, scanFindings, LEADERSHIP } from './vireon-source.js';

const last = a => a[a.length - 1];

export function buildVireonCase() {
  const d = loadData();
  const bw = last(d.brno_assembly_hours_weekly);
  const lpOct = d.us_lost_deals_price_share_monthly.find(r => r.month === '2026-10');
  const prob = +last(d.us_tariffs_end_probability_daily).probability_pct;
  const duty = +last(d.us_duty_rate_eu_dosing_pumps_monthly).effective_duty_rate_pct;

  const CODES = { us_sep_tariff_pct: 'st', us_pump_tariff_pct: 'pt', us_sep_surcharge_pct: 'sc', prot_orders_lost_eur_m: 'po', brno_hours_us: 'bh', us_renewal_pct: 'rn', us_lost_on_price_pct: 'lp', tariff_end_prob_pct: 'te', sea_sales_index: 'sea', us_sales_index: 'us' };
  const START = { us_sep_tariff_pct: 15, us_pump_tariff_pct: duty, us_sep_surcharge_pct: 0, prot_orders_lost_eur_m: 0, brno_hours_us: +bw.assembly_hours_us_orders, us_renewal_pct: 84, us_lost_on_price_pct: +lpOct.trailing_12m_price_share_pct, tariff_end_prob_pct: prob, sea_sales_index: 100, us_sales_index: 100 };
  const vars = Object.fromEntries(Object.entries(VARS).map(([k, v]) => [k, { label: v.label, unit: v.unit, min: v.min, max: v.max, maxStep: v.maxStep, start: START[k], leaderOnly: !!v.companyOnly, code: CODES[k], facts: [v.src] }]));

  const L = (key, label, type, value, unit = '', options = [], maps = 'none', op = 'set') => ({ key, label, type, value, unit, options, maps, op });
  const all = ACTORS.map(a => a.id);

  return {
    id: 'vireon', builtin: true,
    name: 'Vireon',
    description: 'Fictional industrial pumping and dosing equipment and separator maker (Atenos hackathon case). About EUR 520M revenue, 11 countries. All data is mock data from the case files.',
    date: '2026-11-23',
    defaultMove: 'Invest next year\'s 6 million euro spearhead market budget in Southeast Asia, building on the Singapore team, and do not make the US the spearhead market this year.',
    facts: buildFacts(),
    actors: ACTORS.map(a => ({ ...a })),
    vars,
    derived: 'vireon_margin',
    signals: [
      { id: 'tariff-rate', q: 'US tariff on EU process equipment', value: 15, unit: '%', op: '>=', th: 10, facts: ['T2', 'D2', 'O1', 'O4'] },
      { id: 'brno-assembly-hours', q: 'Brno hours/week on US orders', value: +bw.assembly_hours_us_orders, unit: 'h', op: '<', th: 400, note: 'Dashboard still shows 410 (19 Oct).', facts: ['B1', 'B2', 'B3', 'O3', 'D3'] },
      { id: 'renewals', q: 'US service renewals at list', value: 84, unit: '%', op: '<', th: 90, facts: ['R1', 'R2', 'D1'] },
      { id: 'us-duty-rate', q: 'Effective US duty on EU dosing pumps', value: duty, unit: '%', op: '<', th: 5, facts: ['T5', 'T1', 'D4'] },
      { id: 'tariffs-end-probability', q: 'Odds US tariffs end within 12 months', value: prob, unit: '%', op: '>', th: 70, facts: ['T4', 'D4'] },
      { id: 'lost-on-price', q: 'US lost deals lost on price (Oct)', value: +lpOct.price_share_pct, unit: '%', op: '<', th: 20, facts: ['P1', 'P3', 'M5'] },
    ],
    surprises: [
      { id: 'tariff_deal', text: 'US and EU announce a tariff deal: US tariffs on EU pumps and separators return to pre-2025 levels.', pVar: 'tariff_end_prob_pct', pScale: 1 / 400, effects: [{ var: 'us_sep_tariff_pct', set: 2 }, { var: 'us_pump_tariff_pct', set: 1.7 }, { var: 'tariff_end_prob_pct', set: 100 }], basis: 'T4' },
      { id: 'fitter_leaves', text: 'Another Brno fitter resigns. Each fitter is about 17 hours a week on US orders.', when: { var: 'brno_hours_us', op: '<', th: 400 }, p: 0.35, effects: [{ var: 'brno_hours_us', delta: -17 }], basis: 'B1, B2' },
      { id: 'contagion', text: 'Word of a cancelled order spreads among US water utilities; more service customers ask for discounts.', when: { var: 'prot_orders_lost_eur_m', op: '>', th: 0 }, p: 0.5, effects: [{ var: 'us_renewal_pct', delta: -4 }], basis: 'R1, O2' },
      { id: 'sea_price_cut', text: 'The regional pump maker cuts prices in Vietnam to defend its new Ho Chi Minh City service centre.', p: 0.25, effects: [{ var: 'sea_sales_index', delta: -5 }], basis: 'P5' },
    ],
    findings: scanFindings(),
    leaders: LEADERSHIP.map(l => ({ name: l.name, role: l.role, owns: l.owns || '', flags: l.flags })),
    presets: [
      { id: 'sea_as_proposed', label: 'Southeast Asia spearhead, as proposed', summary: 'EUR 6M to Southeast Asia. 2027 incentive plan unchanged. US list prices held through the 15% separator tariff.', actors: all, newActors: [], levers: [
        L('sales_teams', 'Sales teams Singapore, Jakarta, HCMC', 'num', '2.5', 'EUR M'),
        L('distributors_service', 'Distributor partnerships and service network', 'num', '1.5', 'EUR M'),
        L('marketing_fairs', 'Marketing and regional trade fairs', 'num', '1.2', 'EUR M'),
        L('application_engineering', 'Application engineering for water utilities', 'num', '0.8', 'EUR M'),
        L('new_hire_commission', 'Commission for new SEA hires, first 6 months', 'choice', 'None (2027 plan)', '', ['None (2027 plan)', 'Standard commission']),
        L('us_separator_price', 'US separator surcharge', 'num', '0', '%', [], 'us_sep_surcharge_pct'),
      ] },
      { id: 'us_spearhead', label: 'US spearhead', summary: 'EUR 6M to the US through Harbor Ridge. Incentives unchanged (they already point at the US). US list prices held.', actors: all, newActors: [], levers: [
        L('us_budget', 'US spearhead budget', 'num', '6', 'EUR M'),
        L('us_separator_price', 'US separator surcharge', 'num', '0', '%', [], 'us_sep_surcharge_pct'),
        L('rebate_source', 'Harbor Ridge rebate paid from', 'choice', 'International growth budget', '', ['International growth budget', 'US channel budget [TO CHECK]']),
        L('us_final_assembly', 'US final assembly', 'choice', 'No', '', ['No', 'Study it', 'Start in 2027']),
      ] },
      { id: 'sea_realigned', label: 'Southeast Asia spearhead, strengthened', summary: 'EUR 6M to Southeast Asia. 2027 incentives rewritten to count SEA bookings. 10% surcharge on new US separator orders, price protection honoured for the 4 open orders. Brno gap covered first.', actors: all, newActors: [], levers: [
        L('us_separator_surcharge', 'US separator surcharge', 'num', '10', '%', [], 'us_sep_surcharge_pct'),
        L('price_protection', 'Price protection on the 4 open orders', 'choice', 'Honour', '', ['Honour', 'Refuse']),
        L('sea_in_bonus', 'SEA bookings count in 2027 bonuses', 'choice', 'Yes', '', ['Yes', 'No']),
        L('brno_cover', 'Tampere fitters lent to Brno', 'num', '2', 'fitters'),
      ] },
    ],
  };
}
