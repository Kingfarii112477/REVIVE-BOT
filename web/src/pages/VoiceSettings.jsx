import { useEffect, useState } from 'react';
import { api } from '../lib/api.js';
import { useApi } from '../lib/hooks.js';
import { useCan } from '../lib/admin.js';
import { useSettings } from '../lib/useSettings.js';
import { dateTime, LANGUAGE_NAMES } from '../lib/format.js';
import { Badge, ErrorBox, Field, PageHead, Segmented, Spinner, Switch, useToast } from '../components/ui.jsx';

const KEYS = ['voice_enabled', 'voice_transcribe_incoming', 'voice_reply_mode', 'voice_reply_when', 'voice_gender', 'voice_name', 'voice_uplift_voice',
  'voice_language_mode', 'voice_preferred_language', 'voice_accent', 'voice_speed', 'voice_pitch', 'voice_style', 'voice_response_length',
  'voice_tts_model', 'voice_stt_model'];

export default function VoiceSettings() {
  const s = useSettings(KEYS);
  const voice = useApi('/voice');
  const canEdit = useCan('voice_settings');
  if (voice.error) return <ErrorBox error={voice.error} />;
  if (!s.loaded || !voice.data) return <Spinner />;
  const d = s.draft;
  const v = voice.data;
  const set = (k) => (val) => s.set(k, val);
  const save = async () => { await s.save(); voice.reload(); };
  const ready = (code) => readiness(v, code).ready;
  const readyList = v.languages.filter((l) => ready(l.code));

  return (
    <>
      <PageHead title="Voice agent" sub="A customer's voice note is answered with a voice note in the same WhatsApp chat.">
        {canEdit && <button className="btn primary" disabled={!s.dirty || s.saving} onClick={save}>{s.saving ? 'Saving…' : 'Save changes'}</button>}
      </PageHead>
      <div className="stack">
        <div className="card">
          <div className="row wrap">
            <Badge tone={v.gemini_configured ? 'good' : 'bad'}>{v.gemini_configured ? 'Gemini connected' : 'Gemini key missing'}</Badge>
            <Badge tone={v.uplift.configured ? 'good' : 'gray'}>{v.uplift.configured ? 'Uplift AI key set' : 'Uplift AI key not set'}</Badge>
            <Badge tone={v.whatsapp_configured ? 'good' : 'bad'}>{v.whatsapp_configured ? 'WhatsApp connected' : 'WhatsApp not configured'}</Badge>
            <Badge tone={v.encoder?.ok ? 'good' : 'bad'}>{v.encoder?.ok ? `Voice-note encoder: ${v.encoder.engine}` : `Voice-note encoder unavailable: ${v.encoder?.error}`}</Badge>
            <span className="faint small">Speech: {v.speech_models.join(' → ')} · Transcription: {v.stt_model}</span>
          </div>
          <p className="faint small" style={{ marginTop: 8 }}>
            Payment details, order summaries and confirmations always go as text. Orders and payments are never confirmed from a voice note.
            Urdu (also for Roman Urdu speakers) and English are ready. Other languages are spoken only after they pass the test below.
            Every price and size is checked in the finished voice note; if no voice says it correctly, the customer gets the text.
          </p>
        </div>

        {!canEdit && <div className="alert info">You can view these settings. Changing them needs the “voice settings” permission.</div>}
        <fieldset disabled={!canEdit} className="stack" style={{ border: 0, padding: 0, margin: 0 }}>
          <div className="card stack">
            <h2>Voice notes</h2>
            <Switch checked={d.voice_transcribe_incoming} onChange={set('voice_transcribe_incoming')} label="Transcribe customer voice notes (the AI reads them like text)" />
            <Switch checked={d.voice_enabled} onChange={set('voice_enabled')} label="Send voice replies" />
            <div className="form-grid wide">
              <Field label="Reply as">
                <Segmented value={d.voice_reply_mode} onChange={set('voice_reply_mode')}
                  options={[{ value: 'text', label: 'Text only' }, { value: 'voice', label: 'Voice only' }, { value: 'text_voice', label: 'Text + Voice' }]} />
              </Field>
              <Field label="Send voice" hint="Typed messages are normally answered in text.">
                <Segmented value={d.voice_reply_when} onChange={set('voice_reply_when')}
                  options={[{ value: 'customer_voice', label: 'When the customer sends voice' }, { value: 'always', label: 'Always' }]} />
              </Field>
              <Field label="Reply length" hint="For answers to typed messages. A voice note always gets a voice note, except very long answers.">
                <Segmented value={d.voice_response_length} onChange={set('voice_response_length')}
                  options={[{ value: 'short', label: 'Short (≈20 s)' }, { value: 'medium', label: 'Medium (≈40 s)' }]} />
              </Field>
            </div>
            {d.voice_enabled && readyList.length === 0 && (
              <div className="alert warn">No language has passed the voice test yet, so no voice replies will be sent. Save, then run Test voice below.</div>
            )}
          </div>

          <div className="card stack">
            <h2>Voice</h2>
            <div className="form-grid wide">
              <Field label="Voice gender">
                <Segmented value={d.voice_gender} onChange={(g) => { s.set('voice_gender', g); s.set('voice_name', ''); if (d.voice_uplift_voice !== 'off') s.set('voice_uplift_voice', ''); }}
                  options={[{ value: 'female', label: 'Female' }, { value: 'male', label: 'Male' }]} />
              </Field>
              {v.uplift.configured && (
                <Field label="Urdu voice (Uplift AI)" hint="Speaks the Urdu voice notes. If it cannot, Gemini takes over by itself.">
                  <select className="select" value={d.voice_uplift_voice} onChange={(e) => s.set('voice_uplift_voice', e.target.value)}>
                    {v.uplift.voices[d.voice_gender].map((o, i) => <option key={o.id} value={i ? o.id : ''}>{o.name} ({o.about}){i ? '' : ' · default'}</option>)}
                    <option value="off">Off: Gemini speaks Urdu too</option>
                  </select>
                </Field>
              )}
              <Field label={v.uplift.configured ? 'Voice for English and backup (Gemini)' : 'Voice'} hint="Gemini's built-in synthetic voices. They do not imitate real people.">
                <select className="select" value={d.voice_name} onChange={(e) => s.set('voice_name', e.target.value)}>
                  <option value="">Default ({d.voice_gender === 'male' ? 'Charon' : 'Kore'})</option>
                  {v.voices[d.voice_gender].map((n) => <option key={n} value={n}>{n}</option>)}
                </select>
              </Field>
              <Field label="Language" hint="Auto answers in the language the customer used.">
                <Segmented value={d.voice_language_mode} onChange={set('voice_language_mode')}
                  options={[{ value: 'auto', label: "Customer's language" }, { value: 'fixed', label: 'Always one language' }]} />
              </Field>
              <Field label={d.voice_language_mode === 'fixed' ? 'Voice language' : 'Fallback language'}>
                <select className="select" value={d.voice_preferred_language} onChange={(e) => s.set('voice_preferred_language', e.target.value)}>
                  {v.languages.map((l) => <option key={l.code} value={l.code}>{l.name}{ready(l.code) ? '' : ' (not tested)'}</option>)}
                </select>
              </Field>
              <Field label="Accent style" hint={`An instruction to the Gemini voice, not a separate voice.${v.uplift.configured ? ' Accent, style, speed and pitch do not change the Uplift voice.' : ' Listen to the test to judge it.'}`}>
                <Segmented value={d.voice_accent} onChange={set('voice_accent')} options={[{ value: 'pakistani', label: 'Pakistani' }, { value: 'neutral', label: 'Neutral' }]} />
              </Field>
              <Field label="Speaking style">
                <Segmented value={d.voice_style} onChange={set('voice_style')}
                  options={[{ value: 'conversational', label: 'Natural' }, { value: 'clear', label: 'Clear' }, { value: 'expressive', label: 'Expressive' }]} />
              </Field>
              <Field label="Speed">
                <Segmented value={d.voice_speed} onChange={set('voice_speed')} options={[{ value: 'slow', label: 'Slow' }, { value: 'normal', label: 'Normal' }, { value: 'fast', label: 'Fast' }]} />
              </Field>
              <Field label="Pitch">
                <Segmented value={d.voice_pitch} onChange={set('voice_pitch')} options={[{ value: 'low', label: 'Low' }, { value: 'medium', label: 'Medium' }, { value: 'high', label: 'High' }]} />
              </Field>
            </div>
            <details>
              <summary className="small muted" style={{ cursor: 'pointer' }}>Models (advanced)</summary>
              <div className="form-grid" style={{ marginTop: 8 }}>
                <Field label="Speech model" hint="Empty = server default. A model entered here speaks first.">
                  <input className="input mono" value={d.voice_tts_model} onChange={(e) => s.set('voice_tts_model', e.target.value.trim())} placeholder={v.speech_models[0]} />
                </Field>
                <Field label="Transcription model" hint="Empty = server default.">
                  <input className="input mono" value={d.voice_stt_model} onChange={(e) => s.set('voice_stt_model', e.target.value.trim())} placeholder={v.stt_model} />
                </Field>
              </div>
            </details>
          </div>
        </fieldset>

        <LanguageTests v={v} dirty={s.dirty} canEdit={canEdit} onTested={voice.reload} />
      </div>
    </>
  );
}

