import { useEffect, useState, useSyncExternalStore } from 'react';
import { createDirector, type Act, type Director } from '../../../lib/bots/office/director';

/** El director de gestos de esta Oficina. Parado con la ventana en segundo plano (`data-away`) o sin movimiento. */
export function useDirector(still: boolean): [Director, Readonly<Record<string, Act>>] {
  const [director] = useState(createDirector);
  useEffect(() => {
    const root = document.documentElement;
    const follow = () => director.run(!still && !root.hasAttribute('data-away'));
    follow();
    const observer = new MutationObserver(follow);
    observer.observe(root, { attributes: true, attributeFilter: ['data-away'] });
    return () => { observer.disconnect(); director.run(false); };
  }, [director, still]);
  return [director, useSyncExternalStore(director.subscribe, director.acts, director.acts)];
}
