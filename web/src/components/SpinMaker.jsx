import { useEffect, useRef, useState } from 'react';
import { api } from '../lib/api.js';
import { cropOf, FRAMES, stepTimes } from '../lib/spin.js';
import { Field, Progress, Switch, useToast } from './ui.jsx';

/** What the customer will see: drag to turn. `paint(ctx, step, width, height)` draws one step. */
function Turntable({ paint, ratio, label }) {
  const canvas = useRef(null);
  const [step, setStep] = useState(0);
  const drag = useRef(null);
  const width = 480;
  const height = Math.round(width / ratio);
  useEffect(() => { paint(canvas.current.getContext('2d'), step, width, height); }, [paint, step, height]);
  const turn = (by) => setStep((s) => (((s + by) % FRAMES) + FRAMES) % FRAMES);
  return (
    <canvas ref={canvas} className="turntable" width={width} height={height} tabIndex={0} role="slider" aria-label={label}
      aria-valuemin={0} aria-valuemax={359} aria-valuenow={Math.round((step / FRAMES) * 360)}
      onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); drag.current = { x: e.clientX, rest: 0 }; }}
      onPointerMove={(e) => {
        const d = drag.current;
        if (!d) return;
        const by = d.rest + ((e.clientX - d.x) / e.currentTarget.clientWidth) * 0.8 * FRAMES;
        const whole = Math.trunc(by);
        drag.current = { x: e.clientX, rest: by - whole };
        if (whole) turn(whole);
      }}
      onPointerUp={() => { drag.current = null; }} onPointerCancel={() => { drag.current = null; }}
      onKeyDown={(e) => {
        const by = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1 }[e.key];
        if (by) { e.preventDefault(); turn(by); }
      }} />
  );
}

const seconds = (v) => `${v.toFixed(1)} s`;
const nearest = (looks, time) => looks.reduce((a, b) => (Math.abs(b.time - time) < Math.abs(a.time - time) ? b : a));

