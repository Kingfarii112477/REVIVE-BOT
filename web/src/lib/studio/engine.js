/** The studio worker as a function: one photo at a time, because phones do not have the memory for more. */
export function createEngine(onLoading) {
  let worker;
  let last = Promise.resolve();
  const once = (job, onStart) => new Promise((resolve, reject) => {
    worker ??= new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
    const fail = (message, fatal) => { onLoading(null); reject(Object.assign(new Error(message), { fatal })); };
    worker.onmessage = ({ data }) => {
      if (data.type === 'loading') onLoading(data.value);
      else if (data.type === 'started') { onLoading(null); onStart?.(); }
      else if (data.type === 'done') resolve(data);
      else fail(data.error, data.fatal);
    };
    worker.onerror = () => {
      worker.terminate();
      worker = null;
      fail('The browser ran out of memory on this photo. Close other tabs and try again.');
    };
    worker.postMessage(job);
  });
  return {
    run(job, onStart) {
      const next = last.then(() => once(job, onStart));
      last = next.catch(() => {});
      return next;
    },
    stop() { worker?.terminate(); worker = null; },
  };
}
