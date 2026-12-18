/**
 * Koya Talent — Week 2 AI Operations Reporting Engine
 * Shared normalization, data-quality auditing, and KPI calculation logic.
 * Reference date: 2026-06-30 (all standard reporting periods anchor here).
 */

export const REFERENCE_DATE = '2026-06-30';

export const STANDARD_PERIODS = {
  last_30_days: {
    key: 'last_30_days',
    label: 'Last 30 Days (31 May – 30 Jun 2026)',
    start: '2026-05-31',
    end: '2026-06-30',
  },
  last_90_days: {
    key: 'last_90_days',
    label: 'Last 90 Days (1 Apr – 30 Jun 2026)',
    start: '2026-04-01',
    end: '2026-06-30',
  },
  ytd: {
    key: 'ytd',
    label: 'Year to Date (1 Jan – 30 Jun 2026)',
    start: '2026-01-01',
    end: '2026-06-30',
  },
};

/**
 * Strictly parses YYYY-MM-DD (or ISO timestamp prefix) and rejects invalid
 * calendar dates like 2026-02-30 that JS `new Date()` would silently roll over.
 */
export function parseStrictDate(raw) {
  if (raw === null || raw === undefined) return { valid: false, iso: null, reason: 'blank' };
  const trimmed = String(raw).trim();
  if (!trimmed) return { valid: false, iso: null, reason: 'blank' };

  const isoMatch = /^(\d{4})-(\d{2})-(\d{2})(?:[T\s].*)?$/.exec(trimmed);
  let y, m, d;
  if (isoMatch) {
    y = Number(isoMatch[1]);
    m = Number(isoMatch[2]);
    d = Number(isoMatch[3]);
  } else {
    const slashMatch = /^(\d{4})\/(\d{2})\/(\d{2})$/.exec(trimmed);
    if (!slashMatch) {
      return { valid: false, iso: null, reason: `unrecognized format "${trimmed}"` };
    }
    y = Number(slashMatch[1]);
    m = Number(slashMatch[2]);
    d = Number(slashMatch[3]);
  }

  if (m < 1 || m > 12 || d < 1 || d > 31) {
    return { valid: false, iso: null, reason: `invalid calendar date "${trimmed}"` };
  }

  const dt = new Date(Date.UTC(y, m - 1, d));
  if (
    dt.getUTCFullYear() !== y ||
    dt.getUTCMonth() !== m - 1 ||
    dt.getUTCDate() !== d
  ) {
    return { valid: false, iso: null, reason: `non-existent calendar date "${trimmed}"` };
  }

  const pad = (n) => String(n).padStart(2, '0');
  return { valid: true, iso: `${y}-${pad(m)}-${pad(d)}`, reason: null };
}

export function diffDays(startIso, endIso) {
  const [sy, sm, sd] = startIso.split('-').map(Number);
  const [ey, em, ed] = endIso.split('-').map(Number);
  const ms = Date.UTC(ey, em - 1, ed) - Date.UTC(sy, sm - 1, sd);
  return Math.round(ms / 86400000);
}

