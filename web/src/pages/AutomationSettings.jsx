import { useState } from 'react';
import { ConfigHistory } from '../components/ConfigHistory.jsx';
import { useSettings } from '../lib/useSettings.js';
import { Field, PageHead, Spinner, Switch } from '../components/ui.jsx';

const KEYS = [
  'welcome_enabled', 'welcome_message', 'welcome_reply_1', 'welcome_reply_2', 'welcome_reply_3', 'handover_message', 'human_mode_auto_reply', 'handover_keywords', 'opt_out_keywords', 'owner_reply_pause_hours',
  'followup_enabled', 'followup_delay_hours', 'followup_max_count', 'followup_message', 'followup_template_name', 'followup_template_language',
  'order_update_notifications', 'order_update_template_name', 'order_update_template_language', 'admin_whatsapp_number', 'notify_admin_whatsapp',
  'wholesale_lot_info', 'wholesale_min_pairs', 'wholesale_max_pairs', 'low_stock_alerts', 'vip_enabled', 'vip_min_orders', 'vip_min_spend',
];
const list = (v) => v.split(',').map((x) => x.trim().toLowerCase()).filter(Boolean);

export default function AutomationSettings() {
  const s = useSettings(KEYS);
  const [history, setHistory] = useState(false);
  if (!s.loaded) return <Spinner />;
  const d = s.draft;
  return (
    <>
      <PageHead title="Automation settings" sub="Set once, used by all WhatsApp accounts. Every message still leaves from the number the customer wrote to.">
        <button className="btn" onClick={() => setHistory(true)}>Change history</button>
        <button className="btn primary" disabled={!s.dirty || s.saving} onClick={s.save}>{s.saving ? 'Saving…' : 'Save changes'}</button>
      </PageHead>
      {history && <ConfigHistory onClose={() => setHistory(false)} />}
      <div className="stack">
        <div className="card stack">
          <h2>Welcome message</h2>
          <Switch checked={d.welcome_enabled} onChange={(v) => s.set('welcome_enabled', v)} label="Send instantly to new customers" />
          <Field label="Message" hint={<button className="btn ghost sm" style={{ padding: 0 }} onClick={() => s.reset('welcome_message')}>Reset to default</button>}>
            <textarea className="textarea" rows={12} value={d.welcome_message} onChange={(e) => s.set('welcome_message', e.target.value)} />
          </Field>
          {[1, 2, 3].map((n) => (
            <Field key={n} label={`Reply when the customer answers ${n}`} hint={n === 1 ? 'Sent word for word when the customer answers the welcome message with this number. Leave empty to let the AI answer.' : undefined}>
              <textarea className="textarea" rows={n === 1 ? 12 : n === 2 ? 6 : 2} value={d[`welcome_reply_${n}`]} onChange={(e) => s.set(`welcome_reply_${n}`, e.target.value)} />
            </Field>
          ))}
        </div>

        <div className="card stack">
          <h2>Wholesale</h2>
          <p className="faint small">Upload the lot videos on the Wholesale leads page. The two token amounts are in Payment &amp; order settings.</p>
          <Field label="What is in the lot" hint="The AI tells wholesale buyers this as a fact, so keep it true.">
            <textarea className="textarea" rows={3} value={d.wholesale_lot_info} onChange={(e) => s.set('wholesale_lot_info', e.target.value)} />
          </Field>
          <div className="form-grid">
            <Field label="Smallest order (pairs)"><input className="input" type="number" min="1" value={d.wholesale_min_pairs} onChange={(e) => s.set('wholesale_min_pairs', Number(e.target.value))} /></Field>
            <Field label="Largest order the AI handles (pairs)" hint="Bigger enquiries go to your team."><input className="input" type="number" min="1" value={d.wholesale_max_pairs} onChange={(e) => s.set('wholesale_max_pairs', Number(e.target.value))} /></Field>
          </div>
        </div>

        <div className="card stack">
          <h2>Human handover</h2>
          <Field label="Message sent when a chat is handed to the team"><textarea className="textarea" rows={2} value={d.handover_message} onChange={(e) => s.set('handover_message', e.target.value)} /></Field>
          <Field label="Auto-reply while a human is handling the chat (optional)" hint="Leave empty to stay silent until your team replies."><textarea className="textarea" rows={2} value={d.human_mode_auto_reply} onChange={(e) => s.set('human_mode_auto_reply', e.target.value)} /></Field>
          <Field label="Pause the AI after you reply from the WhatsApp Business app (hours)" hint="When you answer a customer from your phone, the AI stops replying to that chat. It takes over again after this many hours without a reply from you. 0 keeps it paused until you resume it here.">
            <input className="input" type="number" min="0" max="72" value={d.owner_reply_pause_hours} onChange={(e) => s.set('owner_reply_pause_hours', Number(e.target.value))} />
          </Field>
          <Field label="Keywords that request a human" hint="Comma separated. The AI also detects complaints, refunds and payment checks on its own.">
            <input className="input" value={d.handover_keywords.join(', ')} onChange={(e) => s.set('handover_keywords', list(e.target.value))} />
          </Field>
          <Field label="Opt-out keywords (exact message)" hint="Customer is unsubscribed from follow-ups. START re-subscribes.">
            <input className="input" value={d.opt_out_keywords.join(', ')} onChange={(e) => s.set('opt_out_keywords', list(e.target.value))} />
          </Field>
          <div className="form-grid">
            <Field label="Admin WhatsApp number" hint="For handover / lead alerts. Free-form alerts only arrive if this number messaged the business in the last 24h.">
              <input className="input" placeholder="03XX XXXXXXX" value={d.admin_whatsapp_number} onChange={(e) => s.set('admin_whatsapp_number', e.target.value)} />
            </Field>
            <Field label="Alerts"><Switch checked={d.notify_admin_whatsapp} onChange={(v) => s.set('notify_admin_whatsapp', v)} label="Send alerts to admin WhatsApp" /></Field>
          </div>
        </div>

        <div className="card stack">
          <h2>Abandoned inquiry follow-up</h2>
          <Switch checked={d.followup_enabled} onChange={(v) => s.set('followup_enabled', v)} label="Follow up with customers who went quiet without ordering" />
          <div className="form-grid">
            <Field label="Wait (hours)" hint="1–23, so it lands inside the 24h window"><input className="input" type="number" min="1" max="23" value={d.followup_delay_hours} onChange={(e) => s.set('followup_delay_hours', Number(e.target.value))} /></Field>
            <Field label="Max follow-ups per inquiry"><input className="input" type="number" min="0" max="3" value={d.followup_max_count} onChange={(e) => s.set('followup_max_count', Number(e.target.value))} /></Field>
          </div>
          <Field label="Follow-up message (inside 24h window)"><textarea className="textarea" rows={3} value={d.followup_message} onChange={(e) => s.set('followup_message', e.target.value)} /></Field>
          <div className="form-grid">
            <Field label="Approved template for outside 24h (optional)" hint="Template name from WhatsApp Manager. {{1}} = customer name."><input className="input mono" value={d.followup_template_name} onChange={(e) => s.set('followup_template_name', e.target.value.trim())} /></Field>
            <Field label="Template language"><input className="input mono" value={d.followup_template_language} onChange={(e) => s.set('followup_template_language', e.target.value.trim())} /></Field>
          </div>
          <p className="faint small">Opted-out customers and chats in human mode never receive follow-ups.</p>
        </div>

        <div className="card stack">
          <h2>Stock and VIP customers</h2>
          <Switch checked={d.low_stock_alerts} onChange={(v) => s.set('low_stock_alerts', v)} label="Tell the team when a product runs low or sells out" />
          <Switch checked={d.vip_enabled} onChange={(v) => s.set('vip_enabled', v)} label="Tag good customers as VIP automatically" />
          {d.vip_enabled && (
            <div className="form-grid">
              <Field label="Confirmed orders" hint="VIP after this many orders…"><input className="input" type="number" min="1" value={d.vip_min_orders} onChange={(e) => s.set('vip_min_orders', Number(e.target.value))} /></Field>
              <Field label="Total spent (PKR)" hint="…or after spending this much"><input className="input" type="number" min="0" value={d.vip_min_spend} onChange={(e) => s.set('vip_min_spend', Number(e.target.value))} /></Field>
            </div>
          )}
        </div>

        <div className="card stack">
          <h2>Order status updates</h2>
          <Switch checked={d.order_update_notifications} onChange={(v) => s.set('order_update_notifications', v)} label="Notify customers when order status changes" />
          <div className="form-grid">
            <Field label="Template for outside 24h (optional)" hint="Utility template with {{1}} name, {{2}} order number, {{3}} status."><input className="input mono" value={d.order_update_template_name} onChange={(e) => s.set('order_update_template_name', e.target.value.trim())} /></Field>
            <Field label="Template language"><input className="input mono" value={d.order_update_template_language} onChange={(e) => s.set('order_update_template_language', e.target.value.trim())} /></Field>
          </div>
        </div>
      </div>
    </>
  );
}
