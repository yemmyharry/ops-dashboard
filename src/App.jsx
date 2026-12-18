import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  Briefcase,
  CheckCircle2,
  Clock,
  Database,
  LayoutDashboard,
  Layers,
  RefreshCw,
  ShieldAlert,
  Sparkles,
  TrendingUp,
  Users,
  XCircle,
} from 'lucide-react';
import {
  createSupabaseClientIfConfigured,
  getConnectionConfig,
} from './lib/supabaseClient.js';
import {
  REFERENCE_DATE,
  STANDARD_PERIODS,
  processDelivery,
  processPeopleOps,
  processSales,
  resolvePeriod,
} from './lib/opsEngine.js';

const PAGES = {
  overview: { id: 'overview', hash: '#/overview', label: 'Overview' },
  departments: { id: 'departments', hash: '#/departments', label: 'Departments' },
  audit: { id: 'audit', hash: '#/audit', label: 'Data Quality & Runs' },
};

function readPageFromHash() {
  const h = (window.location.hash || '').toLowerCase();
  if (h.includes('departments')) return 'departments';
  if (h.includes('audit')) return 'audit';
  return 'overview';
}

function fmtCurrency(val) {
  if (val === null || val === undefined || Number.isNaN(Number(val))) return 'N/A';
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    maximumFractionDigits: 0,
  }).format(Number(val));
}

function fmtSignedCurrency(val) {
  if (val === null || val === undefined || Number.isNaN(Number(val))) return 'N/A';
  const num = Number(val);
  const absFormatted = fmtCurrency(Math.abs(num));
  if (num > 0) return `+${absFormatted}`;
  if (num < 0) return `-${absFormatted}`;
  return absFormatted;
}

function fmtCurrency2(val) {
  if (val === null || val === undefined || Number.isNaN(Number(val))) return 'N/A';
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(Number(val));
}

function fmtPct(val) {
  if (val === null || val === undefined || Number.isNaN(Number(val))) return 'N/A';
  return `${Number(val).toFixed(1)}%`;
}

function fmtNum(val, suffix = '') {
  if (val === null || val === undefined || Number.isNaN(Number(val))) return 'N/A';
  return `${val}${suffix}`;
}

function StatusBadge({ status }) {
  const s = (status || 'unknown').toLowerCase();
  const cls =
    s === 'success'
      ? 'badge badge-success'
      : s === 'partial_success' || s === 'fallback_rule_based'
      ? 'badge badge-partial'
      : s === 'failed'
      ? 'badge badge-failed'
      : 'badge badge-info';
  return <span className={cls}>{status || 'unknown'}</span>;
}