function readiness(v, code) {
  const test = v.tests[code];
  if (v.ready_languages.includes(code)) return { ready: true, tone: 'good', label: 'Ready for voice replies' };
  if (!test) return { ready: false, tone: 'gray', label: 'Not tested' };
  if (test.status === 'passed' && !v.speech_models.includes(test.tts_model)) return { ready: false, tone: 'warn', label: 'Passed with another model — test again' };
  if (test.status === 'passed') return { ready: true, tone: 'good', label: 'Ready for voice replies' };
  if (test.status === 'partial') return { ready: false, tone: 'warn', label: 'Partly understood — not used' };
  return { ready: false, tone: 'bad', label: 'Failed — not used' };
}

function LanguageTests({ v, dirty, canEdit, onTested }) {
  return (
    <div className="card">
      <h2>Test voice per language</h2>
      <p className="faint small" style={{ margin: '4px 0 8px' }}>
        Each test speaks a sentence with your saved voice, turns it into a WhatsApp voice note, transcribes it again and compares.
        Play it and judge the accent yourself. Languages other than Urdu and English are used only when the test passes.
      </p>
      {dirty && <div className="alert info" style={{ marginBottom: 8 }}>Save your changes first — tests use the saved voice settings.</div>}
      {v.languages.map((l) => <LangRow key={l.code} v={v} lang={l} test={v.tests[l.code]} disabled={dirty || !canEdit || !v.gemini_configured} onTested={onTested} />)}
      <p className="faint small" style={{ marginTop: 8 }}>
        Transcription of customer voice notes works for more languages than speech. Customers who write in Roman Urdu are answered in Urdu speech.
      </p>
    </div>
  );
}

