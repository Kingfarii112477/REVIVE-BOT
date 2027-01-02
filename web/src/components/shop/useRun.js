import { useToast } from '../ui.jsx';

/** One change on the server: what it answers is shown, then the list is read again. Gives back the answer, or null when it failed. */
export function useRun(reload) {
  const toast = useToast();
  return async (work, done) => {
    try {
      const answer = await work();
      if (done) toast(done);
      await reload?.();
      return answer ?? true;
    } catch (e) {
      toast(e.message, 'err');
      return null;
    }
  };
}
