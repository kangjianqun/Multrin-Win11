import * as React from 'react';
import { observer } from 'mobx-react-lite';
import { createGlobalStyle, ThemeProvider } from 'styled-components';

import { Style } from '../../style';
import { StyledApp, TitleEditor, TitleInput, TitleActions, ActionButton } from './style';
import { ipcRenderer, desktop } from '~/renderer/desktop';
import store from '../../store';
import { QuickMenu } from '../QuickMenu';
import { recordShortcut } from '~/shared/utils/record-shortcut';

const GlobalStyle = createGlobalStyle`${Style}`;

export const App = observer(() => {
  const [editing, setEditing] = React.useState<false | 'title' | 'boss'>(false);
  const [draft, setDraft] = React.useState('');
  const [error, setError] = React.useState('');
  const recording = React.useRef(false);
  const pending = React.useRef(false);
  const generation = React.useRef(0);
  const cancelEdit = React.useCallback(() => {
    generation.current++; recording.current = false; setEditing(false);
  }, []);

  React.useEffect(() => {
    const captured = (event: any, result: any) => {
      if (!recording.current) return;
      if (result.cancel) cancelEdit();
      else if (result.error) { setDraft(''); setError(result.error); }
      else if (result.accelerator) { setDraft(result.accelerator); setError(''); }
    };
    ipcRenderer.on('boss-key-recording-result', captured);
    return () => ipcRenderer.removeListener('boss-key-recording-result', captured);
  }, [cancelEdit]);

  React.useEffect(() => {
    window.addEventListener('blur', cancelEdit);
    return () => window.removeEventListener('blur', cancelEdit);
  }, [cancelEdit]);

  React.useEffect(() => {
    if (editing !== 'boss') return undefined;
    return () => { recording.current = false;
      desktop.request({ action: 'end-recording' }).catch(() => {}); };
  }, [editing]);

  const beginBossEdit = async () => {
    if (pending.current) return;
    pending.current = true;
    const current = ++generation.current;
    // Listen before awaiting IPC so a fast first key is not discarded.
    recording.current = true;
    setDraft(''); setError(''); setEditing('boss');
    try {
      const result = await desktop.request({ action: 'begin-recording' });
      if (current !== generation.current) {
        await desktop.request({ action: 'end-recording' }); return;
      }
      if (!result.ok) { cancelEdit(); window.alert(result.error || '无法开始录制，请重试。'); return; }
    } catch (error) { cancelEdit(); window.alert(error.message); }
    finally { pending.current = false; }
  };

  const beginEdit = async () => {
    const current = ++generation.current;
    try {
      const title = await desktop.request({ action: 'get-title' });
      if (current !== generation.current) return;
      setDraft(title || 'Multrin'); setError(''); setEditing('title');
    } catch (error) { window.alert(error.message); }
  };

  const save = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!draft.trim() || pending.current) return;
    pending.current = true;
    const current = generation.current;
    try {
      const result = editing === 'boss'
        ? await desktop.request({ action: 'set-boss-key', value: draft.trim() })
        : await desktop.request({ action: 'set-title', value: draft.trim() });
      if (current !== generation.current) return;
      if (!result.ok) { setError(result.error || '设置失败，请重试。'); return; }
      setEditing(false);
    } catch (error) { setError(error.message); }
    finally { pending.current = false; }
  };

  return (
    <ThemeProvider theme={{ dark: store.settings.dark }}>
      <StyledApp>
        <GlobalStyle />
        {editing ? (
          <TitleEditor onSubmit={save} onKeyDown={(event: React.KeyboardEvent<HTMLFormElement>) => {
            if (event.key === 'Escape') {
              event.preventDefault();
              cancelEdit();
            } else if (event.key === 'Enter' && event.nativeEvent.isComposing) {
              event.preventDefault();
            }
          }}>
            <label htmlFor="window-title">{editing === 'boss' ? '老板键设置' : '修改窗口标题'}</label>
            {editing === 'boss' && <div style={{ fontSize: 12, marginBottom: 8 }}>
              当前：{(store.settings.bossKey || 'Control+L').replace('Control', 'Ctrl').replace('Super', 'Win')}。点击下方后按组合键，保存后生效；Esc 取消。
            </div>}
            <TitleInput id="window-title" autoFocus value={draft}
              readOnly={editing === 'boss'} placeholder={editing === 'boss' ? '请按下快捷键，例如 Ctrl+Alt+K 或 F8' : ''}
              onKeyDown={(event: React.KeyboardEvent<HTMLInputElement>) => {
                if (editing !== 'boss') return;
                event.preventDefault(); event.stopPropagation();
                if (event.key === 'Escape') { cancelEdit(); return; }
                const result = recordShortcut(event);
                if (result.error) { setDraft(''); setError(result.error); }
                else if (result.accelerator) { setDraft(result.accelerator); setError(''); }
              }}
              onChange={(event: React.ChangeEvent<HTMLInputElement>) => setDraft(event.currentTarget.value)}
              onFocus={(event: React.FocusEvent<HTMLInputElement>) => event.currentTarget.select()}
            />
            {error && <div role="alert" style={{ color: store.settings.dark ? '#ff9b9b' : '#b00020', fontSize: 12 }}>{error}</div>}
            <TitleActions>
              <ActionButton type="button" onClick={cancelEdit}>取消</ActionButton>
              <ActionButton type="submit" disabled={!draft.trim()}>保存</ActionButton>
            </TitleActions>
          </TitleEditor>
        ) : <QuickMenu onChangeTitleClick={beginEdit} onBossKeyClick={beginBossEdit} />}
      </StyledApp>
    </ThemeProvider>
  );
});
