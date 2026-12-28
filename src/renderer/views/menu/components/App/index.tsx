import * as React from 'react';
import { observer } from 'mobx-react-lite';
import { createGlobalStyle, ThemeProvider } from 'styled-components';

import { Style } from '../../style';
import { StyledApp, TitleEditor, TitleInput, TitleActions, ActionButton } from './style';
import { ipcRenderer } from 'electron';
import store from '../../store';
import { QuickMenu } from '../QuickMenu';
import { recordShortcut } from '~/shared/utils/record-shortcut';

const GlobalStyle = createGlobalStyle`${Style}`;

export const App = observer(() => {
  const [editing, setEditing] = React.useState<false | 'title' | 'boss'>(false);
  const [draft, setDraft] = React.useState('');
  const [error, setError] = React.useState('');
  const recording = React.useRef(false);

  React.useEffect(() => {
    const captured = (event: any, result: any) => {
      if (!recording.current) return;
      if (result.cancel) { recording.current = false; setEditing(false); }
      else if (result.error) { setDraft(''); setError(result.error); }
      else if (result.accelerator) { setDraft(result.accelerator); setError(''); }
    };
    ipcRenderer.on('boss-key-recording-result', captured);
    return () => ipcRenderer.removeListener('boss-key-recording-result', captured);
  }, []);

  React.useEffect(() => {
    const cancel = () => setEditing(false);
    window.addEventListener('blur', cancel);
    return () => window.removeEventListener('blur', cancel);
  }, []);

  React.useEffect(() => {
    if (editing !== 'boss') return;
    return () => { recording.current = false; ipcRenderer.sendSync('end-boss-key-recording'); };
  }, [editing]);

  const beginBossEdit = () => {
    const result = ipcRenderer.sendSync('begin-boss-key-recording');
    if (!result || !result.ok) { window.alert(result ? result.error : '无法开始录制，请重试。'); return; }
    recording.current = true;
    setDraft(''); setError(''); setEditing('boss');
  };

  const beginEdit = () => {
    setDraft(ipcRenderer.sendSync(`get-title-${store.id}`) || 'Multrin');
    setError('');
    setEditing('title');
  };

  const save = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!draft.trim()) return;
    if (editing === 'boss') {
      const result = ipcRenderer.sendSync('set-boss-key', draft.trim());
      if (!result || !result.ok) { setError(result ? result.error : '设置失败，请重试。'); return; }
    } else ipcRenderer.send(`set-title-${store.id}`, draft.trim());
    setEditing(false);
  };

  return (
    <ThemeProvider theme={{ dark: store.settings.dark }}>
      <StyledApp>
        <GlobalStyle />
        {editing ? (
          <TitleEditor onSubmit={save} onKeyDown={(event: React.KeyboardEvent<HTMLFormElement>) => {
            if (event.key === 'Escape') {
              event.preventDefault();
              setEditing(false);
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
                if (event.key === 'Escape') { setEditing(false); return; }
                const result = recordShortcut(event);
                if (result.error) { setDraft(''); setError(result.error); }
                else if (result.accelerator) { setDraft(result.accelerator); setError(''); }
              }}
              onChange={(event: React.ChangeEvent<HTMLInputElement>) => setDraft(event.currentTarget.value)}
              onFocus={(event: React.FocusEvent<HTMLInputElement>) => event.currentTarget.select()}
            />
            {error && <div role="alert" style={{ color: store.settings.dark ? '#ff9b9b' : '#b00020', fontSize: 12 }}>{error}</div>}
            <TitleActions>
              <ActionButton type="button" onClick={() => setEditing(false)}>取消</ActionButton>
              <ActionButton type="submit" disabled={!draft.trim()}>保存</ActionButton>
            </TitleActions>
          </TitleEditor>
        ) : <QuickMenu onChangeTitleClick={beginEdit} onBossKeyClick={beginBossEdit} />}
      </StyledApp>
    </ThemeProvider>
  );
});