/** 360° view of a pair for the online shop, made on this device from a video in which the pair turns once. */
export function SpinMaker({ product, onSaved }) {
  const toast = useToast();
  const [video, setVideo] = useState(null);
  const [pick, setPick] = useState(null);
  const [work, setWork] = useState(null);
  const [saved, setSaved] = useState(null);
  const open = useRef(null);
  const alive = useRef(true);
  const spin = product.spin;

  const close = () => { open.current?.close(); open.current = null; setVideo(null); };
  useEffect(() => { alive.current = true; return () => { alive.current = false; open.current?.close(); }; }, []);
  useEffect(() => {
    setSaved(null);
    if (!spin) return undefined;
    const im = new Image();
    im.onload = () => setSaved(im);
    im.src = spin.url;
    return () => { im.onload = null; };
  }, [spin?.url]); // eslint-disable-line react-hooks/exhaustive-deps

  const choose = async (file) => {
    if (!file) return;
    close();
    setWork({ label: 'Reading the video on this device', value: 0 });
    try {
      const { readTurnVideo } = await import('../lib/spinVideo.js');
      const v = await readTurnVideo(file, (value) => alive.current && setWork({ label: 'Reading the video on this device', value }));
      if (!alive.current) { v.close(); return; }
      open.current = v;
      setPick({ start: v.turn.start, end: v.turn.end, reverse: false, at: 0.5 });
      setVideo(v);
    } catch (e) {
      toast(e.message, 'err');
    } finally {
      setWork(null);
    }
  };
  const save = async () => {
    try {
      setWork({ label: 'Making the 360° view', value: 0 });
      const { makeSpinPicture } = await import('../lib/spinVideo.js');
      const made = await makeSpinPicture(video, pick, (value) => alive.current && setWork({ label: 'Making the 360° view', value }));
      setWork({ label: 'Uploading', value: 1 });
      const form = new FormData();
      for (const k of ['frames', 'cols', 'width', 'height']) form.append(k, made[k]);
      form.append('file', made.file);
      onSaved(await api.upload(`/products/${product.id}/spin`, form));
      close();
      toast('360° view saved. Customers see it in the shop within about 2 minutes.');
    } catch (e) {
      toast(e.message, 'err');
    } finally {
      setWork(null);
    }
  };
  const remove = async () => {
    if (!confirm('Delete the 360° view of this pair?')) return;
    try {
      onSaved(await api.del(`/products/${product.id}/spin`));
      toast('360° view deleted');
    } catch (e) {
      toast(e.message, 'err');
    }
  };

  const crop = video && cropOf(video.width, video.height, pick.at);
  const cut = crop && (crop.width < video.width || crop.height < video.height);
  const paintVideo = (ctx, step, w, h) => {
    const look = nearest(video.looks, stepTimes(pick.start, pick.end, pick.reverse)[step]).canvas;
    const s = look.width / video.width;
    ctx.drawImage(look, crop.left * s, crop.top * s, crop.width * s, crop.height * s, 0, 0, w, h);
  };
  const paintSaved = (ctx, step, w, h) => {
    const i = Math.floor((step / FRAMES) * spin.frames);
    ctx.drawImage(saved, (i % spin.cols) * spin.width, Math.floor(i / spin.cols) * spin.height, spin.width, spin.height, 0, 0, w, h);
  };
  const upload = (label, cls = '') => (
    <label className={`btn ${cls} ${work ? 'disabled' : ''}`}>{label}
      <input type="file" accept="video/*,.mp4,.mov,.webm,.m4v" hidden disabled={!!work} onChange={(e) => { choose(e.target.files[0]); e.target.value = ''; }} />
    </label>
  );

  return (
    <div className="stack">
      <h3 style={{ marginTop: 8 }}>360° view <span className="faint small">customers turn the pair with a finger in the online shop</span></h3>
      {video ? (
        <div className="spin-make">
          <Turntable paint={paintVideo} ratio={crop.width / crop.height} label="Preview, drag to turn" />
          <div className="stack">
            <p className={`alert ${video.turn.found ? 'info' : 'warn'}`}>{video.turn.found
              ? 'One full turn was found. Drag the picture to check it.'
              : 'No full turn was found. Move “End” until the pair looks the same as at the start.'}</p>
            <Field label={`Start: ${seconds(pick.start - video.first)}`}>
              <input type="range" min={video.first} max={video.end} step="0.1" value={pick.start} onChange={(e) => setPick({ ...pick, start: Math.min(Number(e.target.value), pick.end - 1) })} />
            </Field>
            <Field label={`End: ${seconds(pick.end - video.first)}`}>
              <input type="range" min={video.first} max={video.end} step="0.1" value={pick.end} onChange={(e) => setPick({ ...pick, end: Math.max(Number(e.target.value), pick.start + 1) })} />
            </Field>
            {cut && (
              <Field label={crop.height < video.height ? 'Move the picture up or down' : 'Move the picture left or right'}>
                <input type="range" min="0" max="1" step="0.02" value={pick.at} onChange={(e) => setPick({ ...pick, at: Number(e.target.value) })} />
              </Field>
            )}
            <Switch checked={pick.reverse} onChange={(reverse) => setPick({ ...pick, reverse })} label="It turns the wrong way when I drag" />
            {work ? <Progress value={work.value} label={work.label} /> : (
              <div className="row wrap"><button className="btn primary" onClick={save}>Save 360° view</button><button className="btn" onClick={close}>Cancel</button></div>
            )}
          </div>
        </div>
      ) : (
        <>
          {spin && saved && <div className="spin-make"><Turntable paint={paintSaved} ratio={spin.width / spin.height} label="360° view, drag to turn" /></div>}
          {work ? <Progress value={work.value} label={work.label} /> : (
            <div className="row wrap">
              {upload(spin ? '🔄 Replace with a new video' : '🔄 Make from a video')}
              {spin && <button className="btn danger" onClick={remove}>Delete</button>}
            </div>
          )}
        </>
      )}
      <p className="faint small">Put the pair on a turning plate with a plain background. Keep the phone still, on a stand, with the whole pair in the middle. Record one full turn of 15 to 20 seconds.</p>
    </div>
  );
}
