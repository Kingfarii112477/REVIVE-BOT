import { Badge, Confidence } from './ui.jsx';

const Fact = ({ k, children }) => (
  <div className="ai-fact"><div className="k">{k}</div><div>{children || <span className="faint">—</span>}</div></div>
);

/** Fields a reviewed AI analysis fills in. Uncertain facts come back empty from the server. */
export function applySuggestion(product, result, { copyOnly = false, keepFilled = false } = {}) {
  const s = result.suggested;
  const next = { ...product };
  const fill = (k) => { if (s[k] !== null && s[k] !== undefined && s[k] !== '') next[k] = s[k]; };
  if (!copyOnly) {
    // On an existing product the owner's own name, brand etc. win; the AI only fills the gaps.
    ['name', 'brand', 'model', 'category', 'shoe_type', 'gender', 'color', 'material', 'condition_notes']
      .filter((k) => !keepFilled || product[k] === undefined || product[k] === null || String(product[k]).trim() === '')
      .forEach(fill);
  }
  fill('description');
  if (s.selling_points?.length) next.selling_points = s.selling_points;
  if (s.tags?.length) next.tags = s.tags;
  next.content = { ...(product.content || {}), ...Object.fromEntries(Object.entries(s.content || {}).filter(([, v]) => v && (!Array.isArray(v) || v.length))) };
  next.ai_analysis = { ...result.analysis, warnings: result.warnings, model: result.model, analyzed_at: result.analyzed_at };
  return next;
}

/** Shows what the AI saw, with confidence and warnings, for the owner to review before applying. */
export function AiSuggestion({ result, onApply, onApplyCopy, onDismiss, compact }) {
  const a = result.analysis;
  return (
    <div className="ai-panel stack">
      <div className="spread">
        <h3>✨ AI photo analysis</h3>
        {onDismiss && <button className="btn ghost sm" onClick={onDismiss}>Dismiss</button>}
      </div>
      {result.warnings?.length > 0 && (
        <div className="alert warn"><strong>Check before saving:</strong>
          <ul className="tight">{result.warnings.map((w) => <li key={w}>{w}</li>)}</ul>
        </div>
      )}
      <div><div className="faint small">Suggested title</div><strong>{a.title || '—'}</strong></div>
      <div className="ai-facts">
        <Fact k="Brand">{a.brand.value && <>{a.brand.value} <Confidence level={a.brand.confidence} /></>}{!a.brand.value && <span className="faint">Not visible</span>}
          {a.brand.evidence && <div className="faint small">{a.brand.evidence}</div>}</Fact>
        <Fact k="Model">{a.model.value ? <>{a.model.value} <Confidence level={a.model.confidence} /></> : <span className="faint">Not visible</span>}</Fact>
        <Fact k="Type / category">{[a.shoe_type, a.category].filter(Boolean).join(' · ')}</Fact>
        <Fact k="Colours">{[a.primary_color, ...a.colors.filter((c) => c !== a.primary_color)].filter(Boolean).join(', ')}</Fact>
        <Fact k="Material (visual guess)">{a.material.value ? <>{a.material.value} <Confidence level={a.material.confidence} /></> : <span className="faint">Can't tell</span>}</Fact>
        <Fact k="Style">{a.style}</Fact>
        <Fact k="For">{a.gender_suggestion !== 'unknown' ? a.gender_suggestion : ''}</Fact>
        <Fact k="Condition">{a.condition.summary} <Badge tone="gray" plain>{a.condition.suggested_grade}</Badge></Fact>
      </div>
      {a.condition.defects.length > 0 && (
        <div><div className="faint small">Visible defects</div><div className="chips">{a.condition.defects.map((d) => <span key={d} className="chip">⚠ {d}</span>)}</div></div>
      )}
      {!compact && (
        <>
          {a.design_features.length > 0 && <div><div className="faint small">Design & construction</div><div className="chips">{a.design_features.map((d) => <span key={d} className="chip">{d}</span>)}</div></div>}
          <div><div className="faint small">Selling points</div><ul className="tight">{a.selling_points.map((s) => <li key={s}>{s}</li>)}</ul></div>
          <div><div className="faint small">Description</div><div className="copy-block">{a.description}</div></div>
          <div className="grid two">
            <div><div className="faint small">Short WhatsApp description</div><div className="copy-block">{a.short_description}</div></div>
            <div><div className="faint small">Marketing description</div><div className="copy-block">{a.marketing_description}</div></div>
            <div><div className="faint small">Retail selling copy</div><div className="copy-block">{a.retail_copy}</div></div>
            <div><div className="faint small">Wholesale selling copy</div><div className="copy-block">{a.wholesale_copy}</div></div>
          </div>
          {a.audience.length > 0 && <div><div className="faint small">Likely buyers</div><div className="chips">{a.audience.map((x) => <span key={x} className="chip">👥 {x}</span>)}</div></div>}
          <div><div className="faint small">Search tags & SEO keywords</div><div className="chips">{[...a.tags, ...a.keywords].map((x) => <span key={x} className="tag">{x}</span>)}</div></div>
        </>
      )}
      {a.uncertain_notes.length > 0 && (
        <div className="alert info"><strong>The AI is not sure about:</strong><ul className="tight">{a.uncertain_notes.map((n) => <li key={n}>{n}</li>)}</ul></div>
      )}
      {(onApply || onApplyCopy) && (
        <div className="row wrap">
          {onApply && <button className="btn primary" onClick={onApply}>Use these details</button>}
          {onApplyCopy && <button className="btn" onClick={onApplyCopy}>Use only the written copy</button>}
          <span className="faint small">Nothing is saved until you press Save.</span>
        </div>
      )}
    </div>
  );
}
