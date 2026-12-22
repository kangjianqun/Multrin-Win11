import { observer } from 'mobx-react-lite';
import * as React from 'react';
import { platform } from 'os';

import store from '~/renderer/views/app/store';
import { StyledToolbar, WindowDragHandle } from './style';
import { Tabbar } from '../Tabbar';
import { ToolbarButton } from '../ToolbarButton';
import { icons } from '../../constants';
import { ipcRenderer } from 'electron';
import { WindowsControls } from 'react-windows-controls';
import { closeWindow, minimizeWindow, maximizeWindow } from '../../utils';

const onUpdateClick = () => {
  ipcRenderer.send('update-install');
};

const onMenuClick = () => {
  ipcRenderer.send(`menu-toggle-${store.windowId}`);
};

export const Toolbar = observer(() => {
  return (
    <StyledToolbar>
      <Tabbar />
      {store.attachmentError && (
        <button type="button" style={{ WebkitAppRegion: 'no-drag', flexShrink: 0 }}
          title={store.attachmentError}
          onClick={() => { window.alert(store.attachmentError); store.attachmentError = ''; }}>
          添加失败 · 查看
        </button>
      )}
      {store.updateInfo.available && (
        <ToolbarButton
          icon={icons.download}
          style={{ marginRight: 8 }}
          onClick={onUpdateClick}
        />
      )}
      <WindowDragHandle title="拖动此处移动 Multrin 窗口" aria-label="移动主窗口">
        <svg width="16" height="18" viewBox="0 0 16 18" fill="currentColor" aria-hidden="true" focusable="false">
          <circle cx="5" cy="4" r="1.5" /><circle cx="11" cy="4" r="1.5" />
          <circle cx="5" cy="9" r="1.5" /><circle cx="11" cy="9" r="1.5" />
          <circle cx="5" cy="14" r="1.5" /><circle cx="11" cy="14" r="1.5" />
        </svg>
      </WindowDragHandle>
      <ToolbarButton
        icon={icons.more}
        size={18}
        style={{ marginRight: 16 }}
        onClick={onMenuClick}
      />
      {platform() !== 'darwin' && (
        <WindowsControls
          style={{ WebkitAppRegion: 'no-drag' }}
          onMouseUp={(e: any) => e.stopPropagation()}
          onClose={closeWindow}
          onMaximize={maximizeWindow}
          onMinimize={minimizeWindow}
          dark={store.settings.dark}
        />
      )}
    </StyledToolbar>
  );
});