export function toNumberOrNull(val) {
  if (val === null || val === undefined) return null;
  if (typeof val === 'number') return Number.isFinite(val) ? val : null;
  const s = String(val).replace(/[$,€£,\s]/g, '').trim();
  if (!s) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

export function cleanText(val) {
  if (val === null || val === undefined) return null;
  const s = String(val).trim();
  return s ? s : null;
}

export function round2(val) {
  if (val === null || val === undefined || !Number.isFinite(val)) return null;
  return Math.round(val * 100) / 100;
}

export function resolvePeriod({ period_key, start_date, end_date } = {}) {
  const key = (period_key || 'ytd').toLowerCase();
  if (key !== 'custom' && STANDARD_PERIODS[key]) {
    return {
      ok: true,
      period_key: key,
      period_label: STANDARD_PERIODS[key].label,
      period_start: STANDARD_PERIODS[key].start,
      period_end: STANDARD_PERIODS[key].end,
      reference_date: REFERENCE_DATE,
    };
  }

  const s = parseStrictDate(start_date);
  const e = parseStrictDate(end_date);
  if (!s.valid || !e.valid || s.iso > e.iso) {
    return {
      ok: false,
      error: `Invalid custom period (${start_date} to ${end_date}); defaulted to YTD.`,
      period_key: 'ytd',
      period_label: STANDARD_PERIODS.ytd.label,
      period_start: STANDARD_PERIODS.ytd.start,
      period_end: STANDARD_PERIODS.ytd.end,
      reference_date: REFERENCE_DATE,
    };
  }

  return {
    ok: true,
    period_key: 'custom',
    period_label: `Custom (${s.iso} – ${e.iso})`,
    period_start: s.iso,
    period_end: e.iso,
    reference_date: REFERENCE_DATE,
  };
}

function daysInMonth(year, month1Based) {
  return new Date(Date.UTC(year, month1Based, 0)).getUTCDate();
}

function getMonthOverlapFraction(ym, periodStart, periodEnd) {
  const [y, m] = ym.split('-').map(Number);
  const dim = daysInMonth(y, m);
  const monthStart = `${ym}-01`;
  const monthEnd = `${ym}-${String(dim).padStart(2, '0')}`;
  const overlapStart = periodStart > monthStart ? periodStart : monthStart;
  const overlapEnd = periodEnd < monthEnd ? periodEnd : monthEnd;
  if (overlapStart > overlapEnd) return 0;
  const overlapDays = diffDays(overlapStart, overlapEnd) + 1;
  return overlapDays / dim;
}

/**
 * Normalizes and calculates Sales KPIs from raw Google Sheet rows or cleaned rows.
 */
export function processSales(rawRows, periodStart, periodEnd) {
  const warnings = [];
  const cleaned = [];
  const monthlySpendMap = new Map();

  for (let i = 0; i < rawRows.length; i++) {
    const r = rawRows[i] || {};
    const leadId = cleanText(r.lead_id) || `ROW-${i + 1}`;
    const rawDate = cleanText(r.date ?? r.raw_date ?? r.record_date) || '';
    const parsedDate = parseStrictDate(r.record_date ?? r.date);
    const status = cleanText(r.status);
    const dealAmount = toNumberOrNull(r.deal_amount);
    const marketingSpend = toNumberOrNull(r.marketing_spend);
    const leadSource = cleanText(r.lead_source);

    const flags = [];
    if (!parsedDate.valid) flags.push(`invalid_date:${parsedDate.reason}`);
    if (!status) flags.push('missing_status');
    if (dealAmount === null) flags.push('missing_deal_amount');
    if (marketingSpend === null) flags.push('missing_marketing_spend');
    if (!leadSource) flags.push('missing_lead_source');

    if (parsedDate.valid && marketingSpend !== null) {
      const ym = parsedDate.iso.slice(0, 7);
      if (!monthlySpendMap.has(ym)) {
        monthlySpendMap.set(ym, marketingSpend);
      } else if (monthlySpendMap.get(ym) !== marketingSpend) {
        flags.push('inconsistent_monthly_spend');
      }
    }

    if (!parsedDate.valid) {
      warnings.push(
        `Sales record ${leadId} skipped from period metrics due to invalid/blank date (${rawDate || 'blank'}).`
      );
    }

    cleaned.push({
      lead_id: leadId,
      record_date: parsedDate.iso,
      raw_date: rawDate,
      status,
      deal_amount: dealAmount,
      marketing_spend: marketingSpend,
      lead_source: leadSource,
      is_valid_date: parsedDate.valid,
      data_quality_flags: flags,
    });
  }

  const inPeriod = cleaned.filter(
    (r) => r.is_valid_date && r.record_date >= periodStart && r.record_date <= periodEnd
  );

  let closedWonCount = 0;
  let closedLostCount = 0;
  let pipelineValue = 0;
  let revenueWon = 0;
  const revenueBySourceMap = new Map();
  let missingAmountInPeriod = 0;
  let missingStatusInPeriod = 0;
  let missingSourceInPeriod = 0;

  for (const r of inPeriod) {
    if (!r.status) {
      missingStatusInPeriod++;
      warnings.push(`Sales record ${r.lead_id} (${r.record_date}) has blank status; excluded from win-rate/pipeline buckets.`);
    }
    if (!r.lead_source) {
      missingSourceInPeriod++;
      warnings.push(`Sales record ${r.lead_id} (${r.record_date}) has blank lead_source; grouped as "Unspecified".`);
    }

    const srcKey = r.lead_source || 'Unspecified';

    if (r.status === 'Closed Won') {
      closedWonCount++;
      if (r.deal_amount === null) {
        missingAmountInPeriod++;
        warnings.push(`Closed Won deal ${r.lead_id} (${r.record_date}) is missing deal_amount; revenue won may be understated.`);
      } else {
        revenueWon += r.deal_amount;
        revenueBySourceMap.set(srcKey, (revenueBySourceMap.get(srcKey) || 0) + r.deal_amount);
      }
    } else if (r.status === 'Closed Lost') {
      closedLostCount++;
    } else if (r.status === 'Qualified' || r.status === 'Proposal Sent') {
      if (r.deal_amount === null) {
        missingAmountInPeriod++;
        warnings.push(`Open deal ${r.lead_id} (${r.status}) is missing deal_amount; pipeline value may be understated.`);
      } else {
        pipelineValue += r.deal_amount;
      }
    }
  }

  // Period-adjusted deduplicated monthly marketing spend
  let periodAdjustedSpend = 0;
  let unadjustedDistinctMonthsSpend = 0;
  const monthsWithLeads = new Set(inPeriod.map((r) => r.record_date.slice(0, 7)));
  for (const [ym, monthlyVal] of monthlySpendMap.entries()) {
    const frac = getMonthOverlapFraction(ym, periodStart, periodEnd);
    if (frac > 0) {
      periodAdjustedSpend += monthlyVal * frac;
    }
    if (monthsWithLeads.has(ym)) {
      unadjustedDistinctMonthsSpend += monthlyVal;
    }
  }

  periodAdjustedSpend = round2(periodAdjustedSpend) ?? 0;
  const totalLeads = inPeriod.length;
  const closedTotal = closedWonCount + closedLostCount;
  const winRate = closedTotal > 0 ? round2((closedWonCount / closedTotal) * 100) : null;
  const costPerLead = totalLeads > 0 ? round2(periodAdjustedSpend / totalLeads) : null;

  if (totalLeads === 0) {
    warnings.push(`Sales has 0 valid records in the selected period (${periodStart} to ${periodEnd}).`);
  }
  if (closedTotal === 0 && totalLeads > 0) {
    warnings.push('No Closed Won or Closed Lost deals in selected period; win rate cannot be computed.');
  }

  const revenueByLeadSource = Array.from(revenueBySourceMap.entries())
    .map(([lead_source, revenue]) => ({ lead_source, revenue: round2(revenue) }))
    .sort((a, b) => b.revenue - a.revenue);

  return {
    cleaned,
    in_period_count: totalLeads,
    metrics: {
      total_leads: totalLeads,
      closed_won_deals: closedWonCount,
      closed_lost_deals: closedLostCount,
      pipeline_value: round2(pipelineValue) ?? 0,
      revenue_won: round2(revenueWon) ?? 0,
      win_rate_pct: winRate,
      marketing_spend: periodAdjustedSpend,
      marketing_spend_distinct_months: round2(unadjustedDistinctMonthsSpend) ?? 0,
      cost_per_lead: costPerLead,
      revenue_by_lead_source: revenueByLeadSource,
      issues_in_period: {
        missing_amount: missingAmountInPeriod,
        missing_status: missingStatusInPeriod,
        missing_source: missingSourceInPeriod,
        skipped_invalid_date_total: cleaned.filter((r) => !r.is_valid_date).length,
      },
    },
    warnings,
  };
}

/**
 * Normalizes and calculates Project Delivery KPIs from Airtable rows or cleaned rows.
 */
export function processDelivery(rawRows, periodStart, periodEnd) {
  const warnings = [];
  const cleaned = [];

  for (let i = 0; i < rawRows.length; i++) {
    const raw = rawRows[i]?.fields ? rawRows[i].fields : rawRows[i] || {};
    const projectId = cleanText(raw.project_id) || `PROJ-ROW-${i + 1}`;
    const projectName = cleanText(raw.project_name) || projectId;
    const team = cleanText(raw.team);
    const owner = cleanText(raw.owner);
    const kickoff = parseStrictDate(raw.kickoff_date);
    const due = parseStrictDate(raw.due_date);
    const completed = parseStrictDate(raw.completed_date);
    const status = cleanText(raw.status);
    const budgetedCost = toNumberOrNull(raw.budgeted_cost);
    const actualCost = toNumberOrNull(raw.actual_cost);

    const flags = [];
    if (!kickoff.valid) flags.push(`invalid_kickoff_date:${kickoff.reason}`);
    if (!due.valid) flags.push(`missing_or_invalid_due_date:${due.reason}`);
    if (!status) flags.push('missing_status');
    if (status === 'Completed' && !completed.valid) flags.push('completed_missing_completed_date');
    if (budgetedCost === null) flags.push('missing_budgeted_cost');
    if (actualCost === null) flags.push('missing_actual_cost');
    if (!team) flags.push('missing_team');

    let isOnTime = null;
    let delayDays = null;
    if (completed.valid && due.valid) {
      const diff = diffDays(due.iso, completed.iso);
      isOnTime = diff <= 0;
      delayDays = diff > 0 ? diff : 0;
    }

    const budgetVariance =
      actualCost !== null && budgetedCost !== null ? round2(actualCost - budgetedCost) : null;

    cleaned.push({
      project_id: projectId,
      project_name: projectName,
      team,
      owner,
      kickoff_date: kickoff.iso,
      due_date: due.iso,
      completed_date: completed.iso,
      status,
      budgeted_cost: budgetedCost,
      actual_cost: actualCost,
      is_on_time: isOnTime,
      delay_days: delayDays,
      budget_variance: budgetVariance,
      data_quality_flags: flags,
    });
  }

  let activeCount = 0;
  let blockedCount = 0;
  let completedCount = 0;
  let completedWithDue = 0;
  let completedOnTime = 0;
  const lateDelays = [];
  let completedBudgetVariance = 0;
  let allInPeriodBudgetVariance = 0;
  let overBudgetCompletedCount = 0;
  const teamLoadMap = new Map();
  let inPeriodCount = 0;

  const ensureTeam = (teamName, ownerName) => {
    const key = teamName || 'Unspecified';
    if (!teamLoadMap.has(key)) {
      teamLoadMap.set(key, {
        team: key,
        owner: ownerName || 'Unassigned',
        active_projects: 0,
        blocked_projects: 0,
        completed_projects: 0,
        total_load: 0,
      });
    }
    return teamLoadMap.get(key);
  };

  for (const p of cleaned) {
    // Completed inside selected period
    const completedInPeriod =
      p.completed_date !== null &&
      p.completed_date >= periodStart &&
      p.completed_date <= periodEnd;

    // Active during selected period: started by periodEnd, not completed on/before periodEnd
    const startedByEnd = p.kickoff_date === null || p.kickoff_date <= periodEnd;
    const isActiveStatus = p.status === 'In Progress' || p.status === 'Blocked';
    const completedAfterEnd =
      p.status === 'Completed' && p.completed_date !== null && p.completed_date > periodEnd;
    const activeInPeriod = startedByEnd && (isActiveStatus || completedAfterEnd);

    if (!completedInPeriod && !activeInPeriod) continue;
    inPeriodCount++;

    if (!p.team) {
      warnings.push(`Project ${p.project_id} is missing team; grouped as "Unspecified".`);
    }

    const bucket = ensureTeam(p.team, p.owner);

    if (activeInPeriod) {
      activeCount++;
      bucket.active_projects++;
      bucket.total_load++;
      if (p.status === 'Blocked') {
        blockedCount++;
        bucket.blocked_projects++;
      }
      if (p.budget_variance !== null) {
        allInPeriodBudgetVariance += p.budget_variance;
      } else {
        warnings.push(`Active project ${p.project_id} is missing cost fields; excluded from active budget variance.`);
      }
    }

    if (completedInPeriod) {
      completedCount++;
      bucket.completed_projects++;
      bucket.total_load++;

      if (p.due_date === null) {
        warnings.push(`Completed project ${p.project_id} (${p.project_name}) is missing due_date; kept in Completed count but excluded from on-time completion rate.`);
      } else {
        completedWithDue++;
        if (p.is_on_time) {
          completedOnTime++;
        } else if (p.delay_days > 0) {
          lateDelays.push(p.delay_days);
        }
      }

      if (p.actual_cost === null || p.budgeted_cost === null) {
        warnings.push(`Completed project ${p.project_id} (${p.project_name}) is missing actual_cost or budgeted_cost; kept in Completed count but excluded from budget variance.`);
      } else {
        completedBudgetVariance += p.budget_variance;
        allInPeriodBudgetVariance += p.budget_variance;
        if (p.actual_cost > p.budgeted_cost) {
          overBudgetCompletedCount++;
        }
      }
    }
  }

  if (inPeriodCount === 0) {
    warnings.push(`Project Delivery has 0 records active or completed in the selected period (${periodStart} to ${periodEnd}).`);
  }

  const onTimeRate =
    completedWithDue > 0 ? round2((completedOnTime / completedWithDue) * 100) : null;
  const avgDelayDays =
    lateDelays.length > 0
      ? round2(lateDelays.reduce((a, b) => a + b, 0) / lateDelays.length)
      : 0;

  const deliveryLoadByTeam = Array.from(teamLoadMap.values()).sort(
    (a, b) => b.total_load - a.total_load
  );

  return {
    cleaned,
    in_period_count: inPeriodCount,
    metrics: {
      active_projects: activeCount,
      completed_projects: completedCount,
      blocked_projects: blockedCount,
      on_time_completion_rate_pct: onTimeRate,
      completed_with_due_date_count: completedWithDue,
      average_delay_days: avgDelayDays,
      late_completed_projects_count: lateDelays.length,
      budget_variance: round2(completedBudgetVariance) ?? 0,
      budget_variance_including_active: round2(allInPeriodBudgetVariance) ?? 0,
      over_budget_projects: overBudgetCompletedCount,
      delivery_load_by_team: deliveryLoadByTeam,
    },
    warnings,
  };
}

/**
 * Unwraps People Ops API responses regardless of wrapper key and normalizes field aliases.
 */
export function unwrapPeopleOpsPayload(payload) {
  if (Array.isArray(payload)) return { rows: payload, wrapper_detected: 'array' };
  if (!payload || typeof payload !== 'object') return { rows: [], wrapper_detected: 'empty_or_invalid' };

  for (const key of ['records', 'data', 'items', 'employees', 'people', 'results']) {
    if (Array.isArray(payload[key])) {
      return { rows: payload[key], wrapper_detected: key };
    }
  }
  return { rows: [], wrapper_detected: `unknown_keys:${Object.keys(payload).join(',')}` };
}

/**
 * Normalizes and calculates People Ops KPIs from API records or cleaned rows.
 */
export function processPeopleOps(rawInput, periodStart, periodEnd) {
  const warnings = [];
  const { rows: rawRows, wrapper_detected } = Array.isArray(rawInput)
    ? { rows: rawInput, wrapper_detected: 'array' }
    : unwrapPeopleOpsPayload(rawInput);

  if (wrapper_detected.startsWith('unknown_keys:') || wrapper_detected === 'empty_or_invalid') {
    warnings.push(`People Ops API returned unexpected structure (${wrapper_detected}); 0 records parsed.`);
  }

  const cleaned = [];
  const allDepartments = new Set();

  for (let i = 0; i < rawRows.length; i++) {
    const r = rawRows[i] || {};
    const recordId = cleanText(
      r.record_id ?? r.employee_id ?? r.candidate_id ?? r.person_id ?? r.id
    ) || `PO-ROW-${i + 1}`;
    const fullName = cleanText(r.full_name ?? r.employee_name ?? r.candidate_name ?? r.name);
    const department = cleanText(r.department ?? r.dept ?? r.team);
    const role = cleanText(r.role ?? r.job_title ?? r.title ?? r.position);
    const status = cleanText(r.status ?? r.employment_status ?? r.stage);

    const appRaw = r.application_date ?? r.applied_date ?? r.applied_at ?? r.created_at;
    const offerRaw = r.offer_accepted_date ?? r.offer_date ?? r.accepted_date;
    const startRaw = r.start_date ?? r.hire_date ?? r.hired_date;
    const exitRaw = r.exit_date ?? r.termination_date ?? r.left_date ?? r.end_date;

    const appDate = parseStrictDate(appRaw);
    const offerDate = parseStrictDate(offerRaw);
    const startDate = parseStrictDate(startRaw);
    const exitDate = parseStrictDate(exitRaw);

    const flags = [];
    if (!department) flags.push('missing_department');
    else allDepartments.add(department);
    if (!status) flags.push('missing_status');
    if (appRaw && !appDate.valid) flags.push(`invalid_application_date:${appDate.reason}`);
    if (offerRaw && !offerDate.valid) flags.push(`invalid_offer_date:${offerDate.reason}`);
    if (startRaw && !startDate.valid) flags.push(`invalid_start_date:${startDate.reason}`);
    if (exitRaw && !exitDate.valid) flags.push(`invalid_exit_date:${exitDate.reason}`);
    if (appDate.valid && startDate.valid && startDate.iso < appDate.iso) {
      flags.push('start_before_application');
    }
    if (appDate.valid && offerDate.valid && offerDate.iso < appDate.iso) {
      flags.push('offer_before_application');
    }
    if (startDate.valid && exitDate.valid && exitDate.iso < startDate.iso) {
      flags.push('exit_before_start');
    }

    if (flags.some((f) => f.startsWith('invalid_') || f.includes('_before_'))) {
      warnings.push(`People Ops record ${recordId} has date quality issue(s): ${flags.join(', ')}.`);
    }

    cleaned.push({
      record_id: recordId,
      full_name: fullName,
      department,
      role,
      status,
      application_date: appDate.iso,
      offer_accepted_date: offerDate.iso,
      start_date: startDate.iso,
      exit_date: exitDate.iso,
      raw_payload: r.raw_payload || r,
      data_quality_flags: flags,
    });
  }

  let applications = 0;
  let offersAccepted = 0;
  let newHires = 0;
  let exits = 0;
  let activeHeadcountEnd = 0;
  let activeHeadcountStart = 0;
  const timeToHireDays = [];
  const offerAcceptDays = [];
  const headcountByDeptMap = new Map();
  const activeDeptsWithAnyActivity = new Set();

  for (const p of cleaned) {
    const inRange = (d) => d !== null && d >= periodStart && d <= periodEnd;

    const hasApp = inRange(p.application_date);
    const hasOffer = inRange(p.offer_accepted_date);
    const hasHire = inRange(p.start_date);
    const hasExit = inRange(p.exit_date);

    if (hasApp) applications++;
    if (hasOffer) {
      offersAccepted++;
      if (p.application_date !== null && p.offer_accepted_date >= p.application_date) {
        offerAcceptDays.push(diffDays(p.application_date, p.offer_accepted_date));
      } else {
        warnings.push(`Offer acceptance time skipped for ${p.record_id} (missing or inconsistent application_date).`);
      }
    }
    if (hasHire) {
      newHires++;
      if (p.application_date !== null && p.start_date >= p.application_date) {
        timeToHireDays.push(diffDays(p.application_date, p.start_date));
      } else {
        warnings.push(`Time to hire skipped for ${p.record_id} (missing or inconsistent application_date).`);
      }
    }
    if (hasExit) exits++;

    // Active at end of selected period
    const activeAtEnd =
      p.start_date !== null &&
      p.start_date <= periodEnd &&
      (p.exit_date === null || p.exit_date > periodEnd);
    if (activeAtEnd) {
      activeHeadcountEnd++;
      const deptKey = p.department || 'Unspecified';
      headcountByDeptMap.set(deptKey, (headcountByDeptMap.get(deptKey) || 0) + 1);
      if (!p.department) {
        warnings.push(`Active employee ${p.record_id} is missing department; grouped as "Unspecified".`);
      }
    }

    // Active at start of selected period (denominator for attrition rate)
    const activeAtStart =
      p.start_date !== null &&
      p.start_date <= periodStart &&
      (p.exit_date === null || p.exit_date >= periodStart);
    if (activeAtStart) activeHeadcountStart++;

    if (hasApp || hasOffer || hasHire || hasExit || activeAtEnd) {
      if (p.department) activeDeptsWithAnyActivity.add(p.department);
    }
  }

  for (const dept of allDepartments) {
    if (!activeDeptsWithAnyActivity.has(dept)) {
      warnings.push(`Department "${dept}" has 0 People Ops activity or active headcount in ${periodStart} to ${periodEnd}.`);
    }
  }

  const avg = (arr) =>
    arr.length > 0 ? round2(arr.reduce((a, b) => a + b, 0) / arr.length) : null;

  const attritionRate =
    activeHeadcountStart > 0 ? round2((exits / activeHeadcountStart) * 100) : null;
  if (activeHeadcountStart === 0 && rawRows.length > 0) {
    warnings.push('Active headcount at start of period is 0; attrition rate cannot be computed.');
  }
  if (rawRows.length === 0) {
    warnings.push('People Ops returned 0 records.');
  }

  const headcountByDepartment = Array.from(headcountByDeptMap.entries())
    .map(([department, headcount]) => ({ department, headcount }))
    .sort((a, b) => b.headcount - a.headcount);

  const inPeriodActivityCount = cleaned.filter(
    (p) =>
      (p.application_date && p.application_date >= periodStart && p.application_date <= periodEnd) ||
      (p.offer_accepted_date && p.offer_accepted_date >= periodStart && p.offer_accepted_date <= periodEnd) ||
      (p.start_date && p.start_date >= periodStart && p.start_date <= periodEnd) ||
      (p.exit_date && p.exit_date >= periodStart && p.exit_date <= periodEnd) ||
      (p.start_date && p.start_date <= periodEnd && (!p.exit_date || p.exit_date > periodEnd))
  ).length;

  return {
    cleaned,
    in_period_count: inPeriodActivityCount,
    metrics: {
      applications,
      offers_accepted: offersAccepted,
      new_hires: newHires,
      exits,
      active_headcount: activeHeadcountEnd,
      active_headcount_period_start: activeHeadcountStart,
      time_to_hire_days: avg(timeToHireDays),
      offer_acceptance_time_days: avg(offerAcceptDays),
      attrition_rate_pct: attritionRate,
      headcount_by_department: headcountByDepartment,
    },
    warnings,
  };
}

/**
 * Generates a deterministic fallback summary if Claude API is unavailable,
 * ensuring the failure path still writes a clean, honest report_runs row.
 */
export function buildRuleBasedFallbackInsights({ period_label, sales, delivery, people_ops, allWarnings }) {
  const risks = [];
  if (delivery.metrics.blocked_projects > 0) {
    risks.push({
      severity: 'high',
      department: 'Project Delivery',
      title: `${delivery.metrics.blocked_projects} blocked project(s) active`,
      detail: 'Blocked projects are stalling client delivery and accumulating cost.',
    });
  }
  if (delivery.metrics.over_budget_projects > 0) {
    risks.push({
      severity: 'medium',
      department: 'Project Delivery',
      title: `${delivery.metrics.over_budget_projects} completed project(s) exceeded budget`,
      detail: `Completed budget variance is ${delivery.metrics.budget_variance}.`,
    });
  }
  if (sales.metrics.win_rate_pct !== null && sales.metrics.win_rate_pct < 50) {
    risks.push({
      severity: 'medium',
      department: 'Sales',
      title: `Low win rate (${sales.metrics.win_rate_pct}%)`,
      detail: 'Closed deals converted below 50% in the selected period.',
    });
  }

  return {
    executive_summary: `Rule-based fallback summary for ${period_label} (Claude AI analysis unavailable). Sales recorded ${sales.metrics.total_leads} leads and $${sales.metrics.revenue_won} revenue won; Delivery tracked ${delivery.metrics.active_projects} active and ${delivery.metrics.completed_projects} completed projects; People Ops recorded ${people_ops.metrics.new_hires} new hires, ${people_ops.metrics.exits} exits, and ${people_ops.metrics.active_headcount} active headcount.`,
    operational_risks: risks,
    recommended_actions: [
      {
        priority: 'high',
        department: 'Operations',
        owner: 'Ops Lead',
        action: 'Resolve Claude API connectivity and re-run reporting workflow for full AI narrative insights.',
        rationale: 'Fallback mode was triggered because the AI analysis call failed or timed out.',
      },
    ],
    data_quality_warnings: allWarnings.slice(0, 20),
    department_qa: {},
  };
}
