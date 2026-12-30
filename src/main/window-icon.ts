import { app } from 'electron';
import Vibrant from 'node-vibrant';

interface WindowIcon { icon: Uint8Array; background: string; }
const cache = new Map<string, Promise<WindowIcon>>();
const LIMIT = 128;
export function loadWindowIcon(path: string): Promise<WindowIcon> {
  if (!path) return Promise.resolve({ icon: new Uint8Array(), background: '#555555' });
  const key = path.toLowerCase();
  if (cache.has(key)) return cache.get(key);
  const result = Promise.resolve().then(() => app.getFileIcon(path, { size: 'small' })).then(async image => {
    const icon = image.toPNG();
    let background = '#555555';
    try { const palette = await Vibrant.from(icon).getPalette(); background = palette.Vibrant?.hex || background; }
    catch (error) { console.warn('Cannot read icon palette:', error); }
    return { icon, background };
  }).catch(error => { if (cache.get(key) === result) cache.delete(key); throw error; });
  cache.set(key, result);
  if (cache.size > LIMIT) cache.delete(cache.keys().next().value);
  return result;
}