function LangRow({ v, lang, test, disabled, onTested }) {
  const toast = useToast();
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [audio, setAudio] = useState(null);
  const [failed, setFailed] = useState([]);
  const r = readiness(v, lang.code);
  const needsText = !lang.sample;
  useEffect(() => () => { if (audio) URL.revokeObjectURL(audio); }, [audio]);
  const run = async () => {
    setBusy(true);
    try {
      const res = await api.post('/voice/test', { language: lang.code, ...(text.trim() ? { text: text.trim() } : {}) });
      setFailed(res.failed_models || []);
      if (res.audio_wav_base64) {
        // A blob: URL (allowed by the page's security policy, unlike data: audio).
        const bytes = Uint8Array.from(atob(res.audio_wav_base64), (ch) => ch.charCodeAt(0));
        setAudio(URL.createObjectURL(new Blob([bytes], { type: 'audio/wav' })));
      }
      toast(`${lang.name}: ${res.status}${res.error ? ` (${res.error})` : ''}`, res.status === 'passed' ? 'ok' : 'err');
      onTested();
    } catch (e) {
      toast(e.message, 'err');
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="lang-row">
      <div>
        <strong>{lang.name}</strong> <span className="muted">{lang.native !== lang.name ? lang.native : ''}</span>
        <div><Badge tone={r.tone} plain>{r.label}</Badge></div>
      </div>
      <div className="small">
        {test ? (
          <>
            <div>{test.similarity != null ? `Match ${Math.round(Number(test.similarity) * 100)}%` : '—'}{test.detected_language ? ` · heard as ${LANGUAGE_NAMES[test.detected_language] || test.detected_language}` : ''}</div>
            <div className="faint">{dateTime(test.tested_at)} · {test.voice_name} · {test.tts_model || '—'}</div>
          </>
        ) : <span className="faint">—</span>}
      </div>
      <div className="small lang-detail">
        {needsText && <input className="input" placeholder={`Sentence written by a native ${lang.name} speaker`} value={text} onChange={(e) => setText(e.target.value)} />}
        {!needsText && <div className="faint" dir="auto">“{test?.sample_text || lang.sample}”</div>}
        {test?.transcript && <div dir="auto">Heard: “{test.transcript}”</div>}
        {test?.error && <div style={{ color: 'var(--t-bad)' }}>{test.error}</div>}
        {failed.map((f) => <div key={f.model} style={{ color: 'var(--t-bad)' }}>{f.model} could not speak: {f.error}</div>)}
        {audio && <audio controls src={audio} />}
      </div>
      <button className="btn sm" disabled={disabled || busy || (needsText && !text.trim())} onClick={run}>{busy ? 'Testing…' : 'Test voice'}</button>
    </div>
  );
}
