import { useSettings } from '../lib/useSettings.js';
import { Field, PageHead, Spinner, Switch } from '../components/ui.jsx';

// Must match TEXT_MAX.ai_extra_instructions in server/src/services/settings.js.
const EXTRA_MAX = 20000;
const KEYS = ['ai_enabled', 'ai_model', 'ai_temperature', 'business_info', 'delivery_info', 'bank_details', 'ai_extra_instructions'];

export default function AISettings() {
  const s = useSettings(KEYS);
  if (!s.loaded) return <Spinner />;
  const d = s.draft;
  const extraLen = (d.ai_extra_instructions || '').length;
  return (
    <>
      <PageHead title="AI configuration" sub="How the Gemini sales agent behaves. Product facts always come from your inventory, never from these texts.">
        <button className="btn primary" disabled={!s.dirty || s.saving} onClick={s.save}>{s.saving ? 'Saving…' : 'Save changes'}</button>
      </PageHead>
      <div className="stack">
        <div className="card stack">
          <Switch checked={d.ai_enabled} onChange={(v) => s.set('ai_enabled', v)} label={d.ai_enabled ? 'AI replies are ON' : 'AI replies are OFF (messages wait for your team)'} />
          <div className="form-grid">
            <Field label="Gemini model" hint={`Empty = server default (${s.envModel}). e.g. gemini-3.5-flash-lite`}>
              <input className="input mono" value={d.ai_model} onChange={(e) => s.set('ai_model', e.target.value.trim())} placeholder={s.envModel} />
            </Field>
            <Field label={`Creativity (temperature): ${d.ai_temperature}`} hint="Lower = more predictable. 0.4–0.7 recommended.">
              <input type="range" min="0" max="1.2" step="0.1" value={d.ai_temperature} onChange={(e) => s.set('ai_temperature', Number(e.target.value))} />
            </Field>
          </div>
        </div>
        <div className="card stack">
          <Field label="Business information" hint="What the AI knows about REVIVE PK.">
            <textarea className="textarea" rows={4} value={d.business_info} onChange={(e) => s.set('business_info', e.target.value)} />
          </Field>
          <Field label="Delivery information" hint="Do not promise exact dates; describe how delivery works.">
            <textarea className="textarea" rows={3} value={d.delivery_info} onChange={(e) => s.set('delivery_info', e.target.value)} />
          </Field>
          <Field label="Bank transfer details" hint="Sent automatically after a bank-transfer order is confirmed. Leave empty to have the team share them.">
            <textarea className="textarea" rows={3} placeholder={'Bank: …\nAccount title: …\nIBAN: …'} value={d.bank_details} onChange={(e) => s.set('bank_details', e.target.value)} />
          </Field>
          <Field
            label="Extra instructions for the AI"
            hint={
              <span className="spread">
                <span>e.g. current offers your team has approved, tone preferences, return policy.</span>
                <span className={extraLen > EXTRA_MAX * 0.95 ? 'text-warn' : ''}>{extraLen.toLocaleString()} / {EXTRA_MAX.toLocaleString()}</span>
              </span>
            }
          >
            <textarea className="textarea" rows={10} maxLength={EXTRA_MAX} value={d.ai_extra_instructions} onChange={(e) => s.set('ai_extra_instructions', e.target.value)} />
          </Field>
        </div>
        <div className="alert info">
          Built-in safety rules always apply: the AI never invents prices, sizes, stock, discounts or delivery dates; never marks payments as received;
          asks for confirmation before creating orders; and hands over to a human for complaints, refunds, payment checks and wholesale negotiations.
        </div>
      </div>
    </>
  );
}
