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
      <WindowDragHandle title="拖动此处移动 Multrin 窗口">⠿</WindowDragHandle>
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