export default function App() {
  const [activePage, setActivePage] = useState(() => readPageFromHash());
  const [deptFilter, setDeptFilter] = useState('all');

  const [periodKey, setPeriodKey] = useState('ytd');
  const [customStart, setCustomStart] = useState('2026-01-01');
  const [customEnd, setCustomEnd] = useState('2026-06-30');

  const conn = useMemo(() => getConnectionConfig(), []);

  const [loading, setLoading] = useState(false);
  const [triggering, setTriggering] = useState(false);
  const [fetchError, setFetchError] = useState(null);
  const [triggerBanner, setTriggerBanner] = useState(null);

  const [runs, setRuns] = useState([]);
  const [salesRows, setSalesRows] = useState([]);
  const [deliveryRows, setDeliveryRows] = useState([]);
  const [peopleRows, setPeopleRows] = useState([]);

  useEffect(() => {
    const onHashChange = () => setActivePage(readPageFromHash());
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);

  const navigate = (pageId, nextDept = null) => {
    const target = PAGES[pageId] || PAGES.overview;
    window.location.hash = target.hash;
    setActivePage(target.id);
    if (nextDept) setDeptFilter(nextDept);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const activePeriod = useMemo(
    () =>
      resolvePeriod({
        period_key: periodKey,
        start_date: customStart,
        end_date: customEnd,
      }),
    [periodKey, customStart, customEnd]
  );

  const loadFromSupabase = useCallback(async () => {
    const client = createSupabaseClientIfConfigured();
    if (!client) {
      setRuns([]);
      setSalesRows([]);
      setDeliveryRows([]);
      setPeopleRows([]);
      return;
    }

    setLoading(true);
    setFetchError(null);
    try {
      const [runsRes, salesRes, delivRes, peopleRes] = await Promise.all([
        client
          .from('report_runs')
          .select('*')
          .order('created_at', { ascending: false })
          .limit(20),
        client.from('sales_records_cleaned').select('*'),
        client.from('delivery_projects_cleaned').select('*'),
        client.from('people_ops_records_cleaned').select('*'),
      ]);

      const err = runsRes.error || salesRes.error || delivRes.error || peopleRes.error;
      if (err) throw new Error(err.message);

      setRuns(runsRes.data || []);
      setSalesRows(salesRes.data || []);
      setDeliveryRows(delivRes.data || []);
      setPeopleRows(peopleRes.data || []);
    } catch (e) {
      setFetchError(e.message || 'Failed to load data from Supabase.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadFromSupabase();
  }, [loadFromSupabase, conn.supabaseUrl, conn.supabaseAnonKey]);

  const matchingRun = useMemo(() => {
    return (
      runs.find(
        (r) =>
          r.period_start === activePeriod.period_start &&
          r.period_end === activePeriod.period_end
      ) || null
    );
  }, [runs, activePeriod]);

  const latestRunAny = runs[0] || null;

  const liveComputed = useMemo(() => {
    const hasCleanedData =
      salesRows.length > 0 || deliveryRows.length > 0 || peopleRows.length > 0;
    if (!hasCleanedData) return null;

    const sales = processSales(
      salesRows.map((r) => ({ ...r, date: r.record_date || r.raw_date })),
      activePeriod.period_start,
      activePeriod.period_end
    );
    const delivery = processDelivery(
      deliveryRows,
      activePeriod.period_start,
      activePeriod.period_end
    );
    const people = processPeopleOps(
      peopleRows,
      activePeriod.period_start,
      activePeriod.period_end
    );

    return {
      sales_metrics: sales.metrics,
      delivery_metrics: delivery.metrics,
      people_ops_metrics: people.metrics,
      warnings: [...sales.warnings, ...delivery.warnings, ...people.warnings],
    };
  }, [salesRows, deliveryRows, peopleRows, activePeriod]);

  const isExactStoredSnapshot = Boolean(matchingRun);
  const salesMetrics = isExactStoredSnapshot
    ? matchingRun.sales_metrics
    : liveComputed?.sales_metrics || {};
  const deliveryMetrics = isExactStoredSnapshot
    ? matchingRun.delivery_metrics
    : liveComputed?.delivery_metrics || {};
  const peopleMetrics = isExactStoredSnapshot
    ? matchingRun.people_ops_metrics
    : liveComputed?.people_ops_metrics || {};

  const aiSourceRun = matchingRun || latestRunAny;
  const warningsList = isExactStoredSnapshot
    ? matchingRun.data_quality_warnings || []
    : liveComputed?.warnings || aiSourceRun?.data_quality_warnings || [];

  const flaggedRecords = useMemo(() => {
    const rows = [];
    for (const r of salesRows) {
      if (Array.isArray(r.data_quality_flags) && r.data_quality_flags.length > 0) {
        rows.push({
          source: 'Sales',
          id: r.lead_id,
          context: `${r.raw_date || r.record_date || 'no date'} · ${r.status || 'blank status'}`,
          flags: r.data_quality_flags,
        });
      }
    }
    for (const r of deliveryRows) {
      if (Array.isArray(r.data_quality_flags) && r.data_quality_flags.length > 0) {
        rows.push({
          source: 'Project Delivery',
          id: r.project_id,
          context: `${r.project_name || ''} · ${r.status || 'blank status'}`,
          flags: r.data_quality_flags,
        });
      }
    }
    for (const r of peopleRows) {
      if (Array.isArray(r.data_quality_flags) && r.data_quality_flags.length > 0) {
        rows.push({
          source: 'People Ops',
          id: r.record_id,
          context: `${r.department || 'blank dept'} · ${r.status || 'blank status'}`,
          flags: r.data_quality_flags,
        });
      }
    }
    return rows;
  }, [salesRows, deliveryRows, peopleRows]);

  const handleRunWebhookRefresh = async () => {
    if (!conn.webhookUrl) {
      setTriggerBanner({
        type: 'warn',
        text: 'Set VITE_N8N_WEBHOOK_URL in your deployment environment variables to trigger refreshes from the dashboard.',
      });
      return;
    }
    setTriggering(true);
    setTriggerBanner(null);
    try {
      const res = await fetch(conn.webhookUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          period_key: activePeriod.period_key,
          start_date: activePeriod.period_start,
          end_date: activePeriod.period_end,
          trigger_source: 'dashboard',
        }),
      });
      const payload = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(payload.error || `Webhook returned HTTP ${res.status}`);
      }
      setTriggerBanner({
        type: payload.run_status === 'success' ? 'info' : 'warn',
        text: `n8n workflow completed (${payload.run_status || 'ok'}) for ${activePeriod.period_label}. Reloading Supabase data...`,
      });
      await loadFromSupabase();
    } catch (e) {
      setTriggerBanner({
        type: 'error',
        text: `Webhook trigger failed: ${e.message}`,
      });
    } finally {
      setTriggering(false);
    }
  };

  const maxRevenueSource = Math.max(
    1,
    ...(salesMetrics.revenue_by_lead_source || []).map((x) => Number(x.revenue) || 0)
  );
  const maxDeptHeadcount = Math.max(
    1,
    ...(peopleMetrics.headcount_by_department || []).map((x) => Number(x.headcount) || 0)
  );

  return (
    <div className="app-shell">
      <header className="topbar">
        <div>
          <div className="brand-eyebrow">Koya Talent · Week 2 Operations Intelligence</div>
          <h1 className="brand-title">AI Operations Reporting Dashboard</h1>
          <p className="brand-subtitle">
            Unified reporting across Sales (Google Sheets), Project Delivery (Airtable), and People Ops (API),
            powered by n8n, Claude AI, and Supabase. Anchor reference date: <strong>{REFERENCE_DATE}</strong>.
          </p>
        </div>

        <div className="topbar-actions">
          <button className="btn" onClick={loadFromSupabase} disabled={loading || !conn.isConfigured}>
            <RefreshCw size={15} className={loading ? 'spin' : ''} />
            Reload Supabase
          </button>
          <button
            className="btn btn-primary"
            onClick={handleRunWebhookRefresh}
            disabled={triggering || !conn.isConfigured}
          >
            <Sparkles size={15} />
            {triggering ? 'Running n8n Pipeline...' : 'Refresh via n8n'}
          </button>
        </div>
      </header>

      {/* Primary Page Navigation */}
      <nav className="nav-bar" aria-label="Dashboard pages">
        <button
          className={`nav-tab ${activePage === 'overview' ? 'active' : ''}`}
          onClick={() => navigate('overview')}
        >
          <LayoutDashboard size={15} />
          Overview
        </button>
        <button
          className={`nav-tab ${activePage === 'departments' ? 'active' : ''}`}
          onClick={() => navigate('departments')}
        >
          <Layers size={15} />
          Departments
        </button>
        <button
          className={`nav-tab ${activePage === 'audit' ? 'active' : ''}`}
          onClick={() => navigate('audit')}
        >
          <Clock size={15} />
          Data Quality & Runs
          {warningsList.length > 0 && (
            <span className="nav-pill-count">{warningsList.length}</span>
          )}
        </button>
      </nav>

      {/* Reporting Period Selector (Shared Across All Pages) */}
      <section className="controls-bar">
        <div className="period-tabs" role="tablist" aria-label="Reporting period">
          {Object.values(STANDARD_PERIODS).map((p) => (
            <button
              key={p.key}
              className={`period-tab ${periodKey === p.key ? 'active' : ''}`}
              onClick={() => setPeriodKey(p.key)}
            >
              {p.key === 'last_30_days'
                ? 'Last 30 Days'
                : p.key === 'last_90_days'
                ? 'Last 90 Days'
                : 'Year to Date'}
            </button>
          ))}
          <button
            className={`period-tab ${periodKey === 'custom' ? 'active' : ''}`}
            onClick={() => setPeriodKey('custom')}
          >
            Custom Range
          </button>
        </div>

        {periodKey === 'custom' ? (
          <div className="custom-range">
            <label>
              From{' '}
              <input
                type="date"
                value={customStart}
                onChange={(e) => setCustomStart(e.target.value)}
              />
            </label>
            <label>
              To{' '}
              <input
                type="date"
                value={customEnd}
                onChange={(e) => setCustomEnd(e.target.value)}
              />
            </label>
          </div>
        ) : (
          <div style={{ fontSize: 13, color: 'var(--text-muted)' }}>
            Selected window: <strong>{activePeriod.period_label}</strong>
          </div>
        )}
      </section>

      {!activePeriod.ok && (
        <div className="banner banner-warn">
          <AlertTriangle size={16} />
          <span>{activePeriod.error}</span>
        </div>
      )}

      {!conn.isConfigured && (
        <div className="banner banner-warn">
          <Database size={18} />
          <div>
            <strong>Supabase not connected yet.</strong> Set <code>VITE_SUPABASE_URL</code> and{' '}
            <code>VITE_SUPABASE_ANON_KEY</code> in your hosting environment variables, run{' '}
            <code>week2/supabase/schema.sql</code>, and execute your n8n workflow once.
          </div>
        </div>
      )}

      {fetchError && (
        <div className="banner banner-error">
          <XCircle size={18} />
          <div>
            <strong>Supabase Read Error:</strong> {fetchError}
          </div>
        </div>
      )}

      {triggerBanner && (
        <div
          className={`banner ${
            triggerBanner.type === 'error'
              ? 'banner-error'
              : triggerBanner.type === 'warn'
              ? 'banner-warn'
              : 'banner-info'
          }`}
        >
          <Activity size={16} />
          <span>{triggerBanner.text}</span>
        </div>
      )}

      {/* Status Strip */}
      {conn.isConfigured && (
        <div className="status-strip">
          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10 }}>
            <strong>Period:</strong> {activePeriod.period_label}
            {isExactStoredSnapshot ? (
              <>
                <StatusBadge status={matchingRun.run_status} />
                <span style={{ color: 'var(--text-muted)' }}>
                  Snapshot from n8n run ({new Date(matchingRun.created_at).toLocaleString()}) · Claude:{' '}
                  <strong>{matchingRun.claude_status}</strong>
                </span>
              </>
            ) : liveComputed ? (
              <span className="badge badge-info">
                Live KPIs from Supabase cleaned tables (no n8n AI snapshot saved yet for this exact range)
              </span>
            ) : (
              <span className="badge badge-partial">No workflow runs in Supabase yet</span>
            )}
          </div>
          {aiSourceRun?.error_message && (
            <span style={{ color: 'var(--red)', fontSize: 12 }}>
              Run issue: {aiSourceRun.error_message}
            </span>
          )}
        </div>
      )}

      {/* ================================================================= */}
      {/* PAGE 1: EXECUTIVE OVERVIEW                                        */}
      {/* ================================================================= */}
      {activePage === 'overview' && (
        <>
          <section className="section-card">
            <div className="section-header">
              <h2 className="section-title">
                <LayoutDashboard size={18} color="var(--teal)" />
                Executive KPI Snapshot
              </h2>
              <button
                className="link-btn"
                onClick={() => navigate('departments', 'all')}
              >
                View full department metrics <ArrowRight size={14} />
              </button>
            </div>

            <div className="kpi-grid">
              <div className="kpi-tile">
                <div className="kpi-label">Revenue Won</div>
                <div className="kpi-value">{fmtCurrency(salesMetrics.revenue_won)}</div>
                <div className="kpi-sub">
                  Win rate: {fmtPct(salesMetrics.win_rate_pct)} · {fmtNum(salesMetrics.closed_won_deals)} won
                </div>
              </div>
              <div className="kpi-tile">
                <div className="kpi-label">Open Pipeline</div>
                <div className="kpi-value">{fmtCurrency(salesMetrics.pipeline_value)}</div>
                <div className="kpi-sub">
                  {fmtNum(salesMetrics.total_leads)} leads · {fmtCurrency2(salesMetrics.cost_per_lead)} CPL
                </div>
              </div>
              <div className="kpi-tile">
                <div className="kpi-label">On-Time Delivery</div>
                <div className="kpi-value">{fmtPct(deliveryMetrics.on_time_completion_rate_pct)}</div>
                <div className="kpi-sub">
                  {fmtNum(deliveryMetrics.completed_projects)} completed · {fmtNum(deliveryMetrics.average_delay_days, 'd')} avg delay
                </div>
              </div>
              <div className="kpi-tile">
                <div className="kpi-label">Blocked / Active Projects</div>
                <div className="kpi-value">
                  {fmtNum(deliveryMetrics.blocked_projects)} / {fmtNum(deliveryMetrics.active_projects)}
                </div>
                <div className="kpi-sub">
                  Variance: {fmtSignedCurrency(deliveryMetrics.budget_variance)} · {fmtNum(deliveryMetrics.over_budget_projects)} over budget
                </div>
              </div>
              <div className="kpi-tile">
                <div className="kpi-label">Active Headcount</div>
                <div className="kpi-value">{fmtNum(peopleMetrics.active_headcount)}</div>
                <div className="kpi-sub">
                  {fmtNum(peopleMetrics.new_hires)} new hires · {fmtNum(peopleMetrics.exits)} exits
                </div>
              </div>
              <div className="kpi-tile">
                <div className="kpi-label">Attrition & Hiring Speed</div>
                <div className="kpi-value">{fmtPct(peopleMetrics.attrition_rate_pct)}</div>
                <div className="kpi-sub">
                  TTH: {fmtNum(peopleMetrics.time_to_hire_days, 'd')} · Offer: {fmtNum(peopleMetrics.offer_acceptance_time_days, 'd')}
                </div>
              </div>
            </div>
          </section>

          <section className="section-card">
            <div className="section-header">
              <h2 className="section-title">
                <Sparkles size={18} color="var(--teal)" />
                AI Executive Brief & Operational Insights
              </h2>
              {aiSourceRun && (
                <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                  {isExactStoredSnapshot
                    ? `Model: ${aiSourceRun.claude_model || 'Claude'}`
                    : `Showing latest AI brief from ${aiSourceRun.period_label} — click "Refresh via n8n" to regenerate for ${activePeriod.period_label}`}
                </div>
              )}
            </div>

            <div
              className="insight-box"
              style={{ marginBottom: 16, background: '#f0fdfa', borderColor: '#ccfbf1' }}
            >
              <h4>Executive Summary</h4>
              <p style={{ margin: 0, fontSize: 14 }}>
                {aiSourceRun?.executive_summary ||
                  'No AI executive summary available yet. Run the n8n workflow to populate Supabase with Claude insights.'}
              </p>
            </div>

            <div className="two-col" style={{ marginBottom: 16 }}>
              <div className="insight-box">
                <h4>
                  <ShieldAlert size={15} color="var(--red)" />
                  Operational Risks & Anomalies
                </h4>
                {(aiSourceRun?.operational_risks || []).length === 0 ? (
                  <p style={{ margin: 0, fontSize: 13, color: 'var(--text-muted)' }}>
                    No critical operational risks flagged for this run.
                  </p>
                ) : (
                  <ul className="list-clean">
                    {aiSourceRun.operational_risks.map((risk, idx) => (
                      <li key={idx} className="list-item-card">
                        <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 4 }}>
                          <strong>{risk.title}</strong>
                          <span className={`badge badge-${risk.severity || 'medium'}`}>
                            {risk.severity || 'medium'} · {risk.department}
                          </span>
                        </div>
                        <div style={{ color: 'var(--text-muted)' }}>{risk.detail}</div>
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              <div className="insight-box">
                <h4>
                  <CheckCircle2 size={15} color="var(--teal)" />
                  Recommended Actions
                </h4>
                {(aiSourceRun?.recommended_actions || []).length === 0 ? (
                  <p style={{ margin: 0, fontSize: 13, color: 'var(--text-muted)' }}>
                    No recommended actions recorded yet.
                  </p>
                ) : (
                  <ul className="list-clean">
                    {aiSourceRun.recommended_actions.map((act, idx) => (
                      <li key={idx} className="list-item-card">
                        <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 4 }}>
                          <strong>{act.action}</strong>
                          <span className={`badge badge-${act.priority || 'medium'}`}>
                            {act.priority || 'medium'}
                          </span>
                        </div>
                        <div style={{ fontSize: 12, color: 'var(--teal-dark)', marginBottom: 3 }}>
                          {act.department} · Owner: {act.owner}
                        </div>
                        <div style={{ color: 'var(--text-muted)' }}>{act.rationale}</div>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>

            <div
              className="insight-box"
              style={{
                background: '#fffbeb',
                borderColor: '#fde68a',
                display: 'flex',
                flexWrap: 'wrap',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 12,
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, color: '#78350f' }}>
                <AlertTriangle size={16} color="var(--amber)" />
                <span>
                  <strong>{warningsList.length} data quality warning(s)</strong> noted for{' '}
                  {activePeriod.period_label}.
                </span>
              </div>
              <button className="link-btn" onClick={() => navigate('audit')}>
                Inspect warnings & audit logs <ArrowRight size={14} />
              </button>
            </div>
          </section>
        </>
      )}

      {/* ================================================================= */}
      {/* PAGE 2: DEPARTMENT BREAKDOWNS                                     */}
      {/* ================================================================= */}
      {activePage === 'departments' && (
        <>
          <div className="sub-pills" role="tablist" aria-label="Department filter">
            {[
              { id: 'all', label: 'All Departments' },
              { id: 'sales', label: 'Sales' },
              { id: 'delivery', label: 'Project Delivery' },
              { id: 'people', label: 'People Ops' },
            ].map((tab) => (
              <button
                key={tab.id}
                className={`sub-pill ${deptFilter === tab.id ? 'active' : ''}`}
                onClick={() => setDeptFilter(tab.id)}
              >
                {tab.label}
              </button>
            ))}
          </div>

          {(deptFilter === 'all' || deptFilter === 'sales') && (
            <section className="section-card">
              <div className="section-header">
                <h2 className="section-title">
                  <TrendingUp size={18} color="var(--teal)" />
                  Sales Performance (Google Sheets)
                </h2>
                <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                  Period-adjusted monthly spend · Invalid dates excluded before KPI math
                </span>
              </div>

              <div className="kpi-grid">
                <div className="kpi-tile">
                  <div className="kpi-label">Total Leads</div>
                  <div className="kpi-value">{fmtNum(salesMetrics.total_leads)}</div>
                </div>
                <div className="kpi-tile">
                  <div className="kpi-label">Closed Won Deals</div>
                  <div className="kpi-value">{fmtNum(salesMetrics.closed_won_deals)}</div>
                </div>
                <div className="kpi-tile">
                  <div className="kpi-label">Closed Lost Deals</div>
                  <div className="kpi-value">{fmtNum(salesMetrics.closed_lost_deals)}</div>
                </div>
                <div className="kpi-tile">
                  <div className="kpi-label">Pipeline Value</div>
                  <div className="kpi-value">{fmtCurrency(salesMetrics.pipeline_value)}</div>
                  <div className="kpi-sub">Qualified + Proposal Sent</div>
                </div>
                <div className="kpi-tile">
                  <div className="kpi-label">Revenue Won</div>
                  <div className="kpi-value">{fmtCurrency(salesMetrics.revenue_won)}</div>
                </div>
                <div className="kpi-tile">
                  <div className="kpi-label">Win Rate</div>
                  <div className="kpi-value">{fmtPct(salesMetrics.win_rate_pct)}</div>
                  <div className="kpi-sub">Won / (Won + Lost)</div>
                </div>
                <div className="kpi-tile">
                  <div className="kpi-label">Marketing Spend</div>
                  <div className="kpi-value">{fmtCurrency2(salesMetrics.marketing_spend)}</div>
                  <div className="kpi-sub">
                    Distinct months: {fmtCurrency(salesMetrics.marketing_spend_distinct_months)}
                  </div>
                </div>
                <div className="kpi-tile">
                  <div className="kpi-label">Cost per Lead</div>
                  <div className="kpi-value">{fmtCurrency2(salesMetrics.cost_per_lead)}</div>
                </div>
              </div>

              <div className="two-col">
                <div>
                  <h4 style={{ margin: '0 0 10px', fontSize: 14 }}>Revenue by Lead Source</h4>
                  {(salesMetrics.revenue_by_lead_source || []).length === 0 ? (
                    <p style={{ fontSize: 13, color: 'var(--text-muted)' }}>No closed-won revenue in period.</p>
                  ) : (
                    salesMetrics.revenue_by_lead_source.map((row) => (
                      <div key={row.lead_source} className="bar-row">
                        <div className="bar-label">{row.lead_source}</div>
                        <div className="bar-track">
                          <div
                            className="bar-fill"
                            style={{ width: `${Math.max(4, (row.revenue / maxRevenueSource) * 100)}%` }}
                          />
                        </div>
                        <div className="bar-val">{fmtCurrency(row.revenue)}</div>
                      </div>
                    ))
                  )}
                </div>

                <div className="insight-box">
                  <h4>
                    <Sparkles size={14} color="var(--teal)" />
                    Sales Diagnostic (AI)
                  </h4>
                  <p style={{ margin: 0, fontSize: 13, color: 'var(--text-muted)' }}>
                    {aiSourceRun?.department_qa?.sales_summary ||
                      'No Sales diagnostic generated yet. Run the workflow to populate Claude department insights.'}
                  </p>
                </div>
              </div>
            </section>
          )}

          {(deptFilter === 'all' || deptFilter === 'delivery') && (
            <section className="section-card">
              <div className="section-header">
                <h2 className="section-title">
                  <Briefcase size={18} color="var(--teal)" />
                  Project Delivery (Airtable)
                </h2>
                <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                  Missing due dates / actual costs preserved with warnings
                </span>
              </div>

              <div className="kpi-grid">
                <div className="kpi-tile">
                  <div className="kpi-label">Active Projects</div>
                  <div className="kpi-value">{fmtNum(deliveryMetrics.active_projects)}</div>
                  <div className="kpi-sub">In Progress + Blocked</div>
                </div>
                <div className="kpi-tile">
                  <div className="kpi-label">Completed Projects</div>
                  <div className="kpi-value">{fmtNum(deliveryMetrics.completed_projects)}</div>
                </div>
                <div className="kpi-tile">
                  <div className="kpi-label">Blocked Projects</div>
                  <div className="kpi-value">{fmtNum(deliveryMetrics.blocked_projects)}</div>
                </div>
                <div className="kpi-tile">
                  <div className="kpi-label">On-Time Completion</div>
                  <div className="kpi-value">{fmtPct(deliveryMetrics.on_time_completion_rate_pct)}</div>
                  <div className="kpi-sub">
                    Denominator: {deliveryMetrics.completed_with_due_date_count ?? 0} with due date
                  </div>
                </div>
                <div className="kpi-tile">
                  <div className="kpi-label">Average Delay (Late)</div>
                  <div className="kpi-value">{fmtNum(deliveryMetrics.average_delay_days, 'd')}</div>
                  <div className="kpi-sub">
                    Late projects: {deliveryMetrics.late_completed_projects_count ?? 0}
                  </div>
                </div>
                <div className="kpi-tile">
                  <div className="kpi-label">Budget Variance (Completed)</div>
                  <div className="kpi-value">{fmtSignedCurrency(deliveryMetrics.budget_variance)}</div>
                  <div className="kpi-sub">
                    Incl. active: {fmtSignedCurrency(deliveryMetrics.budget_variance_including_active)}
                  </div>
                </div>
                <div className="kpi-tile">
                  <div className="kpi-label">Over-Budget Projects</div>
                  <div className="kpi-value">{fmtNum(deliveryMetrics.over_budget_projects)}</div>
                </div>
              </div>

              <div className="two-col">
                <div className="table-wrap">
                  <h4 style={{ margin: '0 0 10px', fontSize: 14 }}>Delivery Load by Team</h4>
                  <table>
                    <thead>
                      <tr>
                        <th>Team</th>
                        <th>Owner</th>
                        <th>Active</th>
                        <th>Blocked</th>
                        <th>Completed</th>
                        <th>Total Load</th>
                      </tr>
                    </thead>
                    <tbody>
                      {(deliveryMetrics.delivery_load_by_team || []).length === 0 ? (
                        <tr>
                          <td colSpan={6} style={{ color: 'var(--text-muted)' }}>
                            No delivery records in selected period.
                          </td>
                        </tr>
                      ) : (
                        deliveryMetrics.delivery_load_by_team.map((t) => (
                          <tr key={t.team}>
                            <td>
                              <strong>{t.team}</strong>
                            </td>
                            <td>{t.owner}</td>
                            <td>{t.active_projects}</td>
                            <td>{t.blocked_projects}</td>
                            <td>{t.completed_projects}</td>
                            <td>
                              <strong>{t.total_load}</strong>
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>

                <div className="insight-box">
                  <h4>
                    <Sparkles size={14} color="var(--teal)" />
                    Delivery Diagnostic (AI)
                  </h4>
                  <p style={{ margin: 0, fontSize: 13, color: 'var(--text-muted)' }}>
                    {aiSourceRun?.department_qa?.delivery_summary ||
                      'No Delivery diagnostic generated yet. Run the workflow to populate Claude department insights.'}
                  </p>
                </div>
              </div>
            </section>
          )}

          {(deptFilter === 'all' || deptFilter === 'people') && (
            <section className="section-card">
              <div className="section-header">
                <h2 className="section-title">
                  <Users size={18} color="var(--teal)" />
                  People Ops (REST API)
                </h2>
                <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                  Headcount anchored to end of selected period ({activePeriod.period_end})
                </span>
              </div>

              <div className="kpi-grid">
                <div className="kpi-tile">
                  <div className="kpi-label">Applications</div>
                  <div className="kpi-value">{fmtNum(peopleMetrics.applications)}</div>
                </div>
                <div className="kpi-tile">
                  <div className="kpi-label">Offers Accepted</div>
                  <div className="kpi-value">{fmtNum(peopleMetrics.offers_accepted)}</div>
                </div>
                <div className="kpi-tile">
                  <div className="kpi-label">New Hires</div>
                  <div className="kpi-value">{fmtNum(peopleMetrics.new_hires)}</div>
                </div>
                <div className="kpi-tile">
                  <div className="kpi-label">Exits</div>
                  <div className="kpi-value">{fmtNum(peopleMetrics.exits)}</div>
                </div>
                <div className="kpi-tile">
                  <div className="kpi-label">Active Headcount</div>
                  <div className="kpi-value">{fmtNum(peopleMetrics.active_headcount)}</div>
                  <div className="kpi-sub">
                    Start of period: {peopleMetrics.active_headcount_period_start ?? 'N/A'}
                  </div>
                </div>
                <div className="kpi-tile">
                  <div className="kpi-label">Time to Hire</div>
                  <div className="kpi-value">{fmtNum(peopleMetrics.time_to_hire_days, 'd')}</div>
                </div>
                <div className="kpi-tile">
                  <div className="kpi-label">Offer Acceptance Time</div>
                  <div className="kpi-value">{fmtNum(peopleMetrics.offer_acceptance_time_days, 'd')}</div>
                </div>
                <div className="kpi-tile">
                  <div className="kpi-label">Attrition Rate</div>
                  <div className="kpi-value">{fmtPct(peopleMetrics.attrition_rate_pct)}</div>
                </div>
              </div>

              <div className="two-col">
                <div>
                  <h4 style={{ margin: '0 0 10px', fontSize: 14 }}>Active Headcount by Department</h4>
                  {(peopleMetrics.headcount_by_department || []).length === 0 ? (
                    <p style={{ fontSize: 13, color: 'var(--text-muted)' }}>
                      No active headcount records in selected period.
                    </p>
                  ) : (
                    peopleMetrics.headcount_by_department.map((d) => (
                      <div key={d.department} className="bar-row">
                        <div className="bar-label">{d.department}</div>
                        <div className="bar-track">
                          <div
                            className="bar-fill"
                            style={{ width: `${Math.max(4, (d.headcount / maxDeptHeadcount) * 100)}%` }}
                          />
                        </div>
                        <div className="bar-val">{d.headcount}</div>
                      </div>
                    ))
                  )}
                </div>

                <div className="insight-box">
                  <h4>
                    <Sparkles size={14} color="var(--teal)" />
                    People Ops Diagnostic (AI)
                  </h4>
                  <p style={{ margin: 0, fontSize: 13, color: 'var(--text-muted)' }}>
                    {aiSourceRun?.department_qa?.people_ops_summary ||
                      'No People Ops diagnostic generated yet. Run the workflow to populate Claude department insights.'}
                  </p>
                </div>
              </div>
            </section>
          )}
        </>
      )}

      {/* ================================================================= */}
      {/* PAGE 3: DATA QUALITY & WORKFLOW RUN LOGS                          */}
      {/* ================================================================= */}
      {activePage === 'audit' && (
        <>
          <section className="section-card">
            <div className="section-header">
              <h2 className="section-title">
                <AlertTriangle size={18} color="var(--amber)" />
                Data Quality Warnings ({warningsList.length})
              </h2>
              <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                Period: {activePeriod.period_label}
              </span>
            </div>

            {warningsList.length === 0 ? (
              <p style={{ margin: 0, fontSize: 13, color: 'var(--text-muted)' }}>
                No data quality issues detected for the selected reporting period.
              </p>
            ) : (
              <ul className="list-clean">
                {warningsList.map((w, i) => (
                  <li
                    key={i}
                    className="list-item-card"
                    style={{ background: '#fffbeb', borderColor: '#fde68a', color: '#78350f' }}
                  >
                    {w}
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="section-card">
            <div className="section-header">
              <h2 className="section-title">
                <Database size={18} color="var(--teal)" />
                Flagged Source Records ({flaggedRecords.length})
              </h2>
              <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                Rows preserved in Supabase cleaned tables with explicit quality flags
              </span>
            </div>

            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Source</th>
                    <th>Record ID</th>
                    <th>Context</th>
                    <th>Quality Flags</th>
                  </tr>
                </thead>
                <tbody>
                  {flaggedRecords.length === 0 ? (
                    <tr>
                      <td colSpan={4} style={{ color: 'var(--text-muted)' }}>
                        No flagged source records in Supabase cleaned tables.
                      </td>
                    </tr>
                  ) : (
                    flaggedRecords.map((item, idx) => (
                      <tr key={`${item.source}-${item.id}-${idx}`}>
                        <td>
                          <strong>{item.source}</strong>
                        </td>
                        <td>
                          <code>{item.id}</code>
                        </td>
                        <td>{item.context}</td>
                        <td>
                          {item.flags.map((f, j) => (
                            <span
                              key={j}
                              className="badge badge-partial"
                              style={{ marginRight: 6, marginBottom: 4 }}
                            >
                              {f}
                            </span>
                          ))}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </section>

          <section className="section-card">
            <div className="section-header">
              <h2 className="section-title">
                <Clock size={18} color="var(--teal)" />
                Recent Workflow Executions (Supabase Audit Log)
              </h2>
              <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                Every run writes a row (success, partial_success, or failed)
              </span>
            </div>

            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Timestamp</th>
                    <th>Trigger</th>
                    <th>Period</th>
                    <th>Run Status</th>
                    <th>Claude Status</th>
                    <th>Records (S / D / P)</th>
                    <th>Notes</th>
                  </tr>
                </thead>
                <tbody>
                  {runs.length === 0 ? (
                    <tr>
                      <td colSpan={7} style={{ color: 'var(--text-muted)' }}>
                        No execution rows found in <code>report_runs</code> yet.
                      </td>
                    </tr>
                  ) : (
                    runs.slice(0, 15).map((r) => (
                      <tr key={r.id}>
                        <td>{new Date(r.created_at).toLocaleString()}</td>
                        <td>{r.trigger_source}</td>
                        <td>{r.period_label}</td>
                        <td>
                          <StatusBadge status={r.run_status} />
                        </td>
                        <td>
                          <StatusBadge status={r.claude_status} />
                        </td>
                        <td>
                          {r.source_counts?.sales_in_period ?? 0} /{' '}
                          {r.source_counts?.delivery_in_period ?? 0} /{' '}
                          {r.source_counts?.people_in_period ?? 0}
                        </td>
                        <td style={{ color: r.error_message ? 'var(--red)' : 'var(--text-muted)' }}>
                          {r.error_message || 'Clean run'}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </section>
        </>
      )}
    </div>
  );
}
